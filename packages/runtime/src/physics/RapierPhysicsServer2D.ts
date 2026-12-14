import RAPIER from "@dimforge/rapier2d-compat";
import { LoomError } from "../core/errors";
import type { SceneTree } from "../core/SceneTree";
import { Vector2 } from "../math/Vector2";
import { Area2D, RigidBody2D } from "./bodies";
import type { CollisionObject2D } from "./CollisionObject2D";
import type {
  BodyKind,
  CharacterMoveOptions,
  CharacterMoveResult,
  PhysicsServer2D,
  RigidParams,
  ShapeInstance,
  StaticParams,
  CharacterCollision,
  MotionHit,
} from "./PhysicsServer2D";

/** Pixels per Rapier unit. Rapier is tuned for meter-scale objects. */
const SCALE = 100;

let initPromise: Promise<void> | null = null;
/** Loads the Rapier wasm module once. */
export function initRapier(): Promise<void> {
  initPromise ??= RAPIER.init();
  return initPromise;
}

interface BodyRecord {
  id: number;
  owner: CollisionObject2D;
  kind: BodyKind;
  sensor: boolean;
  rb: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
  /** Sensors: what overlaps them. Rigid bodies: the solid bodies touching them. */
  overlaps: Set<CollisionObject2D>;
  controller: RAPIER.KinematicCharacterController | null;
  rigid: RigidParams | null;
  material: StaticParams | null;
}

type PendingSignal = { target: Area2D | RigidBody2D; other: CollisionObject2D; entered: boolean };

/** PhysicsServer2D backed by Rapier 2D (wasm). Create with `await RapierPhysicsServer2D.create()`. */
export class RapierPhysicsServer2D implements PhysicsServer2D {
  readonly name = "rapier2d";
  private world: RAPIER.World;
  private events: RAPIER.EventQueue;
  private bodies = new Map<number, BodyRecord>();
  private byCollider = new Map<number, BodyRecord>();
  private nextId = 1;
  private pending: PendingSignal[] = [];
  private _gravity: Vector2;

  private constructor(gravity: Vector2) {
    this._gravity = gravity.clone();
    this.world = new RAPIER.World({ x: gravity.x / SCALE, y: gravity.y / SCALE });
    this.events = new RAPIER.EventQueue(true);
  }

  static async create(gravity = new Vector2(0, 980)): Promise<RapierPhysicsServer2D> {
    await initRapier();
    return new RapierPhysicsServer2D(gravity);
  }

  get gravity(): Vector2 {
    return this._gravity.clone();
  }
  set gravity(g: Vector2) {
    this._gravity = g.clone();
    this.world.gravity = { x: g.x / SCALE, y: g.y / SCALE };
  }

  attach(_tree: SceneTree): void {}

  detach(): void {
    for (const b of this.bodies.values()) b.controller?.free?.();
    this.world.free();
    this.events.free();
    this.bodies.clear();
    this.byCollider.clear();
  }

  createBody(owner: CollisionObject2D, kind: BodyKind, sensor: boolean): number {
    const desc =
      kind === "rigid"
        ? RAPIER.RigidBodyDesc.dynamic()
        : kind === "kinematic"
          ? RAPIER.RigidBodyDesc.kinematicPositionBased()
          : RAPIER.RigidBodyDesc.fixed();
    const rb = this.world.createRigidBody(desc);
    const rec: BodyRecord = {
      id: this.nextId++,
      owner,
      kind,
      sensor,
      rb,
      colliders: [],
      overlaps: new Set(),
      controller: null,
      rigid: null,
      material: null,
    };
    this.bodies.set(rec.id, rec);
    return rec.id;
  }

  removeBody(body: number): void {
    const rec = this.bodies.get(body);
    if (!rec) return;
    // Emit exits for overlaps involving this body.
    for (const other of this.bodies.values()) {
      if (other === rec || !other.overlaps.has(rec.owner)) continue;
      other.overlaps.delete(rec.owner);
      if (other.owner instanceof Area2D || other.owner instanceof RigidBody2D) {
        this.pending.push({ target: other.owner, other: rec.owner, entered: false });
      }
    }
    for (const c of rec.colliders) this.byCollider.delete(c.handle);
    if (rec.controller) this.world.removeCharacterController(rec.controller);
    this.world.removeRigidBody(rec.rb);
    this.bodies.delete(body);
  }

