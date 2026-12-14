import { Node } from "../core/Node";
import { prop } from "../core/props";
import { Color } from "../math/Color";
import { Transform2D } from "../math/Transform2D";
import { Vector2 } from "../math/Vector2";

/** Base for everything drawn in 2D. Has no transform itself; see Node2D. */
export class CanvasItem extends Node {
  static override readonly typeName: string = "CanvasItem";

  /** Hidden items and their children aren't drawn (they still run and collide). */
  @prop visible = true;
  /** Tint applied to this item and its children. */
  @prop modulate = new Color(1, 1, 1, 1);
  /** Draw order: higher draws on top. Relative to the parent's zIndex. */
  @prop({ type: "int", min: -4096, max: 4096 }) zIndex = 0;

  show(): void {
    this.visible = true;
  }
  hide(): void {
    this.visible = false;
  }

  isVisibleInTree(): boolean {
    for (let n: Node | null = this; n; n = n.getParent()) {
      if (n instanceof CanvasItem && !n.visible) return false;
      if ((n as { _isCanvasLayer?: boolean })._isCanvasLayer && !(n as unknown as { visible: boolean }).visible) return false;
    }
    return true;
  }

  /** zIndex after adding ancestors' zIndex. */
  getEffectiveZIndex(): number {
    let z = 0;
    for (let n: Node | null = this; n; n = n.getParent()) if (n instanceof CanvasItem) z += n.zIndex;
    return z;
  }

  /** Product of this item's and its ancestors' modulate. */
  getEffectiveModulate(): Color {
    const c = new Color(1, 1, 1, 1);
    for (let n: Node | null = this; n; n = n.getParent()) {
      if (n instanceof CanvasItem) {
        c.r *= n.modulate.r;
        c.g *= n.modulate.g;
        c.b *= n.modulate.b;
        c.a *= n.modulate.a;
      }
    }
    return c;
  }

  /** Global transform. CanvasItem itself has none (identity); Node2D overrides. */
  getGlobalTransform(): Transform2D {
    const p = this.getParent();
    return p instanceof CanvasItem ? p.getGlobalTransform() : new Transform2D();
  }

  /**
   * Mouse position in this item's canvas: world coordinates (through the current camera), or, under a
   * CanvasLayer, screen pixels minus the layer's offset. Compare it with `globalPosition`.
   */
  getGlobalMousePosition(): Vector2 {
    return this.screenToCanvas(this.getTree().input.mousePosition);
  }

  /** Converts a viewport (screen) pixel position to this item's canvas (see getGlobalMousePosition). */
  screenToCanvas(screen: Vector2): Vector2 {
    const layer = canvasLayerOf(this);
    if (layer) return new Vector2(screen.x - layer.offset.x, screen.y - layer.offset.y);
    const tree = this.getTree();
    return canvasHooks.screenToWorld ? canvasHooks.screenToWorld(tree, screen) : screen.clone();
  }

  /** Converts a position in this item's canvas to viewport (screen) pixels. */
  canvasToScreen(canvas: Vector2): Vector2 {
    const layer = canvasLayerOf(this);
    if (layer) return new Vector2(canvas.x + layer.offset.x, canvas.y + layer.offset.y);
    const tree = this.getTree();
    return canvasHooks.worldToScreen ? canvasHooks.worldToScreen(tree, canvas) : canvas.clone();
  }
}

type Tree = import("../core/SceneTree").SceneTree;

/** Hooks set by Camera2D so CanvasItem can convert between screen and world without importing it. */
export const canvasHooks: { screenToWorld: ((tree: Tree, p: Vector2) => Vector2) | null; worldToScreen: ((tree: Tree, p: Vector2) => Vector2) | null } = {
  screenToWorld: null,
  worldToScreen: null,
};

function canvasLayerOf(node: Node): { offset: Vector2 } | null {
  for (let p = node.getParent(); p; p = p.getParent()) {
    if ((p as { _isCanvasLayer?: boolean })._isCanvasLayer) return p as unknown as { offset: Vector2 };
  }
  return null;
}
