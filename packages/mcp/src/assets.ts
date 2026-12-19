import { PNG } from "pngjs";
import {
  parseSpriteFrames,
  SPRITE_FRAMES_FORMAT,
  SPRITE_FRAMES_VERSION,
  didYouMean,
  listOrNone,
  type FrameRect,
  type SpriteFrames,
  type SpriteFramesFile,
} from "@loom/runtime";
import { ProjectError } from "./project";

/** An RGBA image in memory (8 bits per channel, row-major). */
export interface Bitmap {
  width: number;
  height: number;
  data: Uint8Array;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Width and height from a PNG's header, or null if the bytes aren't a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: dv.getUint32(16), height: dv.getUint32(20) };
}

export function decodePng(bytes: Uint8Array, where: string): Bitmap {
  if (!pngSize(bytes)) throw new ProjectError(`${where} isn't a PNG file. Previews and sprite sheets need PNG images.`);
  try {
    const png = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    return { width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength) };
  } catch (e) {
    throw new ProjectError(`Couldn't decode ${where}: ${(e as Error).message}`);
  }
}

export function encodePng(bmp: Bitmap): Buffer {
  const png = new PNG({ width: bmp.width, height: bmp.height });
  png.data = Buffer.from(bmp.data.buffer, bmp.data.byteOffset, bmp.data.byteLength);
  return PNG.sync.write(png);
}

export function newBitmap(width: number, height: number): Bitmap {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

/** Copies `src` (rect sx,sy,sw,sh) into `dst` at (dx,dy), scaled by an integer factor, alpha-blended. */
export function blit(dst: Bitmap, src: Bitmap, [sx, sy, sw, sh]: FrameRect, dx: number, dy: number, scale: number): void {
  for (let y = 0; y < sh * scale; y++) {
    const ty = dy + y;
    const fy = sy + Math.floor(y / scale);
    if (ty < 0 || ty >= dst.height || fy < 0 || fy >= src.height) continue;
    for (let x = 0; x < sw * scale; x++) {
      const tx = dx + x;
      const fx = sx + Math.floor(x / scale);
      if (tx < 0 || tx >= dst.width || fx < 0 || fx >= src.width) continue;
      const si = (fy * src.width + fx) * 4;
      const di = (ty * dst.width + tx) * 4;
      const a = src.data[si + 3]! / 255;
      for (let c = 0; c < 3; c++) dst.data[di + c] = Math.round(src.data[si + c]! * a + dst.data[di + c]! * (1 - a));
      dst.data[di + 3] = 255;
    }
  }
}

/** Fills with a two-tone checkerboard so transparent pixels are visible. */
function checkerboard(bmp: Bitmap, cell: number): void {
  for (let y = 0; y < bmp.height; y++) {
    for (let x = 0; x < bmp.width; x++) {
      const v = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 0x3a : 0x30;
      const i = (y * bmp.width + x) * 4;
      bmp.data[i] = v;
      bmp.data[i + 1] = v;
      bmp.data[i + 2] = v + 6;
      bmp.data[i + 3] = 255;
    }
  }
}

function strokeRect(bmp: Bitmap, x0: number, y0: number, w: number, h: number, rgb: [number, number, number]): void {
  const put = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= bmp.width || y >= bmp.height) return;
    const i = (y * bmp.width + x) * 4;
    bmp.data[i] = rgb[0];
    bmp.data[i + 1] = rgb[1];
    bmp.data[i + 2] = rgb[2];
    bmp.data[i + 3] = 255;
  };
  for (let x = x0; x < x0 + w; x++) {
    put(x, y0);
    put(x, y0 + h - 1);
  }
  for (let y = y0; y < y0 + h; y++) {
    put(x0, y);
    put(x0 + w - 1, y);
  }
}

/** Integer zoom that makes the longest side about `target` px (1..maxScale), for pixel-art previews. */
function zoomFor(width: number, height: number, target: number, maxScale = 16): number {
  return Math.max(1, Math.min(maxScale, Math.floor(target / Math.max(width, height, 1))));
}

export interface Preview {
  text: string;
  png: Buffer;
}

/** Preview of a plain image: scaled up (nearest neighbor) on a checkerboard. */
export function previewImage(bmp: Bitmap, label: string, maxSize: number): Preview {
  const scale = zoomFor(bmp.width, bmp.height, maxSize);
  const big = bmp.width * scale > 2048 || bmp.height * scale > 2048;
  if (big) {
    return { text: `${label}: ${bmp.width}x${bmp.height} px, too big to preview whole. Make a SpriteFrames file for it and preview frames or animations.`, png: encodePng(cropScaled(bmp, [0, 0, Math.min(bmp.width, 1024), Math.min(bmp.height, 1024)], 1)) };
  }
  return { text: `${label}: ${bmp.width}x${bmp.height} px${scale > 1 ? `, shown at ${scale}x` : ""}.`, png: encodePng(cropScaled(bmp, [0, 0, bmp.width, bmp.height], scale)) };
}

