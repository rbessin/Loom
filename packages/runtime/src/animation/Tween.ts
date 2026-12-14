import { didYouMean, LoomError } from "../core/errors";
import { formatValue } from "../core/Logger";
import type { Node } from "../core/Node";
import { signal } from "../core/Signal";
import type { SceneTree } from "../core/SceneTree";
import { Color } from "../math/Color";
import { Vector2 } from "../math/Vector2";
import { ease, EASES, TRANSITIONS, type EaseType, type TransitionType } from "./easing";

/** Fixed steps of 1/60 s don't add up exactly; a tweener this close to its end counts as finished. */
const EPSILON = 1e-9;

/** Values a tween can interpolate. */
export type TweenValue = number | Vector2 | Color;

type Kind = "number" | "vector2" | "color";

function kindOf(v: unknown): Kind | null {
  if (typeof v === "number") return "number";
  if (v instanceof Vector2) return "vector2";
  if (v instanceof Color) return "color";
  return null;
}

function checkTrans(t: TransitionType): TransitionType {
  if (!TRANSITIONS.includes(t))
    throw new LoomError(
      `Unknown transition "${String(t)}".${didYouMean(String(t), TRANSITIONS)} Use one of: ${TRANSITIONS.join(", ")}.`,
    );
  return t;
}
function checkEase(e: EaseType): EaseType {
  if (!EASES.includes(e))
    throw new LoomError(
      `Unknown ease "${String(e)}".${didYouMean(String(e), EASES)} Use one of: ${EASES.join(", ")}.`,
    );
  return e;
}

/** One animation inside a Tween step. */
export abstract class Tweener {
  /** @internal */ _tween: Tween;
  /** @internal */ _delay = 0;
  /** @internal */ _elapsed = 0;
  /** @internal */ _done = false;
  /** Emitted when this tweener finishes. */
  finished = signal();

  constructor(tween: Tween) {
    this._tween = tween;
  }

  /** Waits `delay` seconds (after its step starts) before running. */
  setDelay(delay: number): this {
    this._delay = Math.max(0, delay);
    return this;
  }

  /** @internal Called when the tweener's step starts (each loop). */
  _start(): void {
    this._elapsed = 0;
    this._done = false;
  }

  /**
   * @internal Advances by `delta` seconds. Returns the time it didn't use (>= 0) once it's finished,
   * or -1 while it still runs.
   */
  abstract _step(delta: number): number;

  protected finish(): void {
    this._done = true;
    this.finished.emit();
  }
}

/** Animates a property from its value when the step starts (or `from()`) to a final value. */
export class PropertyTweener extends Tweener {
  private readonly holder: Record<string, unknown>;
  private readonly key: string;
  private readonly kind: Kind;
  private readonly final: TweenValue;
  private readonly duration: number;
  private fromValue: TweenValue | null = null;
  private relative = false;
  private trans: TransitionType | null = null;
  private easeType: EaseType | null = null;
  // Allocated once and reused each frame (no allocation while animating).
  private readonly startValue: Vector2 | Color | null;
  private startNumber = 0;
  private readonly endValue: Vector2 | Color | null;
  private endNumber = 0;
  private readonly inPlace: boolean;

  /** @internal */
  constructor(tween: Tween, object: object, property: string, final: TweenValue, duration: number) {
    super(tween);
    const { holder, key, current, label } = resolveProperty(object, property);
    const kind = kindOf(current);
    if (!kind) {
      throw new LoomError(
        `Can't tween ${label}: its value ${formatValue(current)} isn't a number, Vector2 or Color.`,
      );
    }
    if (kindOf(final) !== kind) {
      throw new LoomError(
        `Can't tween ${label} to ${formatValue(final)}: it holds a ${kind === "vector2" ? "Vector2" : kind === "color" ? "Color" : "number"}, so the final value must be one too.`,
      );
    }
    if (!(duration >= 0))
      throw new LoomError(`Tween duration for ${label} must be 0 or more seconds, got ${duration}.`);
    this.holder = holder;
    this.key = key;
    this.kind = kind;
    this.final = kind === "number" ? final : (final as Vector2 | Color).clone();
    this.duration = duration;
    this.startValue = kind === "vector2" ? new Vector2() : kind === "color" ? new Color() : null;
    this.endValue = kind === "vector2" ? new Vector2() : kind === "color" ? new Color() : null;
    // Plain fields (position, modulate, ...) are updated in place; accessors (globalPosition) are assigned.
    const desc = findDescriptor(holder, key);
    this.inPlace = kind !== "number" && !!desc && "value" in desc;
  }

