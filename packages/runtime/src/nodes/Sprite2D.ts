import { prop } from "../core/props";
import { Vector2 } from "../math/Vector2";
import { Node2D } from "./Node2D";

/** Draws a texture, optionally one frame of a sprite sheet. */
export class Sprite2D extends Node2D {
  static override readonly typeName: string = "Sprite2D";

  /** Image to draw (`res://assets/hero.png`), or one frame of a SpriteFrames file (`res://assets/hero.frames.json#idle_0`). */
  @prop({ resource: "Texture" }) texture: string | null = null;
  /** Draw centered on the node's position (otherwise the top-left corner is at the position). */
  @prop centered = true;
  /** Drawing offset from the node's position, in pixels. */
  @prop offset = new Vector2(0, 0);
  /** Mirror horizontally. */
  @prop flipH = false;
  /** Mirror vertically. */
  @prop flipV = false;
  /** Sprite sheet columns. */
  @prop({ type: "int", min: 1 }) hframes = 1;
  /** Sprite sheet rows. */
  @prop({ type: "int", min: 1 }) vframes = 1;
  /** Current frame index in the sheet (row-major). */
  @prop({ type: "int", min: 0 }) frame = 0;
}
