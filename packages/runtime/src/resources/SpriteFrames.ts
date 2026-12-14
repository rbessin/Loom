import { LoomError, didYouMean, listOrNone } from "../core/errors";

/** On-disk format of a SpriteFrames file (`*.frames.json`). See docs/engine-model.md §10. */
export const SPRITE_FRAMES_FORMAT = "loom.spriteframes";
export const SPRITE_FRAMES_VERSION = 1;

/** Region of the image in pixels: x, y, width, height. */
export type FrameRect = readonly [x: number, y: number, width: number, height: number];

/** A uniform grid of frames, named "0", "1", ... in reading order (row by row). */
export interface SpriteFramesGrid {
  /** Width and height of one cell. */
  frameSize: [number, number];
  columns: number;
  rows: number;
  /** Offset of the first cell from the image's top-left corner. */
  margin?: [number, number];
  /** Gap between cells. */
  spacing?: [number, number];
}

export interface SpriteAnimation {
  /** Frame names (or grid indices) in play order. */
  frames: (string | number)[];
  /** Frames per second (before speedScale). */
  fps: number;
  loop: boolean;
}

/**
 * Named regions of one image plus animations made from them (Godot's SpriteFrames and
 * AtlasTexture in one file). Sprite2D draws one frame with `texture: "res://x.frames.json#name"`;
 * AnimatedSprite2D plays an animation with `spriteFrames: "res://x.frames.json"`.
 */
export interface SpriteFramesFile {
  format: typeof SPRITE_FRAMES_FORMAT;
  version: number;
  /** res:// path of the image. */
  image: string;
  /** Image size, written by create_sprite_frames (informational). */
  imageSize?: [number, number];
  grid?: SpriteFramesGrid;
  /** Named regions. A name here wins over a grid index with the same name. */
  frames?: Record<string, FrameRect>;
  animations?: Record<string, SpriteAnimation>;
}

/** A parsed SpriteFrames file with every frame resolved to a rectangle. */
export class SpriteFrames {
  readonly frameNames: string[];
  private readonly rects = new Map<string, FrameRect>();
  readonly animations = new Map<string, { frames: string[]; fps: number; loop: boolean }>();

  constructor(
    readonly path: string,
    readonly file: SpriteFramesFile,
  ) {
    const g = file.grid;
    if (g) {
      const [mx, my] = g.margin ?? [0, 0];
      const [sx, sy] = g.spacing ?? [0, 0];
      const [w, h] = g.frameSize;
      for (let r = 0; r < g.rows; r++) {
        for (let c = 0; c < g.columns; c++) this.rects.set(String(r * g.columns + c), [mx + c * (w + sx), my + r * (h + sy), w, h]);
      }
    }
    for (const [name, rect] of Object.entries(file.frames ?? {})) this.rects.set(name, rect);
    this.frameNames = [...this.rects.keys()];
    for (const [name, a] of Object.entries(file.animations ?? {})) {
      const frames = a.frames.map((f) => String(f));
      for (const f of frames) {
        if (!this.rects.has(f)) {
          throw new LoomError(
            `${path}: animation "${name}" uses frame "${f}", which isn't in the file.${didYouMean(f, this.rects.keys())} Frames: ${listOrNone(this.frameNames)}.`,
          );
        }
      }
      this.animations.set(name, { frames, fps: a.fps, loop: a.loop });
    }
  }

  get image(): string {
    return this.file.image;
  }

  hasFrame(name: string): boolean {
    return this.rects.has(name);
  }

  /** Rectangle of a frame; throws with the closest names when it doesn't exist. */
  getFrameRect(name: string): FrameRect {
    const r = this.rects.get(name);
    if (!r) throw new LoomError(`${this.path} has no frame "${name}".${didYouMean(name, this.rects.keys())} Frames: ${listOrNone(this.frameNames)}.`);
    return r;
  }

  getAnimationNames(): string[] {
    return [...this.animations.keys()];
  }

  /** Animation by name; throws with the closest names when it doesn't exist. */
  getAnimation(name: string): { frames: string[]; fps: number; loop: boolean } {
    const a = this.animations.get(name);
    if (!a) {
      throw new LoomError(
        `${this.path} has no animation "${name}".${didYouMean(name, this.animations.keys())} Animations: ${listOrNone(this.getAnimationNames())}.`,
      );
    }
    return a;
  }
}

/** Whether a res:// path is a SpriteFrames file. */
export function isSpriteFramesPath(p: string): boolean {
  return p.endsWith(".frames.json");
}

