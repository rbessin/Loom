import { prop } from "../core/props";
import type { SceneTree } from "../core/SceneTree";
import { walk } from "../core/SceneTree";
import { Vector2 } from "../math/Vector2";
import { canvasHooks } from "./CanvasItem";
import { Node2D } from "./Node2D";

const currentByTree = new WeakMap<SceneTree, Camera2D>();

/**
 * The view into the world. The current camera's position is the center of the screen.
 * zoom > 1 zooms in (Godot 4 convention).
 */
export class Camera2D extends Node2D {
  static override readonly typeName: string = "Camera2D";

  /** An enabled camera can become current; the first enabled one in tree order is used unless makeCurrent() picks another. */
  @prop enabled = true;
  /** Magnification: (2, 2) shows things twice as big. */
  @prop zoom = new Vector2(1, 1);
  /** Screen-space shift of the view, in pixels. */
  @prop offset = new Vector2(0, 0);
  /** World-space edges the view never scrolls past. */
  @prop({ type: "int" }) limitLeft = -10000000;
  @prop({ type: "int" }) limitTop = -10000000;
  @prop({ type: "int" }) limitRight = 10000000;
  @prop({ type: "int" }) limitBottom = 10000000;
  /** Follow the node's position smoothly instead of snapping. */
  @prop positionSmoothingEnabled = false;
  /** How fast smoothing catches up (higher is snappier). */
  @prop({ min: 0 }) positionSmoothingSpeed = 5;

  private smoothed: Vector2 | null = null;

  /** Makes this the camera used for rendering. */
  makeCurrent(): void {
    if (this._tree) currentByTree.set(this._tree, this);
  }
  isCurrent(): boolean {
    return this._tree ? Camera2D.getCurrent(this._tree) === this : false;
  }

  /** The camera used for rendering: the one made current, else the first enabled camera in tree order. */
  static getCurrent(tree: SceneTree): Camera2D | null {
    const explicit = currentByTree.get(tree);
    if (explicit && explicit._tree === tree && explicit.enabled && !explicit._freed) return explicit;
    let found: Camera2D | null = null;
    walk(tree.root, (n) => {
      if (!found && n instanceof Camera2D && n.enabled) found = n;
    });
    return found;
  }

  override _internalExitTree(): void {
    this.smoothed = null;
  }

  override _internalProcess(delta: number): void {
    if (!this.positionSmoothingEnabled) {
      this.smoothed = null;
      return;
    }
    const target = this.globalPosition;
    if (!this.smoothed) this.smoothed = target;
    else this.smoothed = this.smoothed.lerp(target, Math.min(1, this.positionSmoothingSpeed * delta));
  }

  /** World point at the center of the screen, after smoothing, offset and limits. */
  getScreenCenterPosition(): Vector2 {
    const base = this.smoothed ?? this.globalPosition;
    const c = base.add(this.offset);
    const tree = this._tree;
    if (tree) {
      const halfW = tree.viewportSize.x / 2 / this.zoom.x;
      const halfH = tree.viewportSize.y / 2 / this.zoom.y;
      if (this.limitRight - this.limitLeft >= halfW * 2) {
        c.x = Math.min(Math.max(c.x, this.limitLeft + halfW), this.limitRight - halfW);
      }
      if (this.limitBottom - this.limitTop >= halfH * 2) {
        c.y = Math.min(Math.max(c.y, this.limitTop + halfH), this.limitBottom - halfH);
      }
    }
    return c;
  }
}

/** Screen (viewport pixels) to world coordinates using the current camera. */
export function screenToWorld(tree: SceneTree, p: Vector2): Vector2 {
  const cam = Camera2D.getCurrent(tree);
  if (!cam) return p.clone();
  const center = cam.getScreenCenterPosition();
  return new Vector2(
    (p.x - tree.viewportSize.x / 2) / cam.zoom.x + center.x,
    (p.y - tree.viewportSize.y / 2) / cam.zoom.y + center.y,
  );
}

/** Inverse of screenToWorld: world position to viewport pixels through the current camera. */
export function worldToScreen(tree: SceneTree, p: Vector2): Vector2 {
  const cam = Camera2D.getCurrent(tree);
  if (!cam) return p.clone();
  const center = cam.getScreenCenterPosition();
  return new Vector2(
    (p.x - center.x) * cam.zoom.x + tree.viewportSize.x / 2,
    (p.y - center.y) * cam.zoom.y + tree.viewportSize.y / 2,
  );
}

canvasHooks.screenToWorld = screenToWorld;
canvasHooks.worldToScreen = worldToScreen;
