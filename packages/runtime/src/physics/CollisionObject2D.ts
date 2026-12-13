import { prop } from "../core/props";
import { Node2D } from "../nodes/Node2D";
import { Vector2 } from "../math/Vector2";
import type { BodyKind, PhysicsServer2D, ShapeInstance } from "./PhysicsServer2D";
import { CollisionShape2D } from "./CollisionShape2D";

/** Base of bodies and areas. Its CollisionShape2D children define its shape. */
export abstract class CollisionObject2D extends Node2D {
  static override readonly typeName: string = "CollisionObject2D";

  /** Layers this object is in (bitmask, layers 1-16). */
  @prop({ type: "int", min: 0, max: 0xffff }) collisionLayer = 1;
  /** Layers this object detects/collides with (bitmask, layers 1-16). */
  @prop({ type: "int", min: 0, max: 0xffff }) collisionMask = 1;

  /** @internal */ _body: number | null = null;
  /** @internal */ _shapesDirty = true;
  /** @internal last transform written to/read from the physics body */
  _lastSync: { x: number; y: number; rotation: number } | null = null;

  protected abstract _bodyKind(): BodyKind;
  /** Kinematic bodies that should jump to their node's transform instead of sweeping to it. */
  protected _teleportOnSync = false;

  protected _isSensor(): boolean {
    return false;
  }

  protected get physicsServer(): PhysicsServer2D | null {
    return this._tree?.physics ?? null;
  }

  override _internalEnterTree(): void {
    const server = this.physicsServer;
    if (!server) return;
    this._body = server.createBody(this, this._bodyKind(), this._isSensor());
    this._shapesDirty = true;
    this._syncToPhysics(true);
  }

  override _internalExitTree(): void {
    const server = this.physicsServer;
    if (server && this._body !== null) server.removeBody(this._body);
    this._body = null;
    this._lastSync = null;
  }

  setCollisionLayerValue(layer: number, on: boolean): void {
    this.collisionLayer = on ? this.collisionLayer | (1 << (layer - 1)) : this.collisionLayer & ~(1 << (layer - 1));
    this._shapesDirty = true;
  }
  setCollisionMaskValue(layer: number, on: boolean): void {
    this.collisionMask = on ? this.collisionMask | (1 << (layer - 1)) : this.collisionMask & ~(1 << (layer - 1));
    this._shapesDirty = true;
  }

  /** @internal Shapes from direct CollisionShape2D children, relative to this body. */
  _collectShapes(): ShapeInstance[] {
    const out: ShapeInstance[] = [];
    for (const c of this.getChildren()) {
      if (c instanceof CollisionShape2D && !c.disabled) {
        const inst = c._toShapeInstance();
        if (inst) out.push(inst);
      }
    }
    return out;
  }

  /** @internal Called by the physics server before each step. */
  _syncToPhysics(force = false): void {
    const server = this.physicsServer;
    if (!server || this._body === null) return;
    if (this._shapesDirty || force) {
      server.setShapes(this._body, this._collectShapes(), this.collisionLayer, this.collisionMask);
      this._shapesDirty = false;
      this._lastLayers = [this.collisionLayer, this.collisionMask];
    } else if (this._lastLayers[0] !== this.collisionLayer || this._lastLayers[1] !== this.collisionMask) {
      server.setShapes(this._body, this._collectShapes(), this.collisionLayer, this.collisionMask);
      this._lastLayers = [this.collisionLayer, this.collisionMask];
    }
    const g = this.getGlobalTransform();
    const x = g.tx;
    const y = g.ty;
    const rotation = g.getRotation();
    const last = this._lastSync;
    if (force || !last || last.x !== x || last.y !== y || last.rotation !== rotation) {
      server.setBodyTransform(this._body, x, y, rotation, force || this._teleportOnSync);
      this._lastSync = { x, y, rotation };
    }
  }
  private _lastLayers: [number, number] = [-1, -1];

  /** @internal Called by the physics server after each step (rigid bodies override). */
  _syncFromPhysics(): void {}

  /** @internal Called by the physics server after each step, after rigid bodies synced (characters ride platforms here). */
  _afterPhysicsStep(): void {}

  /**
   * How far this body moved (or carries what stands on it) during the last physics step, in pixels.
   * Characters standing on it move by this much. Zero for bodies that don't move.
   * @internal
   */
  _getPlatformMotion(): Vector2 {
    return new Vector2(0, 0);
  }
}
