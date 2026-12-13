import { prop } from "../core/props";
import { Vector2 } from "../math/Vector2";
import { Node2D } from "../nodes/Node2D";
import type { ShapeInstance } from "./PhysicsServer2D";

/**
 * Gives its parent body or area a shape. The shape is centered on this node's position.
 * Unlike Godot (where the shape is a separate resource), the shape is configured directly here.
 */
export class CollisionShape2D extends Node2D {
  static override readonly typeName: string = "CollisionShape2D";

  @prop({ enum: ["rectangle", "circle", "capsule"] }) shape: "rectangle" | "circle" | "capsule" = "rectangle";
  /** Rectangle size (shape = "rectangle"). */
  @prop size = new Vector2(32, 32);
  /** Circle/capsule radius. */
  @prop({ min: 0 }) radius = 16;
  /** Capsule total height (shape = "capsule"). */
  @prop({ min: 0 }) height = 48;
  @prop disabled = false;

  override _internalEnterTree(): void {
    this.markParentDirty();
  }
  override _internalExitTree(): void {
    this.markParentDirty();
  }

  private markParentDirty(): void {
    const p = this.getParent() as { _shapesDirty?: boolean } | null;
    if (p && "_shapesDirty" in p) p._shapesDirty = true;
  }

  /** @internal */
  _toShapeInstance(): ShapeInstance | null {
    const sx = Math.abs(this.scale.x);
    const sy = Math.abs(this.scale.y);
    const base = { x: this.position.x, y: this.position.y, rotation: this.rotation };
    switch (this.shape) {
      case "rectangle":
        if (this.size.x <= 0 || this.size.y <= 0) return null;
        return { ...base, shape: { type: "rectangle", width: this.size.x * sx, height: this.size.y * sy } };
      case "circle":
        if (this.radius <= 0) return null;
        return { ...base, shape: { type: "circle", radius: this.radius * Math.max(sx, sy) } };
      case "capsule":
        if (this.radius <= 0) return null;
        return { ...base, shape: { type: "capsule", radius: this.radius * sx, height: this.height * sy } };
    }
  }
}
