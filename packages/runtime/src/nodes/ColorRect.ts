import { prop } from "../core/props";
import { Color } from "../math/Color";
import { Vector2 } from "../math/Vector2";
import { Node2D } from "./Node2D";

/**
 * A solid rectangle, optionally with rounded corners (cornerRadius at half the size makes a circle or
 * pill). Useful for prototyping without art.
 * Unlike Godot's ColorRect (a Control), this is a Node2D and is centered on its position by default.
 */
export class ColorRect extends Node2D {
  static override readonly typeName: string = "ColorRect";

  @prop size = new Vector2(32, 32);
  @prop color = new Color(1, 1, 1, 1);
  @prop centered = true;
  /** Rounds the corners (pixels). Half the smaller side gives a circle (square size) or a pill. */
  @prop({ min: 0 }) cornerRadius = 0;
}
