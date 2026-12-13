import { prop } from "../core/props";
import { Vector2 } from "../math/Vector2";
import { Node2D } from "./Node2D";

/** Draws a texture, optionally one frame of a sprite sheet. */
export class Sprite2D extends Node2D {
  static override readonly typeName: string = "Sprite2D";

  @prop({ resource: "Texture" }) texture: string | null = null;
  /** Draw centered on the node's position (otherwise the top-left corner is at the position). */
  @prop centered = true;
  @prop offset = new Vector2(0, 0);
  @prop flipH = false;
  @prop flipV = false;
  /** Sprite sheet columns. */
  @prop({ type: "int", min: 1 }) hframes = 1;
  /** Sprite sheet rows. */
  @prop({ type: "int", min: 1 }) vframes = 1;
  /** Current frame index in the sheet (row-major). */
  @prop({ type: "int", min: 0 }) frame = 0;
}
