import { LoomError } from "../core/errors";
import { prop } from "../core/props";
import { signal } from "../core/Signal";
import { Vector2 } from "../math/Vector2";
import { CollisionObject2D } from "./CollisionObject2D";
import type { BodyKind, CharacterCollision } from "./PhysicsServer2D";

/**
 * A body that doesn't move on its own (floors, walls). Moving it in code teleports it; use
 * AnimatableBody2D for moving platforms. `constantLinearVelocity` makes it a conveyor belt.
 */
export class StaticBody2D extends CollisionObject2D {
  static override readonly typeName: string = "StaticBody2D";

  /** Surface friction (combined with the other body's: the smaller wins). */
  @prop({ min: 0 }) friction = 1;
  /** Bounciness 0..1 (combined with the other body's: the larger wins). */
  @prop({ min: 0, max: 1 }) bounce = 0;
  /** Carries characters standing on it at this velocity without moving itself (conveyor belts). */
  @prop constantLinearVelocity = new Vector2(0, 0);

  protected _bodyKind(): BodyKind {
    return "static";
  }

  override _internalEnterTree(): void {
    super._internalEnterTree();
    this.updatePhysicsParams();
  }

  /** Re-applies friction/bounce after changing them at runtime. */
  updatePhysicsParams(): void {
    const s = this.physicsServer;
    if (s && this._body !== null) s.setStaticParams(this._body, { friction: this.friction, bounce: this.bounce });
  }

  override _getPlatformMotion(): Vector2 {
    return this.constantLinearVelocity.mul(this._tree?.physicsDelta ?? 0);
  }
}

/**
 * A static body you move from code (moving platforms, doors, elevators). Unlike StaticBody2D it
 * moves smoothly through the physics world, and CharacterBody2Ds standing on it ride along.
 * Move it by setting `position` in physicsProcess.
 */
export class AnimatableBody2D extends StaticBody2D {
  static override readonly typeName: string = "AnimatableBody2D";

  private _motion = new Vector2();
  private _prev: Vector2 | null = null;

  protected override _bodyKind(): BodyKind {
    return "kinematic";
  }

  override _syncToPhysics(force = false): void {
    const pos = this.globalPosition;
    if (this._prev && !force) this._motion = pos.sub(this._prev);
    else this._motion = new Vector2();
    this._prev = pos;
    super._syncToPhysics(force);
  }

  override _internalExitTree(): void {
    super._internalExitTree();
    this._prev = null;
    this._motion = new Vector2();
  }

  /** Velocity of the platform during the last physics step (pixels/second). */
  getPlatformVelocity(): Vector2 {
    const dt = this._tree?.physicsDelta ?? 0;
    return dt > 0 ? this._motion.div(dt) : new Vector2();
  }

  override _getPlatformMotion(): Vector2 {
    return this._motion.add(this.constantLinearVelocity.mul(this._tree?.physicsDelta ?? 0));
  }
}

/** A body moved by the physics simulation (gravity, forces, collisions). */
export class RigidBody2D extends CollisionObject2D {
  static override readonly typeName: string = "RigidBody2D";

  /** Mass in kilograms-equivalent; affects impulses and collisions with other rigid bodies. */
  @prop({ min: 0.001 }) mass = 1;
  /** Multiplier on the project gravity. 0 floats. */
  @prop gravityScale = 1;
  /** Slows linear motion over time (air drag). */
  @prop({ min: 0 }) linearDamp = 0;
  /** Slows rotation over time. */
  @prop({ min: 0 }) angularDamp = 0;
  /** Never rotate from collisions. */
  @prop lockRotation = false;
  @prop({ min: 0 }) friction = 1;
  @prop({ min: 0, max: 1 }) bounce = 0;
  /** Initial velocity when the body enters the tree. Read/write the live value with linearVelocity. */
  @prop initialVelocity = new Vector2(0, 0);
  /** Emit bodyEntered/bodyExited when solid bodies start/stop touching this one, and fill getCollidingBodies(). */
  @prop contactMonitor = false;

