import { LoomError } from "../core/errors";
import { prop } from "../core/props";
import { signal } from "../core/Signal";
import { Vector2 } from "../math/Vector2";
import { CollisionObject2D } from "./CollisionObject2D";
import type { BodyKind, CharacterCollision } from "./PhysicsServer2D";

/** A body that doesn't move (floors, walls). Moving it in code teleports it. */
export class StaticBody2D extends CollisionObject2D {
  static override readonly typeName: string = "StaticBody2D";
  protected _bodyKind(): BodyKind {
    return "static";
  }
}

/** A body moved by the physics simulation (gravity, forces, collisions). */
export class RigidBody2D extends CollisionObject2D {
  static override readonly typeName: string = "RigidBody2D";

  @prop({ min: 0.001 }) mass = 1;
  @prop gravityScale = 1;
  @prop({ min: 0 }) linearDamp = 0;
  @prop({ min: 0 }) angularDamp = 0;
  @prop lockRotation = false;
  @prop({ min: 0 }) friction = 1;
  @prop({ min: 0, max: 1 }) bounce = 0;
  /** Initial velocity when the body enters the tree. Read/write the live value with linearVelocity. */
  @prop initialVelocity = new Vector2(0, 0);

  protected _bodyKind(): BodyKind {
    return "rigid";
  }

  override _internalEnterTree(): void {
    super._internalEnterTree();
    const s = this.physicsServer;
    if (s && this._body !== null) {
      s.setRigidParams(this._body, this.rigidParams());
      s.setLinearVelocity(this._body, this.initialVelocity);
    }
  }

  private rigidParams() {
    return {
      mass: this.mass,
      gravityScale: this.gravityScale,
      linearDamp: this.linearDamp,
      angularDamp: this.angularDamp,
      lockRotation: this.lockRotation,
      friction: this.friction,
      bounce: this.bounce,
    };
  }

  get linearVelocity(): Vector2 {
    const s = this.physicsServer;
    return s && this._body !== null ? s.getLinearVelocity(this._body) : this.initialVelocity.clone();
  }
  set linearVelocity(v: Vector2) {
    const s = this.physicsServer;
    if (s && this._body !== null) s.setLinearVelocity(this._body, v);
    else this.initialVelocity = v.clone();
  }
  get angularVelocity(): number {
    const s = this.physicsServer;
    return s && this._body !== null ? s.getAngularVelocity(this._body) : 0;
  }
  set angularVelocity(w: number) {
    const s = this.physicsServer;
    if (s && this._body !== null) s.setAngularVelocity(this._body, w);
  }

  applyCentralImpulse(impulse: Vector2): void {
    const s = this.physicsServer;
    if (s && this._body !== null) s.applyImpulse(this._body, impulse);
  }
  /** Impulse at an offset from the body's origin (global orientation). */
  applyImpulse(impulse: Vector2, offset = new Vector2()): void {
    const s = this.physicsServer;
    if (s && this._body !== null) s.applyImpulse(this._body, impulse, this.globalPosition.add(offset));
  }

  /** Re-applies mass/damping/friction after changing them at runtime. */
  updatePhysicsParams(): void {
    const s = this.physicsServer;
    if (s && this._body !== null) s.setRigidParams(this._body, this.rigidParams());
  }

  override _syncFromPhysics(): void {
    const s = this.physicsServer;
    if (!s || this._body === null) return;
    const t = s.getBodyTransform(this._body);
    const p = this.getParent();
    if (p && "getGlobalTransform" in p) {
      this.globalPosition = new Vector2(t.x, t.y);
      this.globalRotation = t.rotation;
    } else {
      this.position.set(t.x, t.y);
      this.rotation = t.rotation;
    }
    const g = this.getGlobalTransform();
    this._lastSync = { x: g.tx, y: g.ty, rotation: g.getRotation() };
  }
}

export interface KinematicCollision2D {
  /** Normal pointing away from the obstacle, toward this body. */
  normal: Vector2;
  position: Vector2;
  collider: CollisionObject2D | null;
  getNormal(): Vector2;
  getCollider(): CollisionObject2D | null;
  getPosition(): Vector2;
}

/**
 * A body moved by code with collision response: set `velocity`, call `moveAndSlide()` in physicsProcess.
 */
export class CharacterBody2D extends CollisionObject2D {
  static override readonly typeName: string = "CharacterBody2D";

  @prop velocity = new Vector2(0, 0);
  @prop upDirection = new Vector2(0, -1);
  /** Max slope (radians) still considered floor. */
  @prop({ degrees: true, min: 0, max: Math.PI / 2 }) floorMaxAngle = Math.PI / 4;
  /** Keeps the body glued to the floor when walking down slopes/steps (pixels). */
  @prop({ min: 0 }) floorSnapLength = 1;

  protected override _teleportOnSync = true;

  private onFloor = false;
  private onWall = false;
  private onCeiling = false;
  private floorNormal = new Vector2();
  private wallNormal = new Vector2();
  private slideCollisions: KinematicCollision2D[] = [];
  private lastMotion = new Vector2();

  protected _bodyKind(): BodyKind {
    return "kinematic";
  }

