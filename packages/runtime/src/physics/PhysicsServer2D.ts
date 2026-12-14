import type { SceneTree } from "../core/SceneTree";
import type { Vector2 } from "../math/Vector2";
import type { CollisionObject2D } from "./CollisionObject2D";

export type BodyKind = "static" | "rigid" | "kinematic";

export type Shape2D =
  | { type: "rectangle"; width: number; height: number }
  | { type: "circle"; radius: number }
  | { type: "capsule"; radius: number; height: number };

export interface ShapeInstance {
  shape: Shape2D;
  /** Offset and rotation relative to the body origin (pixels, radians). */
  x: number;
  y: number;
  rotation: number;
}

export interface StaticParams {
  friction: number;
  bounce: number;
}

export interface RigidParams {
  mass: number;
  gravityScale: number;
  linearDamp: number;
  angularDamp: number;
  lockRotation: boolean;
  friction: number;
  bounce: number;
}

export interface CharacterMoveOptions {
  up: Vector2;
  floorMaxAngle: number;
  snapLength: number;
}

export interface CharacterCollision {
  /** Normal pointing from the obstacle toward the character. */
  normal: Vector2;
  position: Vector2;
  collider: CollisionObject2D | null;
}

/** A shape cast hit from castMotion(): where the body would first touch something along its motion. */
export interface MotionHit extends CharacterCollision {
  /** Fraction of the motion (0..1) the body can travel before it is `margin` pixels from the obstacle. */
  fraction: number;
}

export interface CharacterMoveResult {
  /** Motion actually applied (pixels). */
  motion: Vector2;
  collisions: CharacterCollision[];
  grounded: boolean;
}

/**
 * Backend-agnostic 2D physics. Units are pixels and radians at this boundary; implementations
 * convert internally. Nodes call these methods; the tree calls `step()` once per physics tick.
 */
export interface PhysicsServer2D {
  readonly name: string;
  gravity: Vector2;
  attach(tree: SceneTree): void;
  detach(): void;

  createBody(owner: CollisionObject2D, kind: BodyKind, sensor: boolean): number;
  removeBody(body: number): void;
  setShapes(body: number, shapes: ShapeInstance[], layer: number, mask: number): void;
  /**
   * Places a body. Rigid/static bodies move instantly. Kinematic bodies move to the target during the
   * next step (sweeping, so areas detect what they pass through) unless `teleport` is true.
   */
  setBodyTransform(body: number, x: number, y: number, rotation: number, teleport?: boolean): void;
  getBodyTransform(body: number): { x: number; y: number; rotation: number };
  setRigidParams(body: number, params: RigidParams): void;
  /** Surface material of a static/kinematic body (what rigid bodies bounce off and slide on). */
  setStaticParams(body: number, params: StaticParams): void;
  getLinearVelocity(body: number): Vector2;
  setLinearVelocity(body: number, v: Vector2): void;
  getAngularVelocity(body: number): number;
  setAngularVelocity(body: number, w: number): void;
  applyImpulse(body: number, impulse: Vector2, atGlobalPoint?: Vector2): void;
  moveCharacter(body: number, motion: Vector2, options: CharacterMoveOptions): CharacterMoveResult;
  /** What a character's first shape would hit within `distance` pixels along -up (its floor), if anything. */
  findFloor(body: number, up: Vector2, distance: number): CharacterCollision | null;
  /**
   * Sweeps a body's first shape along `motion` (pixels) without moving it. Returns the first solid
   * obstacle it would come within `margin` pixels of, or null if the whole motion is free.
   * Starting inside an obstacle and moving out of it is not a hit.
   */
  castMotion(body: number, motion: Vector2, margin: number): MotionHit | null;
  /** Bodies and areas currently overlapping a sensor body. */
  getOverlaps(sensorBody: number): CollisionObject2D[];
  /** Solid bodies currently touching a rigid body (tracked for every rigid body; signals go to contact-monitored ones). */
  getContacts(rigidBody: number): CollisionObject2D[];

  step(delta: number): void;
}
