import { Node } from "../core/Node";
import { prop } from "../core/props";
import { Vector2 } from "../math/Vector2";

/**
 * Draws its CanvasItem children in screen space, unaffected by the camera. Use it for HUDs and menus.
 * Higher `layer` draws on top; the world is layer 0.
 */
export class CanvasLayer extends Node {
  static override readonly typeName: string = "CanvasLayer";

  @prop({ type: "int", min: -128, max: 128 }) layer = 1;
  @prop offset = new Vector2(0, 0);
  @prop visible = true;
  /** @internal */ readonly _isCanvasLayer = true;

  /** The CanvasLayer a node draws in, or null for the world. */
  static of(node: Node): CanvasLayer | null {
    for (let p = node.getParent(); p; p = p.getParent()) if (p instanceof CanvasLayer) return p;
    return null;
  }
}