  private rec(body: number): BodyRecord {
    const r = this.bodies.get(body);
    if (!r) throw new LoomError(`Physics body #${body} doesn't exist (was its node removed from the tree?).`);
    return r;
  }

  setShapes(body: number, shapes: ShapeInstance[], layer: number, mask: number): void {
    const rec = this.rec(body);
    for (const c of rec.colliders) {
      this.byCollider.delete(c.handle);
      this.world.removeCollider(c, false);
    }
    rec.colliders = [];
    const groups = ((layer & 0xffff) << 16) | (mask & 0xffff);
    for (const s of shapes) {
      let desc: RAPIER.ColliderDesc;
      switch (s.shape.type) {
        case "rectangle":
          desc = RAPIER.ColliderDesc.cuboid(s.shape.width / 2 / SCALE, s.shape.height / 2 / SCALE);
          break;
        case "circle":
          desc = RAPIER.ColliderDesc.ball(s.shape.radius / SCALE);
          break;
        case "capsule": {
          const half = Math.max(0, s.shape.height / 2 - s.shape.radius);
          desc = RAPIER.ColliderDesc.capsule(half / SCALE, s.shape.radius / SCALE);
          break;
        }
      }
      desc.setTranslation(s.x / SCALE, s.y / SCALE).setRotation(s.rotation).setCollisionGroups(groups);
      if (rec.sensor) {
        desc
          .setSensor(true)
          .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
          .setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.ALL);
      } else {
        desc.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
        if (rec.kind === "kinematic") desc.setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.ALL);
      }
      // Godot-like combining: bounce takes the larger value, friction the smaller.
      desc.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min);
      if (rec.rigid) {
        desc.setFriction(rec.rigid.friction).setRestitution(rec.rigid.bounce);
        desc.setMass(rec.rigid.mass / Math.max(1, shapes.length));
      } else if (rec.material) {
        desc.setFriction(rec.material.friction).setRestitution(rec.material.bounce);
      }
      const col = this.world.createCollider(desc, rec.rb);
      rec.colliders.push(col);
      this.byCollider.set(col.handle, rec);
    }
  }

  setBodyTransform(body: number, x: number, y: number, rotation: number, teleport = false): void {
    const rec = this.rec(body);
    const t = { x: x / SCALE, y: y / SCALE };
    if (rec.kind === "kinematic") {
      if (teleport) {
        rec.rb.setTranslation(t, true);
        rec.rb.setRotation(rotation, true);
      }
      rec.rb.setNextKinematicTranslation(t);
      rec.rb.setNextKinematicRotation(rotation);
    } else {
      rec.rb.setTranslation(t, true);
      rec.rb.setRotation(rotation, true);
    }
  }

  getBodyTransform(body: number): { x: number; y: number; rotation: number } {
    const rb = this.rec(body).rb;
    const t = rb.translation();
    return { x: t.x * SCALE, y: t.y * SCALE, rotation: rb.rotation() };
  }

  setRigidParams(body: number, p: RigidParams): void {
    const rec = this.rec(body);
    rec.rigid = { ...p };
    rec.rb.setGravityScale(p.gravityScale, true);
    rec.rb.setLinearDamping(p.linearDamp);
    rec.rb.setAngularDamping(p.angularDamp);
    rec.rb.lockRotations(p.lockRotation, true);
    for (const c of rec.colliders) {
      c.setFriction(p.friction);
      c.setRestitution(p.bounce);
      c.setMass(p.mass / Math.max(1, rec.colliders.length));
    }
  }

  setStaticParams(body: number, p: StaticParams): void {
    const rec = this.rec(body);
    rec.material = { ...p };
    for (const c of rec.colliders) {
      c.setFriction(p.friction);
      c.setRestitution(p.bounce);
    }
  }

  getLinearVelocity(body: number): Vector2 {
    const v = this.rec(body).rb.linvel();
    return new Vector2(v.x * SCALE, v.y * SCALE);
  }
  setLinearVelocity(body: number, v: Vector2): void {
    this.rec(body).rb.setLinvel({ x: v.x / SCALE, y: v.y / SCALE }, true);
  }
  getAngularVelocity(body: number): number {
    return this.rec(body).rb.angvel();
  }
  setAngularVelocity(body: number, w: number): void {
    this.rec(body).rb.setAngvel(w, true);
  }
  applyImpulse(body: number, impulse: Vector2, atGlobalPoint?: Vector2): void {
    const rb = this.rec(body).rb;
    // Impulse in px*kg/s -> Rapier units.
    const i = { x: impulse.x / SCALE, y: impulse.y / SCALE };
    if (atGlobalPoint) rb.applyImpulseAtPoint(i, { x: atGlobalPoint.x / SCALE, y: atGlobalPoint.y / SCALE }, true);
    else rb.applyImpulse(i, true);
  }

  moveCharacter(body: number, motion: Vector2, options: CharacterMoveOptions): CharacterMoveResult {
    const rec = this.rec(body);
    const collider = rec.colliders[0];
    if (!collider) {
      return { motion: motion.clone(), collisions: [], grounded: false };
    }
    if (!rec.controller) {
      rec.controller = this.world.createCharacterController(0.5 / SCALE);
      rec.controller.setSlideEnabled(true);
      rec.controller.setApplyImpulsesToDynamicBodies(true);
    }
    const ctl = rec.controller;
    ctl.setUp({ x: options.up.x, y: options.up.y });
    ctl.setMaxSlopeClimbAngle(options.floorMaxAngle);
    ctl.setMinSlopeSlideAngle(options.floorMaxAngle);
    if (options.snapLength > 0) ctl.enableSnapToGround(options.snapLength / SCALE);
    else ctl.disableSnapToGround();
    return this.computeMove(rec, collider, ctl, motion);
  }

  private computeMove(
    rec: BodyRecord,
    collider: RAPIER.Collider,
    ctl: RAPIER.KinematicCharacterController,
    motion: Vector2,
  ): CharacterMoveResult {
    ctl.computeColliderMovement(
      collider,
      { x: motion.x / SCALE, y: motion.y / SCALE },
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      collider.collisionGroups(),
      (other) => other.parent()?.handle !== rec.rb.handle,
    );
    const m = ctl.computedMovement();
    const collisions: CharacterMoveResult["collisions"] = [];
    const n = ctl.numComputedCollisions();
    for (let i = 0; i < n; i++) {
      const c = ctl.computedCollision(i);
      if (!c) continue;
      const otherRec = c.collider ? this.byCollider.get(c.collider.handle) : undefined;
      collisions.push({
        normal: new Vector2(c.normal1.x, c.normal1.y).normalized(),
        position: new Vector2(c.witness1.x * SCALE, c.witness1.y * SCALE),
        collider: otherRec?.owner ?? null,
      });
    }
    return { motion: new Vector2(m.x * SCALE, m.y * SCALE), collisions, grounded: ctl.computedGrounded() };
  }

  findFloor(body: number, up: Vector2, distance: number): CharacterCollision | null {
    const rec = this.rec(body);
    const collider = rec.colliders[0];
    if (!collider) return null;
    const hit = this.world.castShape(
      collider.translation(),
      collider.rotation(),
      { x: -up.x, y: -up.y },
      collider.shape,
      0,
      distance / SCALE,
      true,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      collider.collisionGroups(),
      collider,
      rec.rb,
    );
    if (!hit) return null;
    const owner = this.byCollider.get(hit.collider.handle)?.owner ?? null;
    return {
      normal: new Vector2(hit.normal2.x, hit.normal2.y).normalized(),
      position: new Vector2(hit.witness2.x * SCALE, hit.witness2.y * SCALE),
      collider: owner,
    };
  }

  castMotion(body: number, motion: Vector2, margin: number): MotionHit | null {
    const rec = this.rec(body);
    const collider = rec.colliders[0];
    if (!collider || (motion.x === 0 && motion.y === 0)) return null;
    // The collider's own pose lags until the next step after a teleport; derive it from the body.
    const t = rec.rb.translation();
    const r = rec.rb.rotation();
    const local = collider.translationWrtParent() ?? { x: 0, y: 0 };
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    const hit = this.world.castShape(
      { x: t.x + local.x * cos - local.y * sin, y: t.y + local.x * sin + local.y * cos },
      r + (collider.rotationWrtParent() ?? 0),
      { x: motion.x / SCALE, y: motion.y / SCALE },
      collider.shape,
      margin / SCALE,
      1,
      false,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      collider.collisionGroups(),
      collider,
      rec.rb,
    );
    if (!hit) return null;
    // World queries report the hit collider's side as "1", in world space.
    return {
      fraction: Math.min(1, Math.max(0, hit.time_of_impact)),
      normal: new Vector2(hit.normal1.x, hit.normal1.y).normalized(),
      position: new Vector2(hit.witness1.x * SCALE, hit.witness1.y * SCALE),
      collider: this.byCollider.get(hit.collider.handle)?.owner ?? null,
    };
  }

  getContacts(rigidBody: number): CollisionObject2D[] {
    const rec = this.bodies.get(rigidBody);
    return rec && rec.kind === "rigid" ? [...rec.overlaps].filter((o) => !o._freed) : [];
  }

  getOverlaps(sensorBody: number): CollisionObject2D[] {
    const rec = this.bodies.get(sensorBody);
    return rec ? [...rec.overlaps].filter((o) => !o._freed) : [];
  }

  step(delta: number): void {
    for (const rec of this.bodies.values()) rec.owner._syncToPhysics();
    this.world.timestep = delta;
    this.world.step(this.events);
    for (const rec of this.bodies.values()) if (rec.kind === "rigid") rec.owner._syncFromPhysics();
    for (const rec of this.bodies.values()) if (rec.kind === "kinematic" && !rec.sensor) rec.owner._afterPhysicsStep();

    this.events.drainCollisionEvents((h1, h2, started) => {
      const a = this.byCollider.get(h1);
      const b = this.byCollider.get(h2);
      if (!a || !b || a === b) return;
      this.overlapEvent(a, b, started);
      this.overlapEvent(b, a, started);
    });

    const pending = this.pending;
    this.pending = [];
    for (const p of pending) {
      const t = p.target;
      if (t._freed) continue;
      if (t instanceof RigidBody2D) {
        if (t.contactMonitor) (p.entered ? t.bodyEntered : t.bodyExited).emit(p.other);
      } else if (!t.monitoring) {
        continue;
      } else if (p.other instanceof Area2D) {
        if (!p.other.monitorable) continue;
        (p.entered ? t.areaEntered : t.areaExited).emit(p.other);
      } else {
        (p.entered ? t.bodyEntered : t.bodyExited).emit(p.other);
      }
    }
  }

  private overlapEvent(self: BodyRecord, other: BodyRecord, started: boolean): void {
    // Sensors track overlaps; rigid bodies track solid contacts (areas never "touch" them).
    if (!self.sensor && (self.kind !== "rigid" || other.sensor)) return;
    // Rapier reports per collider pair; keep a set per body so multi-shape bodies fire once.
    if (started) {
      if (self.overlaps.has(other.owner)) return;
      self.overlaps.add(other.owner);
    } else {
      if (!self.overlaps.has(other.owner)) return;
      if (this.stillTouching(self, other)) return;
      self.overlaps.delete(other.owner);
    }
    if (self.owner instanceof Area2D || self.owner instanceof RigidBody2D) {
      this.pending.push({ target: self.owner, other: other.owner, entered: started });
    }
  }

  private stillTouching(a: BodyRecord, b: BodyRecord): boolean {
    for (const ca of a.colliders) {
      for (const cb of b.colliders) {
        if (a.sensor || b.sensor) {
          if (this.world.intersectionPair(ca, cb)) return true;
          continue;
        }
        let touching = false;
        this.world.contactPair(ca, cb, (m) => {
          if (m.numContacts() > 0) touching = true;
        });
        if (touching) return true;
      }
    }
    return false;
  }
}
