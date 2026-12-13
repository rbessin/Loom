import { prop } from "../core/props";
import { Color } from "../math/Color";
import { Node2D } from "./Node2D";

/** Draws text. The node's position is the text's top-left corner, or its anchor per `horizontalAlignment`. */
export class Label extends Node2D {
  static override readonly typeName: string = "Label";

  @prop({ multiline: true }) text = "";
  @prop({ type: "int", min: 1 }) fontSize = 16;
  @prop color = new Color(1, 1, 1, 1);
  @prop({ enum: ["left", "center", "right"] }) horizontalAlignment: "left" | "center" | "right" = "left";
  @prop({ resource: "Font" }) font: string | null = null;
}
