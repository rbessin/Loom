import { Vector2 } from "./Vector2";

/**
 * 2D affine transform as a 2x3 matrix: x' = a*x + c*y + tx, y' = b*x + d*y + ty.
 */
export class Transform2D {
  constructor(
    public a = 1,
    public b = 0,
    public c = 0,
    public d = 1,
    public tx = 0,
    public ty = 0,
  ) {}

  static readonly IDENTITY: Readonly<Transform2D> = Object.freeze(new Transform2D());

  /** Compose from position/rotation/scale/skew, matching Godot's Node2D convention. */
  setFromParts(px: number, py: number, rotation: number, sx: number, sy: number, skew = 0): this {
    const cr = Math.cos(rotation);
    const sr = Math.sin(rotation);
    const crs = Math.cos(rotation + skew);
    const srs = Math.sin(rotation + skew);
    this.a = cr * sx;
    this.b = sr * sx;
    this.c = -srs * sy;
    this.d = crs * sy;
    this.tx = px;
    this.ty = py;
    return this;
  }

  copyFrom(t: Readonly<Transform2D>): this {
    this.a = t.a;
    this.b = t.b;
    this.c = t.c;
    this.d = t.d;
    this.tx = t.tx;
    this.ty = t.ty;
    return this;
  }
  clone(): Transform2D {
    return new Transform2D(this.a, this.b, this.c, this.d, this.tx, this.ty);
  }

  /** this = parent * local (writes into `this`; safe if `this` aliases either argument). */
  setMultiply(parent: Readonly<Transform2D>, local: Readonly<Transform2D>): this {
    const a = parent.a * local.a + parent.c * local.b;
    const b = parent.b * local.a + parent.d * local.b;
    const c = parent.a * local.c + parent.c * local.d;
    const d = parent.b * local.c + parent.d * local.d;
    const tx = parent.a * local.tx + parent.c * local.ty + parent.tx;
    const ty = parent.b * local.tx + parent.d * local.ty + parent.ty;
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
    this.tx = tx;
    this.ty = ty;
    return this;
  }

  multiply(t: Readonly<Transform2D>): Transform2D {
    return new Transform2D().setMultiply(this, t);
  }

  affineInverse(): Transform2D {
    const det = this.a * this.d - this.b * this.c;
    if (det === 0) return new Transform2D(0, 0, 0, 0, 0, 0);
    const id = 1 / det;
    const a = this.d * id;
    const b = -this.b * id;
    const c = -this.c * id;
    const d = this.a * id;
    return new Transform2D(a, b, c, d, -(a * this.tx + c * this.ty), -(b * this.tx + d * this.ty));
  }

  xform(v: Readonly<Vector2>): Vector2 {
    return new Vector2(this.a * v.x + this.c * v.y + this.tx, this.b * v.x + this.d * v.y + this.ty);
  }
  xformInPlace(v: Vector2): Vector2 {
    const x = this.a * v.x + this.c * v.y + this.tx;
    v.y = this.b * v.x + this.d * v.y + this.ty;
    v.x = x;
    return v;
  }
  basisXform(v: Readonly<Vector2>): Vector2 {
    return new Vector2(this.a * v.x + this.c * v.y, this.b * v.x + this.d * v.y);
  }

  get origin(): Vector2 {
    return new Vector2(this.tx, this.ty);
  }
  getRotation(): number {
    return Math.atan2(this.b, this.a);
  }
  getScale(): Vector2 {
    const det = this.a * this.d - this.b * this.c;
    return new Vector2(Math.hypot(this.a, this.b), Math.sign(det || 1) * Math.hypot(this.c, this.d));
  }
  getSkew(): number {
    const det = this.a * this.d - this.b * this.c;
    const xAxis = Math.atan2(this.b, this.a);
    const yAxis = Math.atan2(this.d, this.c);
    return yAxis - xAxis - (Math.PI / 2) * Math.sign(det || 1);
  }
}
