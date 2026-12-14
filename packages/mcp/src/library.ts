import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { didYouMean, listOrNone } from "@loom/runtime";
import { decodePng, encodePng, newBitmap, type Bitmap } from "./assets";
import { ProjectError } from "./project";

/** One pack of the curated index (packages/mcp/library/kenney.json, built by tools/build-asset-index.mts). */
export interface LibraryPack {
  id: string;
  name: string;
  /** Folder in the mirror. */
  dir: string;
  style: "pixel" | "vector" | "sketch";
  tags: string;
  description: string;
  /** [path relative to dir, width, height]. */
  files: [string, number, number][];
}

export interface LibraryIndex {
  source: { name: string; license: string; mirror: string; commit: string; baseUrl: string };
  packs: LibraryPack[];
}

/** One searchable asset, or an animation sequence of several (walk_a, walk_b ...). */
export interface LibraryHit {
  /** "pack-id:relative/path.png" (the first frame for a sequence). */
  id: string;
  pack: LibraryPack;
  width: number;
  height: number;
  /** Ids of a numbered or lettered series (walk_a, walk_b / ship1, ship2): animation frames or variants. */
  frames: string[];
  score: number;
}

/** Fetches a file of the mirror by path relative to its root. */
export type AssetFetcher = (relPath: string) => Promise<Uint8Array>;

const SYNONYMS: Record<string, string[]> = {
  coin: ["gold", "money"],
  enemy: ["monster", "slime", "zombie", "bee", "fly", "snail", "mouse", "frog", "worm"],
  player: ["character", "hero", "adventurer", "alien"],
  character: ["player", "hero", "person"],
  hero: ["character", "player", "knight"],
  heart: ["life", "health", "hud"],
  gem: ["jewel", "diamond", "crystal"],
  ground: ["terrain", "grass", "dirt", "floor"],
  terrain: ["ground", "grass", "dirt"],
  platform: ["terrain", "tile", "bridge"],
  ship: ["spaceship", "ufo"],
  spaceship: ["ship", "ufo"],
  rocket: ["ship", "missile"],
  bullet: ["laser", "projectile", "shot"],
  button: ["ui", "panel"],
  tree: ["foliage", "bush", "plant"],
  explosion: ["explode", "fire", "boom"],
  key: ["lock", "door"],
};