  /** Starts from `value` instead of the property's value when the step starts. */
  from(value: TweenValue): this {
    if (kindOf(value) !== this.kind)
      throw new LoomError(
        `from(${formatValue(value)}) doesn't match the property, which holds a ${this.kind}.`,
      );
    this.fromValue = this.kind === "number" ? value : (value as Vector2 | Color).clone();
    return this;
  }
  /** Starts from the property's current value now (rather than when the step starts). */
  fromCurrent(): this {
    const v = this.holder[this.key] as TweenValue;
    this.fromValue = typeof v === "number" ? v : v.clone();
    return this;
  }
  /** Treats the final value as an offset from the start value. */
  asRelative(): this {
    this.relative = true;
    return this;
  }
  setTrans(trans: TransitionType): this {
    this.trans = checkTrans(trans);
    return this;
  }
  setEase(easeType: EaseType): this {
    this.easeType = checkEase(easeType);
    return this;
  }

  override _start(): void {
    super._start();
    const from = this.fromValue ?? (this.holder[this.key] as TweenValue);
    if (this.kind === "number") {
      this.startNumber = from as number;
      this.endNumber = this.relative ? this.startNumber + (this.final as number) : (this.final as number);
    } else if (this.kind === "vector2") {
      const s = this.startValue as Vector2;
      const f = this.final as Vector2;
      s.set((from as Vector2).x, (from as Vector2).y);
      (this.endValue as Vector2).set(this.relative ? s.x + f.x : f.x, this.relative ? s.y + f.y : f.y);
    } else {
      const s = this.startValue as Color;
      const f = this.final as Color;
      const c = from as Color;
      s.r = c.r;
      s.g = c.g;
      s.b = c.b;
      s.a = c.a;
      const e = this.endValue as Color;
      e.r = this.relative ? s.r + f.r : f.r;
      e.g = this.relative ? s.g + f.g : f.g;
      e.b = this.relative ? s.b + f.b : f.b;
      e.a = this.relative ? s.a + f.a : f.a;
    }
  }

  _step(delta: number): number {
    if (this._done) return delta;
    this._elapsed += delta;
    const t = this._elapsed - this._delay;
    if (t < -EPSILON) return -1;
    const done = t >= this.duration - EPSILON;
    const k = done
      ? 1
      : ease(this.trans ?? this._tween._trans, this.easeType ?? this._tween._ease, t / this.duration);
    this.apply(k);
    if (!done) return -1;
    this.finish();
    return Math.max(0, t - this.duration);
  }

  private apply(k: number): void {
    if (this.kind === "number") {
      this.holder[this.key] = this.startNumber + (this.endNumber - this.startNumber) * k;
      return;
    }
    const target = this.inPlace
      ? (this.holder[this.key] as Vector2 | Color)
      : this.kind === "vector2"
        ? new Vector2()
        : new Color();
    if (this.kind === "vector2") {
      const s = this.startValue as Vector2;
      const e = this.endValue as Vector2;
      (target as Vector2).set(s.x + (e.x - s.x) * k, s.y + (e.y - s.y) * k);
    } else {
      const s = this.startValue as Color;
      const e = this.endValue as Color;
      const c = target as Color;
      c.r = s.r + (e.r - s.r) * k;
      c.g = s.g + (e.g - s.g) * k;
      c.b = s.b + (e.b - s.b) * k;
      c.a = s.a + (e.a - s.a) * k;
    }
    if (!this.inPlace) this.holder[this.key] = target;
  }
}

/** Waits. */
export class IntervalTweener extends Tweener {
  /** @internal */
  constructor(
    tween: Tween,
    private readonly time: number,
  ) {
    super(tween);
    if (!(time >= 0)) throw new LoomError(`tweenInterval() needs 0 or more seconds, got ${time}.`);
  }
  _step(delta: number): number {
    if (this._done) return delta;
    this._elapsed += delta;
    if (this._elapsed < this.time - EPSILON) return -1;
    this.finish();
    return Math.max(0, this._elapsed - this.time);
  }
}

