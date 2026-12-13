import { Vector2 } from "./Vector2";

/** Axis-aligned rectangle: `position` is the top-left corner (Y-down). */
export class Rect2 {
  constructor(
    public position = new Vector2(),
    public size = new Vector2(),
  ) {}
  static fromXYWH(x: number, y: number, w: number, h: number): Rect2 {
    return new Rect2(new Vector2(x, y), new Vector2(w, h));
  }
  get end(): Vector2 {
    return this.position.add(this.size);
  }
  getCenter(): Vector2 {
    return new Vector2(this.position.x + this.size.x / 2, this.position.y + this.size.y / 2);
  }
  hasPoint(p: Readonly<Vector2>): boolean {
    return (
      p.x >= this.position.x &&
      p.y >= this.position.y &&
      p.x < this.position.x + this.size.x &&
      p.y < this.position.y + this.size.y
    );
  }
  intersects(r: Readonly<Rect2>): boolean {
    return (
      this.position.x < r.position.x + r.size.x &&
      r.position.x < this.position.x + this.size.x &&
      this.position.y < r.position.y + r.size.y &&
      r.position.y < this.position.y + this.size.y
    );
  }
  grow(by: number): Rect2 {
    return Rect2.fromXYWH(this.position.x - by, this.position.y - by, this.size.x + by * 2, this.size.y + by * 2);
  }
  clone(): Rect2 {
    return new Rect2(this.position.clone(), this.size.clone());
  }
}
