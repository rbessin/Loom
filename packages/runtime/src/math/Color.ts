import { lerp } from "./math";

const NAMED: Record<string, string> = {
  white: "#ffffff",
  black: "#000000",
  red: "#ff0000",
  green: "#00ff00",
  blue: "#0000ff",
  yellow: "#ffff00",
  cyan: "#00ffff",
  magenta: "#ff00ff",
  gray: "#808080",
  orange: "#ffa500",
  purple: "#800080",
  transparent: "#00000000",
};

/** RGBA color with float channels in 0..1. Serialized as "#rrggbbaa". */
export class Color {
  constructor(
    public r = 1,
    public g = 1,
    public b = 1,
    public a = 1,
  ) {}

  static readonly WHITE: Readonly<Color> = Object.freeze(new Color(1, 1, 1, 1));

  /** Accepts "#rgb", "#rgba", "#rrggbb", "#rrggbbaa" or a basic color name. Returns null if invalid. */
  static parse(input: string): Color | null {
    let s = input.trim().toLowerCase();
    if (NAMED[s]) s = NAMED[s]!;
    if (!s.startsWith("#")) return null;
    let hex = s.slice(1);
    if (!/^[0-9a-f]+$/.test(hex)) return null;
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((ch) => ch + ch).join("");
    if (hex.length === 6) hex += "ff";
    if (hex.length !== 8) return null;
    const n = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
    return new Color(n(0), n(2), n(4), n(6));
  }
  static fromHex(input: string): Color {
    const c = Color.parse(input);
    if (!c) throw new Error(`Invalid color "${input}". Use "#rrggbb", "#rrggbbaa" or a name like "red".`);
    return c;
  }
  static named(): string[] {
    return Object.keys(NAMED);
  }

  toHex(): string {
    const h = (v: number) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, "0");
    return `#${h(this.r)}${h(this.g)}${h(this.b)}${h(this.a)}`;
  }
  /** 0xRRGGBB, for renderers. */
  toRgbNumber(): number {
    const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
    return (c(this.r) << 16) | (c(this.g) << 8) | c(this.b);
  }
  lerp(to: Readonly<Color>, t: number): Color {
    return new Color(lerp(this.r, to.r, t), lerp(this.g, to.g, t), lerp(this.b, to.b, t), lerp(this.a, to.a, t));
  }
  clone(): Color {
    return new Color(this.r, this.g, this.b, this.a);
  }
  equals(c: Readonly<Color>): boolean {
    return this.toHex() === c.toHex();
  }
  toString(): string {
    return this.toHex();
  }
}
