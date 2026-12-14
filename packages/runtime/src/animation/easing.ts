/** Tween transition curves (Godot's Tween.TransitionType, camelCase). */
export const TRANSITIONS = [
  "linear",
  "sine",
  "quint",
  "quart",
  "quad",
  "expo",
  "elastic",
  "cubic",
  "circ",
  "bounce",
  "back",
  "spring",
] as const;
export type TransitionType = (typeof TRANSITIONS)[number];

/** Which end of the curve the transition applies to (Godot's Tween.EaseType). */
export const EASES = ["in", "out", "inOut", "outIn"] as const;
export type EaseType = (typeof EASES)[number];

// "In" curves on 0..1 (Robert Penner's equations, as in Godot).
function easeIn(trans: TransitionType, t: number): number {
  switch (trans) {
    case "linear":
      return t;
    case "sine":
      return 1 - Math.cos((t * Math.PI) / 2);
    case "quad":
      return t * t;
    case "cubic":
      return t * t * t;
    case "quart":
      return t * t * t * t;
    case "quint":
      return t * t * t * t * t;
    case "expo":
      return t === 0 ? 0 : Math.pow(2, 10 * (t - 1));
    case "circ":
      return 1 - Math.sqrt(1 - t * t);
    case "elastic": {
      if (t === 0 || t === 1) return t;
      const p = 0.3;
      const s = p / 4;
      const u = t - 1;
      return -(Math.pow(2, 10 * u) * Math.sin(((u - s) * (2 * Math.PI)) / p));
    }
    case "back": {
      const s = 1.70158;
      return t * t * ((s + 1) * t - s);
    }
    case "bounce":
      return 1 - bounceOut(1 - t);
    case "spring":
      return 1 - springOut(1 - t);
  }
}

function bounceOut(t: number): number {
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) return 7.5625 * (t -= 1.5 / 2.75) * t + 0.75;
  if (t < 2.5 / 2.75) return 7.5625 * (t -= 2.25 / 2.75) * t + 0.9375;
  return 7.5625 * (t -= 2.625 / 2.75) * t + 0.984375;
}

function springOut(t: number): number {
  const s = 1 - t;
  return (Math.sin(t * Math.PI * (0.2 + 2.5 * t * t * t)) * Math.pow(s, 2.2) + t) * (1 + 1.2 * s);
}

/** Eased progress for linear progress `t` in 0..1. */
export function ease(trans: TransitionType, easeType: EaseType, t: number): number {
  if (trans === "linear") return t;
  switch (easeType) {
    case "in":
      return easeIn(trans, t);
    case "out":
      return 1 - easeIn(trans, 1 - t);
    case "inOut":
      return t < 0.5 ? easeIn(trans, t * 2) / 2 : 1 - easeIn(trans, (1 - t) * 2) / 2;
    case "outIn":
      return t < 0.5 ? (1 - easeIn(trans, 1 - t * 2)) / 2 : 0.5 + easeIn(trans, t * 2 - 1) / 2;
  }
}