/** Calls a function once. */
export class CallbackTweener extends Tweener {
  /** @internal */
  constructor(
    tween: Tween,
    private readonly callback: () => void,
  ) {
    super(tween);
    if (typeof callback !== "function")
      throw new LoomError(`tweenCallback() needs a function, got ${formatValue(callback)}.`);
  }
  _step(delta: number): number {
    if (this._done) return delta;
    this._elapsed += delta;
    if (this._elapsed < this._delay - EPSILON) return -1;
    this._tween._call(this.callback);
    this.finish();
    return Math.max(0, this._elapsed - this._delay);
  }
}

/** Calls a function every frame with a value going from `from` to `to`. */
export class MethodTweener extends Tweener {
  private trans: TransitionType | null = null;
  private easeType: EaseType | null = null;
  private readonly value: { v: TweenValue };

  /** @internal */
  constructor(
    tween: Tween,
    private readonly method: (value: never) => void,
    private readonly fromValue: TweenValue,
    private readonly toValue: TweenValue,
    private readonly duration: number,
  ) {
    super(tween);
    if (typeof method !== "function")
      throw new LoomError(`tweenMethod() needs a function, got ${formatValue(method)}.`);
    const kind = kindOf(fromValue);
    if (!kind || kindOf(toValue) !== kind) {
      throw new LoomError(
        `tweenMethod() needs from and to of the same kind (number, Vector2 or Color), got ${formatValue(fromValue)} and ${formatValue(toValue)}.`,
      );
    }
    if (!(duration >= 0))
      throw new LoomError(`tweenMethod() duration must be 0 or more seconds, got ${duration}.`);
    this.value = { v: kind === "number" ? 0 : (fromValue as Vector2 | Color).clone() };
  }
  setTrans(trans: TransitionType): this {
    this.trans = checkTrans(trans);
    return this;
  }
  setEase(easeType: EaseType): this {
    this.easeType = checkEase(easeType);
    return this;
  }
  _step(delta: number): number {
    if (this._done) return delta;
    this._elapsed += delta;
    const t = this._elapsed - this._delay;
    if (t < -EPSILON) return -1;
    const done = t >= this.duration - EPSILON;
    const k = done
      ? 1
      : ease(this.trans ?? this._tween._trans, this.easeType ?? this._tween._ease, t / this.duration);
    const a = this.fromValue;
    const b = this.toValue;
    if (typeof a === "number") this.value.v = a + ((b as number) - a) * k;
    else if (a instanceof Vector2)
      (this.value.v as Vector2).set(a.x + ((b as Vector2).x - a.x) * k, a.y + ((b as Vector2).y - a.y) * k);
    else {
      const c = this.value.v as Color;
      const e = b as Color;
      c.r = a.r + (e.r - a.r) * k;
      c.g = a.g + (e.g - a.g) * k;
      c.b = a.b + (e.b - a.b) * k;
      c.a = a.a + (e.a - a.a) * k;
    }
    const v = this.value.v;
    this._tween._call(() => (this.method as (value: TweenValue) => void)(v));
    if (!done) return -1;
    this.finish();
    return Math.max(0, t - this.duration);
  }
}

/**
 * Animates values over time (Godot's Tween). Create one with `node.createTween()`: it's bound to
 * that node (it stops when the node is freed and pauses with it) and starts on the next frame.
 * Tweeners run one after another; `parallel()` runs the next one alongside the previous.
 *
 * ```ts
 * this.createTween().tweenProperty(this, "position", new Vector2(300, 100), 0.4).setTrans("sine").setEase("out");
 * const t = this.createTween().setLoops();             // 0 = forever
 * t.tweenProperty(this, "modulate:a", 0, 0.5);
 * t.tweenProperty(this, "modulate:a", 1, 0.5);
 * ```
 */
export class Tween {
  /** Emitted when every step (and every loop) has run. The tween is then finished and can't be reused. */
  finished = signal();
  /** Emitted after each step, with its index. */
  stepFinished = signal<[index: number]>();
  /** Emitted after each loop, with the number of loops done. */
  loopFinished = signal<[loopCount: number]>();

