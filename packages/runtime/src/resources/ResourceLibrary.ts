import { LoomError, didYouMean, listOrNone } from "../core/errors";
import { parseSpriteFrames, type SpriteFrames } from "./SpriteFrames";

/**
 * Parsed resource files (currently SpriteFrames, `*.frames.json`) by res:// path. Hosts load them
 * from the project like scene files; nodes read them synchronously through `tree.resources`, so
 * headless runs behave exactly like the browser.
 */
export class ResourceLibrary {
  private readonly spriteFrames = new Map<string, SpriteFrames>();

  /** Parses and stores a SpriteFrames file (throws an agent-readable error when it's invalid). */
  setSpriteFrames(path: string, file: unknown): SpriteFrames {
    const sf = parseSpriteFrames(file, path);
    this.spriteFrames.set(path, sf);
    return sf;
  }

  delete(path: string): boolean {
    return this.spriteFrames.delete(path);
  }

  has(path: string): boolean {
    return this.spriteFrames.has(path);
  }

  paths(): string[] {
    return [...this.spriteFrames.keys()].sort();
  }

  getSpriteFramesOrNull(path: string): SpriteFrames | null {
    return this.spriteFrames.get(path) ?? null;
  }

  getSpriteFrames(path: string): SpriteFrames {
    const sf = this.spriteFrames.get(path);
    if (sf) return sf;
    const known = this.paths();
    throw new LoomError(
      `SpriteFrames file "${path}" isn't loaded.${didYouMean(path, known)} Known: ${listOrNone(known)}. ` +
        `Create one with create_sprite_frames (or write a .frames.json file).`,
    );
  }
}
