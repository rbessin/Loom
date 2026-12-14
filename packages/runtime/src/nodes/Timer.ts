import { prop } from "../core/props";
import { signal } from "../core/Signal";
import { Node } from "../core/Node";

/** Counts down and emits `timeout`. */
export class Timer extends Node {
  static override readonly typeName: string = "Timer";

  /** Seconds between start() and timeout. */
  @prop({ min: 0.001 }) waitTime = 1;
  /** Stop after the first timeout instead of repeating. */
  @prop oneShot = false;
  /** Start automatically when the timer enters the tree. */
  @prop autostart = false;
  /** Count down in process ("idle") or physicsProcess ("physics"). */
  @prop({ enum: ["idle", "physics"] }) processCallback: "idle" | "physics" = "idle";

  timeout = signal();

  private _timeLeft = 0;
  private _running = false;
  paused = false;

  get timeLeft(): number {
    return this._timeLeft;
  }

  start(time?: number): void {
    if (time !== undefined && time > 0) this.waitTime = time;
    this._timeLeft = this.waitTime;
    this._running = true;
  }
  stop(): void {
    this._running = false;
    this._timeLeft = 0;
  }
  isStopped(): boolean {
    return !this._running;
  }

  override _internalEnterTree(): void {
    if (this.autostart && !this._running) this.start();
  }

  override _internalProcess(delta: number): void {
    if (this.processCallback === "idle") this.tick(delta);
  }
  override _internalPhysicsProcess(delta: number): void {
    if (this.processCallback === "physics") this.tick(delta);
  }

  private tick(delta: number): void {
    if (!this._running || this.paused) return;
    this._timeLeft -= delta;
    if (this._timeLeft <= 1e-9) {
      if (this.oneShot) {
        this._running = false;
        this._timeLeft = 0;
      } else {
        this._timeLeft += this.waitTime;
        if (this._timeLeft <= 0) this._timeLeft = this.waitTime;
      }
      this.timeout.emit();
    }
  }
}