  /** @internal */ _trans: TransitionType = "linear";
  /** @internal */ _ease: EaseType = "inOut";
  /** @internal */ _tree: SceneTree;
  /** @internal */ _bound: Node | null;
  /** @internal "idle" runs in process, "physics" in physicsProcess. */
  _processMode: "idle" | "physics" = "idle";
  private steps: Tweener[][] = [];
  private current = 0;
  private stepStarted = false;
  private parallelNext = false;
  private allParallel = false;
  private loops = 1;
  private loopsDone = 0;
  private speed = 1;
  private running = true;
  private valid = true;
  private started = false;
  private elapsed = 0;

  /** @internal Use node.createTween() or tree.createTween(). */
  constructor(tree: SceneTree, bound: Node | null) {
    this._tree = tree;
    this._bound = bound;
  }

  private add<T extends Tweener>(t: T): T {
    this.assertEditable();
    const joinLast = this.steps.length > 0 && (this.parallelNext || this.allParallel);
    if (joinLast) this.steps[this.steps.length - 1]!.push(t);
    else this.steps.push([t]);
    this.parallelNext = false;
    return t;
  }

  private assertEditable(): void {
    if (!this.valid)
      throw new LoomError("This tween already finished or was killed. Create a new one with createTween().");
    if (this.started)
      throw new LoomError(
        "Can't add tweeners to a tween that has started running. Add them right after createTween(), in the same frame.",
      );
  }

  /**
   * Animates `object[property]` to `final` over `duration` seconds. `property` may be a sub-property
   * like "position:x" or "modulate:a". Works on numbers, Vector2 and Color.
   */
  tweenProperty(object: object, property: string, final: TweenValue, duration: number): PropertyTweener {
    this.assertEditable();
    return this.add(new PropertyTweener(this, object, property, final, duration));
  }
  /** Waits `time` seconds before the next step. */
  tweenInterval(time: number): IntervalTweener {
    this.assertEditable();
    return this.add(new IntervalTweener(this, time));
  }
  /** Calls `callback` once, when its step is reached. */
  tweenCallback(callback: () => void): CallbackTweener {
    this.assertEditable();
    return this.add(new CallbackTweener(this, callback));
  }
  /** Calls `method(value)` every frame with a value eased from `from` to `to` over `duration` seconds. */
  tweenMethod<T extends TweenValue>(
    method: (value: T) => void,
    from: T,
    to: T,
    duration: number,
  ): MethodTweener {
    this.assertEditable();
    return this.add(new MethodTweener(this, method as (value: never) => void, from, to, duration));
  }

  /** The next tweener runs at the same time as the previous one. */
  parallel(): this {
    this.parallelNext = true;
    return this;
  }
  /** After setParallel(true): the next tweener starts a new step instead. */
  chain(): this {
    this.parallelNext = false;
    this.assertEditable();
    this.steps.push([]);
    return this;
  }
  /** Run all tweeners added after this at the same time (default false). */
  setParallel(parallel = true): this {
    this.allParallel = parallel;
    return this;
  }
  /** Repeats the whole tween `loops` times; 0 repeats forever. */
  setLoops(loops = 0): this {
    if (!Number.isInteger(loops) || loops < 0)
      throw new LoomError(`setLoops() takes a whole number >= 0 (0 = forever), got ${loops}.`);
    this.loops = loops;
    return this;
  }
  /** Default transition for tweeners that don't set one ("linear" by default). */
  setTrans(trans: TransitionType): this {
    this._trans = checkTrans(trans);
    return this;
  }
  /** Default ease for tweeners that don't set one ("inOut" by default). */
  setEase(easeType: EaseType): this {
    this._ease = checkEase(easeType);
    return this;
  }
  /** Plays faster (> 1) or slower (< 1). */
  setSpeedScale(speed: number): this {
    this.speed = speed;
    return this;
  }
  /** "idle" (default) advances in process, "physics" in physicsProcess (use it for moving bodies). */
  setProcessMode(mode: "idle" | "physics"): this {
    if (mode !== "idle" && mode !== "physics")
      throw new LoomError(`setProcessMode() takes "idle" or "physics", got ${formatValue(mode)}.`);
    this._processMode = mode;
    return this;
  }
  /** Binds the tween to `node`: it stops when the node is freed and pauses when the node can't process. */
  bindNode(node: Node): this {
    this._bound = node;
    return this;
  }