  /** A solid body started touching this one (needs contactMonitor). */
  bodyEntered = signal<[body: CollisionObject2D]>();
  /** A solid body stopped touching this one (needs contactMonitor). */
  bodyExited = signal<[body: CollisionObject2D]>();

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

  /** Solid bodies touching this one after the last physics step. Empty unless contactMonitor is on. */
  getCollidingBodies(): CollisionObject2D[] {
    const s = this.physicsServer;
    if (!this.contactMonitor || !s || this._body === null) return [];
    return s.getContacts(this._body);
  }

  override _getPlatformMotion(): Vector2 {
    return this.linearVelocity.mul(this._tree?.physicsDelta ?? 0);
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

/**
 * One collision: what was hit, where, and the contact normal. Returned by moveAndCollide() and
 * getSlideCollision(i) (after moveAndSlide()).
 */
export class KinematicCollision2D {
  constructor(
    hit: CharacterCollision,
    travel: Vector2,
    remainder: Vector2,
  ) {
    this.normal = hit.normal;
    this.position = hit.position;
    this.collider = hit.collider;
    this.travel = travel;
    this.remainder = remainder;
  }
  /** Normal pointing away from the obstacle, toward this body. */
  normal: Vector2;
  /** Contact point (global pixels). */
  position: Vector2;
  collider: CollisionObject2D | null;
  /** Motion the body actually made before (or while sliding past) the collision, in pixels. */
  travel: Vector2;
  /** Motion left over: moveAndCollide's motion minus travel. Slide or bounce it yourself. */
  remainder: Vector2;

  getNormal(): Vector2 {
    return this.normal.clone();
  }
  getCollider(): CollisionObject2D | null {
    return this.collider;
  }
  getPosition(): Vector2 {
    return this.position.clone();
  }
  getTravel(): Vector2 {
    return this.travel.clone();
  }
  getRemainder(): Vector2 {
    return this.remainder.clone();
  }
  /** Angle (radians) between the normal and `upDirection`: 0 for a floor, PI/2 for a wall. */
  getAngle(upDirection = new Vector2(0, -1)): number {
    const d = this.normal.dot(upDirection.normalized());
    return Math.acos(Math.min(1, Math.max(-1, d)));
  }
  /** Velocity of the body that was hit (pixels/second); zero for static bodies. */
  getColliderVelocity(): Vector2 {
    const c = this.collider;
    if (!c || c._freed) return new Vector2();
    if (c instanceof RigidBody2D) return c.linearVelocity;
    if (c instanceof CharacterBody2D) return c.getRealVelocity();
    if (c instanceof AnimatableBody2D) return c.getPlatformVelocity();
    if (c instanceof StaticBody2D) return c.constantLinearVelocity.clone();
    return new Vector2();
  }
}

/**
 * A body moved by code with collision response: set `velocity`, call `moveAndSlide()` in physicsProcess.
 */
export class CharacterBody2D extends CollisionObject2D {
  static override readonly typeName: string = "CharacterBody2D";

  /** Pixels/second. Set it, then call moveAndSlide(); moveAndSlide removes the part that pushed into surfaces. */
  @prop velocity = new Vector2(0, 0);
  /** Which way is up for isOnFloor/isOnCeiling. (0, -1) is up on screen. */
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
  private floorCollider: CollisionObject2D | null = null;
  private platformVelocity = new Vector2();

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
    const wasOnFloor = this.onFloor;
    const leavingPlatformVelocity = this.platformVelocity.clone();
    this.onFloor = this.onWall = this.onCeiling = false;
    this.floorCollider = null;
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
    const remainder = motion.sub(result.motion);
    for (const c of result.collisions) this.classify(c, up, cosMax, result.motion, remainder);
    // Rapier reports "grounded" within a small tolerance even before touching; count that as floor
    // (so jumps feel right) but only remove velocity for real contacts below.
    if (result.grounded && this.velocity.dot(up) <= 0 && !this.onFloor) {
      this.onFloor = true;
      this.floorNormal = up.clone();
    }
    if (this.onFloor && !this.floorCollider) {
      // Standing within Rapier's tolerance has no contact; look below to know what we stand on.
      const hit = s.findFloor(this._body, up, this.floorSnapLength + 2);
      if (hit) this.floorCollider = hit.collider;
    }
    this.platformVelocity = this.floorCollider && !this.floorCollider._freed ? this.floorCollider._getPlatformMotion().div(delta) : new Vector2();
    // Remove velocity that pushes into the surfaces we touched.
    let v = this.velocity.clone();
    for (const c of this.slideCollisions) {
      const d = v.dot(c.normal);
      if (d < 0) v = v.sub(c.normal.mul(d));
    }
    // Leaving a moving platform (jumping or walking off) keeps its momentum, as in Godot.
    if (wasOnFloor && !this.onFloor) v = v.add(leavingPlatformVelocity);
    this.velocity = v;
    return this.slideCollisions.length > 0;
  }

  /**
   * Moves by `motion` (pixels, not velocity) and stops at the first obstacle, as in Godot. Returns
   * the collision (with getRemainder() for what's left) or null if the whole motion was free. With
   * `testOnly` it only reports what would happen. Doesn't change `velocity` or the floor/wall state:
   * bounce with `velocity = velocity.bounce(collision.getNormal())`.
   */
  moveAndCollide(motion: Vector2, testOnly = false, safeMargin = 0.08): KinematicCollision2D | null {
    if (!this._tree) throw new LoomError(`${this.getPath()}.moveAndCollide() called while not in the scene tree.`);
    const s = this.physicsServer;
    let travel = motion.clone();
    let collision: KinematicCollision2D | null = null;
    if (s && this._body !== null) {
      this._syncToPhysics();
      const hit = s.castMotion(this._body, motion, safeMargin);
      if (hit) {
        travel = motion.mul(hit.fraction);
        collision = new KinematicCollision2D(hit, travel, motion.sub(travel));
      }
    }
    if (!testOnly) {
      this.globalPosition = this.globalPosition.add(travel);
      if (s && this._body !== null) this._syncToPhysics();
      this.lastMotion = travel;
    }
    return collision;
  }

  /** @internal Rides the floor's motion (moving platforms, conveyors) after the physics step. */
  override _afterPhysicsStep(): void {
    if (!this.onFloor || !this.floorCollider || this.floorCollider._freed || !this.floorCollider.isInsideTree()) return;
    const m = this.floorCollider._getPlatformMotion();
    if (m.x === 0 && m.y === 0) return;
    this.globalPosition = this.globalPosition.add(m);
    this._syncToPhysics();
  }

  private classify(c: CharacterCollision, up: Vector2, cosMax: number, travel: Vector2, remainder: Vector2): void {
    const n = c.normal;
    this.slideCollisions.push(new KinematicCollision2D(c, travel.clone(), remainder.clone()));
    const d = n.dot(up);
    // Box-box contacts can report normals tilted by a fraction of a degree; treat those as flat.
    if (d > 0.999) n.copyFrom(up);
    else if (d < -0.999) n.set(-up.x, -up.y);
    if (d >= cosMax) {
      this.onFloor = true;
      this.floorNormal = n.clone();
      this.floorCollider = c.collider;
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
  /** The body this character stands on (after moveAndSlide), or null. */
  getFloorCollider(): CollisionObject2D | null {
    return this.onFloor ? this.floorCollider : null;
  }
  /** Velocity of what the character stands on (moving platform, conveyor), pixels/second. */
  getPlatformVelocity(): Vector2 {
    return this.platformVelocity.clone();
  }
  /** How fast the character actually moved during the last moveAndSlide (after collisions), pixels/second. */
  getRealVelocity(): Vector2 {
    const dt = this._tree?.physicsDelta ?? 0;
    return dt > 0 ? this.lastMotion.div(dt) : new Vector2();
  }
  /** Character's own motion only: CharacterBody2Ds standing on this one ride along with it. */
  override _getPlatformMotion(): Vector2 {
    return this.lastMotion.clone();
  }
}

/** Detects bodies and other areas overlapping it. Doesn't block movement. */
export class Area2D extends CollisionObject2D {
  static override readonly typeName: string = "Area2D";

  /** Detect bodies and areas entering (emit the signals). */
  @prop monitoring = true;
  /** Other areas can detect this one. */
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
