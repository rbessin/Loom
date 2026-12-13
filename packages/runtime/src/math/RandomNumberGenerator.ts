/**
 * Seeded PRNG (sfc32). Deterministic across platforms. The scene tree owns one (`tree.rng`);
 * engine code must use it instead of Math.random so `step(n)` runs are reproducible.
 */
export class RandomNumberGenerator {
  private s0 = 0;
  private s1 = 0;
  private s2 = 0;
  private s3 = 0;
  private _seed = 0;

  constructor(seed = 0x10c0) {
    this.seed = seed;
  }

  get seed(): number {
    return this._seed;
  }
  set seed(seed: number) {
    this._seed = seed >>> 0;
    this.s0 = 0x9e3779b9;
    this.s1 = 0x243f6a88;
    this.s2 = 0xb7e15162;
    this.s3 = this._seed;
    for (let i = 0; i < 12; i++) this.nextU32();
  }

  /** Full internal state, for snapshots. */
  getState(): [number, number, number, number] {
    return [this.s0, this.s1, this.s2, this.s3];
  }
  setState(state: readonly [number, number, number, number]): void {
    [this.s0, this.s1, this.s2, this.s3] = state;
  }

  nextU32(): number {
    const t = (((this.s0 + this.s1) >>> 0) + this.s3) >>> 0;
    this.s3 = (this.s3 + 1) >>> 0;
    this.s0 = this.s1 ^ (this.s1 >>> 9);
    this.s1 = (this.s2 + (this.s2 << 3)) >>> 0;
    this.s2 = ((this.s2 << 21) | (this.s2 >>> 11)) >>> 0;
    this.s2 = (this.s2 + t) >>> 0;
    return t;
  }
  /** Float in [0, 1). */
  randf(): number {
    return this.nextU32() / 4294967296;
  }
  randfRange(min: number, max: number): number {
    return min + (max - min) * this.randf();
  }
  /** Integer in [min, max] inclusive. */
  randiRange(min: number, max: number): number {
    return min + Math.floor(this.randf() * (max - min + 1));
  }
  randi(): number {
    return this.nextU32();
  }
  pick<T>(items: readonly T[]): T | undefined {
    return items.length === 0 ? undefined : items[Math.floor(this.randf() * items.length)];
  }
}