/**
 * Splits a texture reference into the file and an optional frame: `"res://a.frames.json#walk_0"`
 * gives `{ path: "res://a.frames.json", frame: "walk_0" }`; a plain image path has no frame.
 */
export function splitFrameRef(ref: string): { path: string; frame: string | null } {
  const i = ref.indexOf("#");
  return i < 0 ? { path: ref, frame: null } : { path: ref.slice(0, i), frame: ref.slice(i + 1) };
}

/** Validates and parses a SpriteFrames file (JSON text or already-parsed value). */
export function parseSpriteFrames(input: unknown, path: string): SpriteFrames {
  let v: unknown = input;
  if (typeof input === "string") {
    try {
      v = JSON.parse(input);
    } catch (e) {
      throw new LoomError(`${path} isn't valid JSON: ${(e as Error).message}`);
    }
  }
  const fail = (msg: string): never => {
    throw new LoomError(`${path}: ${msg} See the SpriteFrames format in docs/guide/assets.md, or create the file with create_sprite_frames.`);
  };
  if (!v || typeof v !== "object" || Array.isArray(v)) return fail("expected a JSON object.");
  const f = v as Record<string, unknown>;
  if (f.format !== SPRITE_FRAMES_FORMAT) fail(`"format" must be "${SPRITE_FRAMES_FORMAT}" (got ${JSON.stringify(f.format)}).`);
  if (f.version !== SPRITE_FRAMES_VERSION) fail(`"version" must be ${SPRITE_FRAMES_VERSION} (got ${JSON.stringify(f.version)}).`);
  if (typeof f.image !== "string" || !f.image.startsWith("res://")) fail(`"image" must be a res:// path to a PNG (got ${JSON.stringify(f.image)}).`);
  const isPair = (x: unknown, min: number) => Array.isArray(x) && x.length === 2 && x.every((n) => typeof n === "number" && Number.isFinite(n) && n >= min);
  if (f.grid !== undefined) {
    const g = f.grid as Record<string, unknown>;
    if (!g || typeof g !== "object") fail(`"grid" must be an object {frameSize, columns, rows, margin?, spacing?}.`);
    if (!isPair(g.frameSize, 1)) fail(`grid.frameSize must be [width, height] in pixels (got ${JSON.stringify(g.frameSize)}).`);
    for (const k of ["columns", "rows"]) {
      if (!Number.isInteger(g[k]) || (g[k] as number) < 1) fail(`grid.${k} must be a whole number >= 1 (got ${JSON.stringify(g[k])}).`);
    }
    for (const k of ["margin", "spacing"]) if (g[k] !== undefined && !isPair(g[k], 0)) fail(`grid.${k} must be [x, y] (got ${JSON.stringify(g[k])}).`);
  }
  if (f.frames !== undefined) {
    if (!f.frames || typeof f.frames !== "object" || Array.isArray(f.frames)) fail(`"frames" must map names to [x, y, width, height].`);
    for (const [name, r] of Object.entries(f.frames as Record<string, unknown>)) {
      const ok = Array.isArray(r) && r.length === 4 && r.every((n) => typeof n === "number" && Number.isFinite(n)) && (r[2] as number) > 0 && (r[3] as number) > 0;
      if (!ok) fail(`frame "${name}" must be [x, y, width, height] with a positive size (got ${JSON.stringify(r)}).`);
    }
  }
  if (f.grid === undefined && f.frames === undefined) fail(`it needs "grid" or "frames" (or both).`);
  if (f.animations !== undefined) {
    if (!f.animations || typeof f.animations !== "object" || Array.isArray(f.animations)) fail(`"animations" must map names to {frames, fps, loop}.`);
    for (const [name, a] of Object.entries(f.animations as Record<string, unknown>)) {
      const anim = a as Record<string, unknown>;
      if (!anim || typeof anim !== "object") fail(`animation "${name}" must be {frames, fps, loop}.`);
      if (!Array.isArray(anim.frames) || anim.frames.length === 0 || !anim.frames.every((x) => typeof x === "string" || typeof x === "number")) {
        fail(`animation "${name}": "frames" must be a non-empty list of frame names or grid indices.`);
      }
      if (typeof anim.fps !== "number" || !(anim.fps > 0)) fail(`animation "${name}": "fps" must be a number > 0 (got ${JSON.stringify(anim.fps)}).`);
      if (typeof anim.loop !== "boolean") fail(`animation "${name}": "loop" must be true or false (got ${JSON.stringify(anim.loop)}).`);
    }
  }
  return new SpriteFrames(path, f as unknown as SpriteFramesFile);
}