  /**
   * Moves by `velocity * delta`, sliding along surfaces. Updates `velocity` (removing the part that
   * pushed into surfaces) and the floor/wall/ceiling state. Returns true if it collided.
   */
  moveAndSlide(): boolean {
    const tree = this._tree;
    if (!tree) throw new LoomError(`${this.getPath()}.moveAndSlide() called while not in the scene tree.`);
    const delta = tree.physicsDelta;
    const motion = this.velocity.mul(delta);
    const s = this.physicsServer;
    this.onFloor = this.onWall = this.onCeiling = false;
    this.slideCollisions = [];
    if (!s || this._body === null) {
      this.globalPosition = this.globalPosition.add(motion);
      this.lastMotion = motion;
      return false;
    }
    this._syncToPhysics();
    const up = this.upDirection.normalized();
    const result = s.moveCharacter(this._body, motion, {
      up,
      floorMaxAngle: this.floorMaxAngle,
      snapLength: this.floorSnapLength,
    });
    this.globalPosition = this.globalPosition.add(result.motion);
    this._syncToPhysics();
    this.lastMotion = result.motion;
    const cosMax = Math.cos(this.floorMaxAngle) - 1e-4;
    for (const c of result.collisions) this.classify(c, up, cosMax);
    // Rapier reports "grounded" within a small tolerance even before touching; count that as floor
    // (so jumps feel right) but only remove velocity for real contacts below.
    if (result.grounded && this.velocity.dot(up) <= 0 && !this.onFloor) {
      this.onFloor = true;
      this.floorNormal = up.clone();
    }
    // Remove velocity that pushes into the surfaces we touched.
    let v = this.velocity.clone();
    for (const c of this.slideCollisions) {
      const d = v.dot(c.normal);
      if (d < 0) v = v.sub(c.normal.mul(d));
    }
    this.velocity = v;
    return this.slideCollisions.length > 0;
  }

  private classify(c: CharacterCollision, up: Vector2, cosMax: number): void {
    const n = c.normal;
    const k: KinematicCollision2D = {
      normal: n,
      position: c.position,
      collider: c.collider,
      getNormal: () => n.clone(),
      getCollider: () => c.collider,
      getPosition: () => c.position.clone(),
    };
    this.slideCollisions.push(k);
    const d = n.dot(up);
    // Box-box contacts can report normals tilted by a fraction of a degree; treat those as flat.
    if (d > 0.999) n.copyFrom(up);
    else if (d < -0.999) n.set(-up.x, -up.y);
    if (d >= cosMax) {
      this.onFloor = true;
      this.floorNormal = n.clone();
    } else if (d <= -cosMax) {
      this.onCeiling = true;
    } else {
      this.onWall = true;
      this.wallNormal = n.clone();
    }
  }

  isOnFloor(): boolean {
    return this.onFloor;
  }
  isOnWall(): boolean {
    return this.onWall;
  }
  isOnCeiling(): boolean {
    return this.onCeiling;
  }
  isOnFloorOnly(): boolean {
    return this.onFloor && !this.onWall && !this.onCeiling;
  }
  getFloorNormal(): Vector2 {
    return this.floorNormal.clone();
  }
  getWallNormal(): Vector2 {
    return this.wallNormal.clone();
  }
  getSlideCollisionCount(): number {
    return this.slideCollisions.length;
  }
  getSlideCollision(i: number): KinematicCollision2D {
    const c = this.slideCollisions[i];
    if (!c) {
      throw new LoomError(
        `${this.getPath()} has ${this.slideCollisions.length} slide collisions this frame; index ${i} is out of range.`,
      );
    }
    return c;
  }
  getLastSlideCollision(): KinematicCollision2D | null {
    return this.slideCollisions[this.slideCollisions.length - 1] ?? null;
  }
  getLastMotion(): Vector2 {
    return this.lastMotion.clone();
  }
}

/** Detects bodies and other areas overlapping it. Doesn't block movement. */
export class Area2D extends CollisionObject2D {
  static override readonly typeName: string = "Area2D";

  @prop monitoring = true;
  @prop monitorable = true;

  bodyEntered = signal<[body: CollisionObject2D]>();
  bodyExited = signal<[body: CollisionObject2D]>();
  areaEntered = signal<[area: Area2D]>();
  areaExited = signal<[area: Area2D]>();

  protected _bodyKind(): BodyKind {
    return "kinematic";
  }
  protected override _isSensor(): boolean {
    return true;
  }

  getOverlappingBodies(): CollisionObject2D[] {
    const s = this.physicsServer;
    if (!s || this._body === null) return [];
    return s.getOverlaps(this._body).filter((o) => !(o instanceof Area2D));
  }
  getOverlappingAreas(): Area2D[] {
    const s = this.physicsServer;
    if (!s || this._body === null) return [];
    return s.getOverlaps(this._body).filter((o): o is Area2D => o instanceof Area2D);
  }
  hasOverlappingBodies(): boolean {
    return this.getOverlappingBodies().length > 0;
  }
  overlapsBody(body: CollisionObject2D): boolean {
    return this.getOverlappingBodies().includes(body);
  }
}
