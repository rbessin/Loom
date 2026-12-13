import { isEqualApprox, lerp } from "./math";

/**
 * Mutable 2D vector. Y points down. Methods without `InPlace` return new vectors;
 * `InPlace` variants mutate `this` and return it (use them in hot paths).
 */
export class Vector2 {
  constructor(
    public x = 0,
    public y = 0,
  ) {}

  static readonly ZERO: Readonly<Vector2> = Object.freeze(new Vector2(0, 0));
  static readonly ONE: Readonly<Vector2> = Object.freeze(new Vector2(1, 1));
  static readonly UP: Readonly<Vector2> = Object.freeze(new Vector2(0, -1));
  static readonly DOWN: Readonly<Vector2> = Object.freeze(new Vector2(0, 1));
  static readonly LEFT: Readonly<Vector2> = Object.freeze(new Vector2(-1, 0));
  static readonly RIGHT: Readonly<Vector2> = Object.freeze(new Vector2(1, 0));

  static fromAngle(angle: number, length = 1): Vector2 {
    return new Vector2(Math.cos(angle) * length, Math.sin(angle) * length);
  }

  clone(): Vector2 {
    return new Vector2(this.x, this.y);
  }
  set(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  copyFrom(v: Readonly<Vector2>): this {
    this.x = v.x;
    this.y = v.y;
    return this;
  }

  add(v: Readonly<Vector2>): Vector2 {
    return new Vector2(this.x + v.x, this.y + v.y);
  }
  sub(v: Readonly<Vector2>): Vector2 {
    return new Vector2(this.x - v.x, this.y - v.y);
  }
  mul(s: number | Readonly<Vector2>): Vector2 {
    return typeof s === "number" ? new Vector2(this.x * s, this.y * s) : new Vector2(this.x * s.x, this.y * s.y);
  }
  div(s: number | Readonly<Vector2>): Vector2 {
    return typeof s === "number" ? new Vector2(this.x / s, this.y / s) : new Vector2(this.x / s.x, this.y / s.y);
  }
  neg(): Vector2 {
    return new Vector2(-this.x, -this.y);
  }

  addInPlace(v: Readonly<Vector2>): this {
    this.x += v.x;
    this.y += v.y;
    return this;
  }
  subInPlace(v: Readonly<Vector2>): this {
    this.x -= v.x;
    this.y -= v.y;
    return this;
  }
  mulInPlace(s: number): this {
    this.x *= s;
    this.y *= s;
    return this;
  }

  dot(v: Readonly<Vector2>): number {
    return this.x * v.x + this.y * v.y;
  }
  cross(v: Readonly<Vector2>): number {
    return this.x * v.y - this.y * v.x;
  }
  length(): number {
    return Math.hypot(this.x, this.y);
  }
  lengthSquared(): number {
    return this.x * this.x + this.y * this.y;
  }
  distanceTo(v: Readonly<Vector2>): number {
    return Math.hypot(v.x - this.x, v.y - this.y);
  }
  distanceSquaredTo(v: Readonly<Vector2>): number {
    const dx = v.x - this.x;
    const dy = v.y - this.y;
    return dx * dx + dy * dy;
  }
  normalized(): Vector2 {
    const l = this.length();
    return l === 0 ? new Vector2() : new Vector2(this.x / l, this.y / l);
  }
  /** Angle of this vector in radians, measured from +X toward +Y (clockwise on screen). */
  angle(): number {
    return Math.atan2(this.y, this.x);
  }
  angleTo(v: Readonly<Vector2>): number {
    return Math.atan2(this.cross(v), this.dot(v));
  }
  angleToPoint(p: Readonly<Vector2>): number {
    return Math.atan2(p.y - this.y, p.x - this.x);
  }
  directionTo(p: Readonly<Vector2>): Vector2 {
    return new Vector2(p.x - this.x, p.y - this.y).normalized();
  }
  rotated(angle: number): Vector2 {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return new Vector2(this.x * c - this.y * s, this.x * s + this.y * c);
  }
  lerp(to: Readonly<Vector2>, t: number): Vector2 {
    return new Vector2(lerp(this.x, to.x, t), lerp(this.y, to.y, t));
  }
  moveToward(to: Readonly<Vector2>, delta: number): Vector2 {
    const dx = to.x - this.x;
    const dy = to.y - this.y;
    const d = Math.hypot(dx, dy);
    if (d <= delta || d === 0) return new Vector2(to.x, to.y);
    return new Vector2(this.x + (dx / d) * delta, this.y + (dy / d) * delta);
  }
  limitLength(max = 1): Vector2 {
    const l = this.length();
    return l > max && l > 0 ? this.mul(max / l) : this.clone();
  }
  /** Removes the component along `normal` (normal must be unit length). */
  slide(normal: Readonly<Vector2>): Vector2 {
    const d = this.dot(normal);
    return new Vector2(this.x - normal.x * d, this.y - normal.y * d);
  }
  bounce(normal: Readonly<Vector2>): Vector2 {
    const d = 2 * this.dot(normal);
    return new Vector2(this.x - normal.x * d, this.y - normal.y * d);
  }
  abs(): Vector2 {
    return new Vector2(Math.abs(this.x), Math.abs(this.y));
  }
  floor(): Vector2 {
    return new Vector2(Math.floor(this.x), Math.floor(this.y));
  }
  round(): Vector2 {
    return new Vector2(Math.round(this.x), Math.round(this.y));
  }
  isEqualApprox(v: Readonly<Vector2>): boolean {
    return isEqualApprox(this.x, v.x) && isEqualApprox(this.y, v.y);
  }
  isZeroApprox(): boolean {
    return isEqualApprox(this.x, 0) && isEqualApprox(this.y, 0);
  }
  equals(v: Readonly<Vector2>): boolean {
    return this.x === v.x && this.y === v.y;
  }
  toArray(): [number, number] {
    return [this.x, this.y];
  }
  toString(): string {
    return `(${fmt(this.x)}, ${fmt(this.y)})`;
  }
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
}