function cropScaled(bmp: Bitmap, rect: FrameRect, scale: number): Bitmap {
  const out = newBitmap(rect[2] * scale, rect[3] * scale);
  checkerboard(out, Math.max(4, scale * 4));
  blit(out, bmp, rect, 0, 0, scale);
  return out;
}

/**
 * Preview of a SpriteFrames file: the whole sheet with every frame outlined; one frame; or one
 * animation as a strip of its frames in play order.
 */
export function previewSpriteFrames(sf: SpriteFrames, bmp: Bitmap, opts: { frame?: string; animation?: string; maxSize: number }): Preview {
  if (opts.frame !== undefined) {
    const r = sf.getFrameRect(opts.frame);
    const scale = zoomFor(r[2], r[3], opts.maxSize);
    return { text: `${sf.path}#${opts.frame}: [${r.join(", ")}] in ${sf.image}, shown at ${scale}x.`, png: encodePng(cropScaled(bmp, r, scale)) };
  }
  if (opts.animation !== undefined) {
    const a = sf.getAnimation(opts.animation);
    const rects = a.frames.map((f) => sf.getFrameRect(f));
    const cellW = Math.max(...rects.map((r) => r[2]));
    const cellH = Math.max(...rects.map((r) => r[3]));
    const gap = 2;
    const scale = zoomFor(cellW * Math.min(a.frames.length, 8), cellH, opts.maxSize * 2);
    const out = newBitmap((cellW * scale + gap) * a.frames.length - gap, cellH * scale);
    checkerboard(out, Math.max(4, scale * 4));
    rects.forEach((r, i) => blit(out, bmp, r, i * (cellW * scale + gap), 0, scale));
    return {
      text: `${sf.path} animation "${opts.animation}": ${a.frames.length} frames [${a.frames.join(", ")}] at ${a.fps} fps, ${a.loop ? "looping" : "plays once"}. Shown left to right at ${scale}x.`,
      png: encodePng(out),
    };
  }
  const scale = zoomFor(bmp.width, bmp.height, opts.maxSize * 2, 8);
  const out = cropScaled(bmp, [0, 0, bmp.width, bmp.height], scale);
  const colors: [number, number, number][] = [
    [255, 64, 160],
    [64, 220, 255],
  ];
  sf.frameNames.forEach((name, i) => {
    const r = sf.getFrameRect(name);
    strokeRect(out, r[0] * scale, r[1] * scale, r[2] * scale, r[3] * scale, colors[i % 2]!);
  });
  const grid = sf.file.grid;
  const lines = [
    `${sf.path}: ${sf.image} (${bmp.width}x${bmp.height} px), ${sf.frameNames.length} frames, outlined. Shown at ${scale}x.`,
    grid ? `Grid: ${grid.columns} columns x ${grid.rows} rows of ${grid.frameSize[0]}x${grid.frameSize[1]}; frame names are cell indices counted row by row from the top-left ("0".."${grid.columns * grid.rows - 1}").` : "",
    Object.keys(sf.file.frames ?? {}).length ? `Named frames: ${listOrNone(Object.keys(sf.file.frames!), 60)}.` : "",
    sf.animations.size
      ? `Animations: ${[...sf.animations].map(([n, a]) => `${n} (${a.frames.length} frames, ${a.fps} fps${a.loop ? ", loop" : ""})`).join(", ")}.`
      : "No animations yet: add them with create_sprite_frames (animations) or by editing the file.",
    `Preview one with preview_asset(path, animation) or preview_asset(path, frame).`,
  ];
  return { text: lines.filter(Boolean).join("\n"), png: encodePng(out) };
}

// ------------------------------------------------------------------ create_sprite_frames

export interface AnimationSpec {
  frames?: (string | number)[];
  /** Every frame whose name starts with this, in natural order ("walk2" before "walk10"). */
  prefix?: string;
  fps?: number;
  loop?: boolean;
}

export interface SpriteFramesSpec {
  image: string;
  grid?: { frameSize: [number, number]; margin?: [number, number]; spacing?: [number, number] };
  /** Parsed atlas regions (from an XML or JSON atlas file). */
  atlasFrames?: Record<string, FrameRect>;
  frames?: Record<string, FrameRect>;
  animations?: Record<string, AnimationSpec>;
}

const natural = new Intl.Collator("en", { numeric: true }).compare;

