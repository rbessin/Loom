export const TAU = Math.PI * 2;
export const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const degToRad = (deg: number): number => (deg * Math.PI) / 180;
export const radToDeg = (rad: number): number => (rad * 180) / Math.PI;
export const moveToward = (from: number, to: number, delta: number): number =>
  Math.abs(to - from) <= delta ? to : from + Math.sign(to - from) * delta;
export const isEqualApprox = (a: number, b: number, eps = 1e-5): boolean => Math.abs(a - b) <= eps;
export const wrapf = (v: number, min: number, max: number): number => {
  const range = max - min;
  return range === 0 ? min : v - range * Math.floor((v - min) / range);
};