function words(s: string): string[] {
  return s
    .replace(/\.png$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([a-zA-Z])(\d)/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** "walk_a.png" / "walk1.png" / "character_walk_02.png" -> stem + frame key, for grouping sequences. */
function sequenceKey(rel: string): { stem: string; frame: string } | null {
  const m = /^(.*?[a-z])[_-]?(\d{1,2}|[a-f])\.png$/i.exec(rel);
  if (!m) return null;
  // Grid tiles (tile_0012) aren't sequences.
  if (/tile$/i.test(m[1]!) && /^\d+$/.test(m[2]!)) return null;
  return { stem: m[1]!, frame: m[2]! };
}

const natural = new Intl.Collator("en", { numeric: true }).compare;

export class AssetLibrary {
  readonly index: LibraryIndex;
  private readonly byPack = new Map<string, LibraryPack>();

  constructor(
    private readonly fetcher: AssetFetcher = defaultFetcher(),
    index?: LibraryIndex,
  ) {
    this.index = index ?? loadIndex();
    for (const p of this.index.packs) this.byPack.set(p.id, p);
  }

  get packs(): LibraryPack[] {
    return this.index.packs;
  }

  getPack(id: string): LibraryPack {
    const p = this.byPack.get(id);
    if (!p) throw new ProjectError(`No asset pack "${id}".${didYouMean(id, this.byPack.keys())} Packs: ${listOrNone([...this.byPack.keys()], 60)}.`);
    return p;
  }

  /** Splits "pack:path" and checks the file exists in the index. */
  resolve(id: string): { pack: LibraryPack; rel: string; width: number; height: number } {
    const i = id.indexOf(":");
    if (i < 0) throw new ProjectError(`Asset ids look like "pack-id:Folder/file.png" (from search_assets); got "${id}".`);
    const pack = this.getPack(id.slice(0, i));
    const rel = id.slice(i + 1);
    const f = pack.files.find((x) => x[0] === rel);
    if (!f) {
      throw new ProjectError(`${pack.id} has no "${rel}".${didYouMean(rel, pack.files.map((x) => x[0]))} Use search_assets with pack "${pack.id}" to see its files.`);
    }
    return { pack, rel, width: f[1], height: f[2] };
  }

  /**
   * Ranks assets by how well their pack, folder and file name match the query words (with a few
   * synonyms). Animation sequences (walk_a, walk_b) come back as one hit with all their frames.
   */
  search(opts: { query?: string; pack?: string; style?: string; limit?: number }): LibraryHit[] {
    const qWords = words(opts.query ?? "");
    const packs = opts.pack ? [this.getPack(opts.pack)] : this.index.packs.filter((p) => !opts.style || p.style === opts.style);
    const hits: LibraryHit[] = [];
    for (const pack of packs) {
      const packWords = new Set([...words(pack.name), ...words(pack.tags)]);
      const seqs = new Map<string, LibraryHit>();
      for (const [rel, w, h] of pack.files) {
        const fileWords = words(rel.split("/").pop()!);
        const dirWords = words(rel.split("/").slice(0, -1).join(" "));
        let score = qWords.length ? 0 : 1;
        for (const q of qWords) {
          const alts = [q, ...(SYNONYMS[q] ?? [])];
          const m = (ws: Iterable<string>, weight: number, altWeight: number) => {
            for (const x of ws) {
              if (x === q || (q.length > 3 && x.startsWith(q))) return weight;
              if (alts.includes(x)) return altWeight;
            }
            return 0;
          };
          score += Math.max(m(fileWords, 4, 2), m(dirWords, 2, 1), m(packWords, 1.5, 0.5));
        }
        if (score <= 0) continue;
        const id = `${pack.id}:${rel}`;
        const seq = sequenceKey(rel);
        if (seq) {
          const existing = seqs.get(seq.stem);
          if (existing) {
            existing.frames.push(id);
            continue;
          }
          const hit = { id, pack, width: w, height: h, frames: [id], score };
          seqs.set(seq.stem, hit);
          hits.push(hit);
        } else hits.push({ id, pack, width: w, height: h, frames: [id], score });
      }
    }
    for (const h of hits) {
      h.frames.sort(natural);
      h.id = h.frames[0]!;
    }
    // Stable, deterministic order: score, then pack order, then path.
    hits.sort((a, b) => b.score - a.score || this.index.packs.indexOf(a.pack) - this.index.packs.indexOf(b.pack) || natural(a.id, b.id));
    return hits.slice(0, Math.max(1, Math.min(200, opts.limit ?? 24)));
  }

  /** The PNG bytes of an asset (downloaded once, then cached). */
  async fetch(id: string): Promise<Uint8Array> {
    const { pack, rel } = this.resolve(id);
    return this.fetcher(`${pack.dir}/${rel}`);
  }

  /** A contact sheet of assets: each in a numbered cell, scaled to fit, on a checkerboard. */
  async contactSheet(ids: string[]): Promise<Buffer> {
    // Up to 36 results: big cells; more (browsing a grid pack): smaller cells, more columns.
    const cell = ids.length > 36 ? 48 : 96;
    const cols = Math.min(ids.length > 36 ? 12 : 6, ids.length);
    const rows = Math.ceil(ids.length / cols);
    const pad = 4;
    const label = 12;
    const out = newBitmap(cols * (cell + pad) + pad, rows * (cell + pad + label) + pad);
    out.data.fill(40);
    for (let i = 0; i < out.data.length; i += 4) out.data[i + 3] = 255;
    const images = await Promise.all(ids.map(async (id) => decodePng(await this.fetch(id), id)));
    images.forEach((img, i) => {
      const x0 = pad + (i % cols) * (cell + pad);
      const y0 = pad + Math.floor(i / cols) * (cell + pad + label);
      drawNumber(out, i + 1, x0 + 1, y0 + 2);
      checker(out, x0, y0 + label, cell, cell);
      const s = Math.min(cell / img.width, cell / img.height, img.width < 32 ? 4 : 1);
      const w = Math.max(1, Math.round(img.width * s));
      const h = Math.max(1, Math.round(img.height * s));
      blitScaled(out, img, x0 + Math.floor((cell - w) / 2), y0 + label + Math.floor((cell - h) / 2), w, h);
    });
    return encodePng(out);
  }
}

function loadIndex(): LibraryIndex {
  const file = fileURLToPath(new URL("../library/kenney.json", import.meta.url));
  return JSON.parse(readFileSync(file, "utf8")) as LibraryIndex;
}

/** Downloads from the pinned mirror (or LOOM_ASSET_BASE_URL) into a cache folder (LOOM_ASSET_CACHE, default ~/.cache/loom/assets). */
export function defaultFetcher(): AssetFetcher {
  let base: string | null = null;
  return async (rel) => {
    base ??= process.env.LOOM_ASSET_BASE_URL ?? loadIndex().source.baseUrl;
    const cacheRoot = process.env.LOOM_ASSET_CACHE ?? path.join(homedir(), ".cache", "loom", "assets");
    const cached = path.join(cacheRoot, ...base.replace(/^https?:\/\//, "").split("/").filter(Boolean), ...rel.split("/"));
    if (existsSync(cached)) return readFileSync(cached);
    const url = base + rel.split("/").map(encodeURIComponent).join("/");
    let res: Response;
    try {
      res = await fetch(url);
    } catch (e) {
      throw new ProjectError(
        `Couldn't download ${rel} from the asset library (${(e as Error).message}). The library needs internet access to raw.githubusercontent.com the first time each file is used; files already imported into the project keep working.`,
      );
    }
    if (!res.ok) throw new ProjectError(`The asset library answered HTTP ${res.status} for ${url}.`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    mkdirSync(path.dirname(cached), { recursive: true });
    writeFileSync(cached, bytes);
    return bytes;
  };
}

function checker(bmp: Bitmap, x0: number, y0: number, w: number, h: number): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const v = (Math.floor((x - x0) / 8) + Math.floor((y - y0) / 8)) % 2 ? 0x5a : 0x4c;
      bmp.data.set([v, v, v + 8, 255], (y * bmp.width + x) * 4);
    }
  }
}

/** Nearest-neighbor scaled copy with alpha blending. */
function blitScaled(dst: Bitmap, src: Bitmap, dx: number, dy: number, w: number, h: number): void {
  for (let y = 0; y < h; y++) {
    const sy = Math.min(src.height - 1, Math.floor((y * src.height) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(src.width - 1, Math.floor((x * src.width) / w));
      const si = (sy * src.width + sx) * 4;
      const di = ((dy + y) * dst.width + dx + x) * 4;
      const a = src.data[si + 3]! / 255;
      for (let c = 0; c < 3; c++) dst.data[di + c] = Math.round(src.data[si + c]! * a + dst.data[di + c]! * (1 - a));
    }
  }
}

/** 3x5 digits, one string per digit, rows top to bottom. */
const DIGITS = ["111101101101111", "010110010010111", "111001111100111", "111001111001111", "101101111001001", "111100111001111", "111100111101111", "111001001001001", "111101111101111", "111101111001111"];

function drawNumber(bmp: Bitmap, n: number, x: number, y: number): void {
  const s = String(n);
  for (let k = 0; k < s.length; k++) {
    const g = DIGITS[Number(s[k])]!;
    for (let i = 0; i < 15; i++) {
      if (g[i] !== "1") continue;
      for (let py = 0; py < 2; py++) for (let px = 0; px < 2; px++) bmp.data.set([255, 230, 120, 255], ((y + Math.floor(i / 3) * 2 + py) * bmp.width + x + k * 8 + (i % 3) * 2 + px) * 4);
    }
  }
}

/**
 * Packs frames into one horizontal strip, each in a cell the size of the largest frame, aligned
 * bottom-center so characters' feet stay put between frames.
 */
export function packStrip(images: Bitmap[]): { sheet: Bitmap; cell: [number, number] } {
  const cw = Math.max(...images.map((i) => i.width));
  const ch = Math.max(...images.map((i) => i.height));
  const sheet = newBitmap(cw * images.length, ch);
  images.forEach((img, i) => {
    const ox = i * cw + Math.floor((cw - img.width) / 2);
    const oy = ch - img.height;
    for (let y = 0; y < img.height; y++) sheet.data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((oy + y) * sheet.width + ox) * 4);
  });
  return { sheet, cell: [cw, ch] };
}