/** Builds and validates a SpriteFrames file for an image of the given size. */
export function buildSpriteFrames(spec: SpriteFramesSpec, imageSize: { width: number; height: number }, path: string): SpriteFrames {
  const file: SpriteFramesFile = { format: SPRITE_FRAMES_FORMAT, version: SPRITE_FRAMES_VERSION, image: spec.image, imageSize: [imageSize.width, imageSize.height] };
  if (spec.grid) {
    const [fw, fh] = spec.grid.frameSize;
    const [mx, my] = spec.grid.margin ?? [0, 0];
    const [sx, sy] = spec.grid.spacing ?? [0, 0];
    const columns = Math.floor((imageSize.width - mx + sx) / (fw + sx));
    const rows = Math.floor((imageSize.height - my + sy) / (fh + sy));
    if (columns < 1 || rows < 1) {
      throw new ProjectError(`A ${fw}x${fh} grid doesn't fit in ${spec.image} (${imageSize.width}x${imageSize.height} px). Check frameSize, margin and spacing.`);
    }
    file.grid = { frameSize: [fw, fh], columns, rows, ...(mx || my ? { margin: [mx, my] } : {}), ...(sx || sy ? { spacing: [sx, sy] } : {}) };
  }
  const named = { ...(spec.atlasFrames ?? {}), ...(spec.frames ?? {}) };
  if (Object.keys(named).length) file.frames = named;
  const allNames = [...(file.grid ? Array.from({ length: file.grid.columns * file.grid.rows }, (_, i) => String(i)) : []), ...Object.keys(named)];
  if (!allNames.length) throw new ProjectError(`Give grid (uniform cells), atlas (an XML or JSON atlas file) or frames (named rectangles) so the file has frames.`);
  for (const [name, r] of Object.entries(named)) {
    if (r[0] < 0 || r[1] < 0 || r[0] + r[2] > imageSize.width || r[1] + r[3] > imageSize.height) {
      throw new ProjectError(`Frame "${name}" [${r.join(", ")}] is outside ${spec.image} (${imageSize.width}x${imageSize.height} px).`);
    }
  }
  if (spec.animations && Object.keys(spec.animations).length) {
    file.animations = {};
    for (const [name, a] of Object.entries(spec.animations)) {
      let frames: (string | number)[];
      if (a.frames?.length) frames = a.frames;
      else if (a.prefix !== undefined) {
        frames = allNames.filter((n) => n.startsWith(a.prefix!)).sort(natural);
        if (!frames.length) {
          throw new ProjectError(`Animation "${name}": no frame names start with "${a.prefix}".${didYouMean(a.prefix, allNames)} Frames: ${listOrNone(allNames, 40)}.`);
        }
      } else throw new ProjectError(`Animation "${name}" needs frames (names or grid indices) or prefix.`);
      file.animations[name] = { frames, fps: a.fps ?? 8, loop: a.loop ?? true };
    }
  }
  return parseSpriteFrames(file, path);
}

/**
 * Reads an atlas description: Starling/Kenney XML (`<SubTexture name x y width height/>`) or
 * TexturePacker JSON (hash or array). Names lose their image extension ("walk1.png" -> "walk1").
 */
export function parseAtlas(text: string, where: string): Record<string, FrameRect> {
  const out: Record<string, FrameRect> = {};
  const clean = (n: string) => n.replace(/\.(png|jpe?g|webp|gif)$/i, "");
  const t = text.trimStart();
  if (t.startsWith("<")) {
    for (const m of t.matchAll(/<SubTexture\b([^>]*)\/?>/g)) {
      const attr = (k: string) => new RegExp(`\\b${k}\\s*=\\s*"([^"]*)"`).exec(m[1]!)?.[1];
      const name = attr("name");
      const nums = ["x", "y", "width", "height"].map((k) => Number(attr(k)));
      if (!name || nums.some((n) => !Number.isFinite(n))) throw new ProjectError(`${where}: a <SubTexture> is missing name, x, y, width or height: ${m[0].slice(0, 120)}`);
      out[clean(name)] = nums as unknown as FrameRect;
    }
    if (!Object.keys(out).length) throw new ProjectError(`${where} has no <SubTexture> entries. Supported atlases: Starling/Kenney XML and TexturePacker JSON.`);
    return out;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new ProjectError(`${where} is neither XML nor valid JSON: ${(e as Error).message}`);
  }
  const frames = (json as { frames?: unknown }).frames;
  const entries: [string, unknown][] = Array.isArray(frames)
    ? frames.map((f) => [String((f as { filename?: unknown }).filename), f])
    : frames && typeof frames === "object"
      ? Object.entries(frames)
      : [];
  for (const [name, f] of entries) {
    const r = (f as { frame?: { x: number; y: number; w: number; h: number } }).frame;
    if (!r || [r.x, r.y, r.w, r.h].some((n) => typeof n !== "number")) throw new ProjectError(`${where}: frame "${name}" has no {frame: {x, y, w, h}}.`);
    if ((f as { rotated?: boolean }).rotated) throw new ProjectError(`${where}: frame "${name}" is rotated in the atlas, which isn't supported. Re-export the atlas without rotation.`);
    out[clean(name)] = [r.x, r.y, r.w, r.h];
  }
  if (!entries.length) throw new ProjectError(`${where} has no "frames". Supported atlases: Starling/Kenney XML and TexturePacker JSON (hash or array).`);
  return out;
}
