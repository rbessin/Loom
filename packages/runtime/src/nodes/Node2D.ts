import { prop } from "../core/props";
import { Transform2D } from "../math/Transform2D";
import { Vector2 } from "../math/Vector2";
import { CanvasItem } from "./CanvasItem";

/** A 2D node with a transform. Y points down; rotation is in radians (clockwise on screen). */
export class Node2D extends CanvasItem {
  static override readonly typeName: string = "Node2D";

  @prop position = new Vector2(0, 0);
  @prop({ degrees: true }) rotation = 0;
  @prop scale = new Vector2(1, 1);
  @prop({ degrees: true }) skew = 0;

  get rotationDegrees(): number {
    return (this.rotation * 180) / Math.PI;
  }
  set rotationDegrees(deg: number) {
    this.rotation = (deg * Math.PI) / 180;
  }

  /** Local transform (relative to the parent). */
  getTransform(): Transform2D {
    return new Transform2D().setFromParts(
      this.position.x,
      this.position.y,
      this.rotation,
      this.scale.x,
      this.scale.y,
      this.skew,
    );
  }

  override getGlobalTransform(): Transform2D {
    const local = this.getTransform();
    const p = this.getParent();
    if (p instanceof CanvasItem) return new Transform2D().setMultiply(p.getGlobalTransform(), local);
    return local;
  }

  private parentGlobal(): Transform2D {
    const p = this.getParent();
    return p instanceof CanvasItem ? p.getGlobalTransform() : new Transform2D();
  }

  get globalPosition(): Vector2 {
    return this.getGlobalTransform().origin;
  }
  set globalPosition(v: Vector2) {
    const local = this.parentGlobal().affineInverse().xform(v);
    this.position.set(local.x, local.y);
  }

  get globalRotation(): number {
    return this.getGlobalTransform().getRotation();
  }
  set globalRotation(r: number) {
    const parentRot = this.parentGlobal().getRotation();
    this.rotation = r - parentRot;
  }

  get globalScale(): Vector2 {
    return this.getGlobalTransform().getScale();
  }

  /** Sets the global transform (position, rotation, scale). */
  setGlobalTransform(t: Transform2D): void {
    const local = this.parentGlobal().affineInverse().multiply(t);
    this.position.set(local.tx, local.ty);
    this.rotation = local.getRotation();
    const s = local.getScale();
    this.scale.set(s.x, s.y);
  }

  /** Converts a global point to this node's local space. */
  toLocal(globalPoint: Vector2): Vector2 {
    return this.getGlobalTransform().affineInverse().xform(globalPoint);
  }
  /** Converts a local point to global space. */
  toGlobal(localPoint: Vector2): Vector2 {
    return this.getGlobalTransform().xform(localPoint);
  }

  /** Mouse position in this node's local coordinates (see getGlobalMousePosition). */
  getLocalMousePosition(): Vector2 {
    return this.toLocal(this.getGlobalMousePosition());
  }

  translate(offset: Vector2): void {
    this.position.addInPlace(offset);
  }
  globalTranslate(offset: Vector2): void {
    this.globalPosition = this.globalPosition.add(offset);
  }
  rotate(radians: number): void {
    this.rotation += radians;
  }
  /** Rotates so +X points at `point` (global). */
  lookAt(point: Vector2): void {
    this.globalRotation = this.globalPosition.angleToPoint(point);
  }
  getAngleTo(point: Vector2): number {
    return this.toLocal(point).angle();
  }
}