  pause(): void {
    this.running = false;
  }
  play(): void {
    if (this.valid) this.running = true;
  }
  /** Stops and rewinds to the start; play() runs it again from the beginning. */
  stop(): void {
    this.running = false;
    this.current = 0;
    this.stepStarted = false;
    this.loopsDone = 0;
    this.elapsed = 0;
  }
  /** Aborts the tween for good. */
  kill(): void {
    this.valid = false;
    this.running = false;
  }
  isRunning(): boolean {
    return this.valid && this.running;
  }
  /** False once the tween finished or was killed. */
  isValid(): boolean {
    return this.valid;
  }
  /** Seconds this tween has run (scaled by its speed). */
  getTotalElapsedTime(): number {
    return this.elapsed;
  }

  /** @internal Runs user code with the tree's error isolation. */
  _call(fn: () => void): void {
    this._tree._runTweenCallback(this._bound, fn);
  }

  /**
   * Advances the tween by `delta` seconds. Returns false once it's finished or invalid.
   * The tree calls this; call it yourself only for a tween you paused and drive by hand.
   */
  customStep(delta: number): boolean {
    if (!this.valid) return false;
    if (!this.started) {
      this.started = true;
      this.steps = this.steps.filter((s) => s.length > 0);
      if (this.steps.length === 0) {
        this.valid = false;
        throw new LoomError(
          "This tween has nothing to animate: add tweeners (tweenProperty, tweenInterval, ...) right after createTween().",
        );
      }
    }
    let remaining = delta * this.speed;
    this.elapsed += remaining;
    let loopStart = remaining;
    for (;;) {
      const step = this.steps[this.current]!;
      if (!this.stepStarted) {
        for (const t of step) t._start();
        this.stepStarted = true;
      }
      let left = Infinity;
      let allDone = true;
      for (const t of step) {
        const r = t._step(remaining);
        if (r < 0) allDone = false;
        else if (r < left) left = r;
      }
      if (!this.valid) return false; // killed by a callback
      if (!allDone) return true;
      remaining = left === Infinity ? 0 : left;
      this.stepFinished.emit(this.current);
      this.current++;
      this.stepStarted = false;
      if (this.current < this.steps.length) continue;
      this.loopsDone++;
      this.loopFinished.emit(this.loopsDone);
      if (this.loops !== 0 && this.loopsDone >= this.loops) {
        this.valid = false;
        this.running = false;
        this.finished.emit();
        return false;
      }
      this.current = 0;
      // A forever-looping tween whose loop takes no time would spin; stop it instead of freezing the game.
      if (this.loops === 0 && remaining >= loopStart) {
        this.kill();
        throw new LoomError(
          "A looping tween finished a whole loop in no time (every tweener has duration 0), so it was stopped. Give it a duration or set a loop count.",
        );
      }
      loopStart = remaining;
    }
  }
}

function findDescriptor(obj: object, key: string): PropertyDescriptor | undefined {
  for (let p: object | null = obj; p; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, key);
    if (d) return d;
  }
  return undefined;
}

function resolveProperty(
  object: object,
  property: string,
): { holder: Record<string, unknown>; key: string; current: unknown; label: string } {
  if (!object || typeof object !== "object")
    throw new LoomError(`tweenProperty() needs an object (usually a node), got ${formatValue(object)}.`);
  const name =
    (object as { getPath?: () => string }).getPath?.() ??
    (object as { constructor: { name: string } }).constructor.name;
  const parts = property.split(":");
  let holder = object as Record<string, unknown>;
  for (let i = 0; i < parts.length; i++) {
    const key = parts[i]!;
    const label = `${name}.${parts.slice(0, i + 1).join(":")}`;
    if (!(key in holder)) {
      const keys: string[] = [];
      for (let p: object | null = holder; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
        for (const k of Object.getOwnPropertyNames(p))
          if (!k.startsWith("_") && typeof holder[k] !== "function") keys.push(k);
      }
      throw new LoomError(
        `Can't tween ${label}: there's no property "${key}".${didYouMean(key, keys)}${i > 0 ? "" : ' Sub-properties use a colon, e.g. "position:x" or "modulate:a".'}`,
      );
    }
    if (i === parts.length - 1) return { holder, key, current: holder[key], label };
    const next = holder[key];
    if (!next || typeof next !== "object")
      throw new LoomError(
        `Can't tween ${label}:${parts[i + 1]}: ${label} is ${formatValue(next)}, which has no sub-properties.`,
      );
    holder = next as Record<string, unknown>;
  }
  throw new LoomError(`tweenProperty() needs a property name, e.g. "position".`);
}
