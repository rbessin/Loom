import { LoomError } from "../core/errors";
import { Vector2 } from "../math/Vector2";
import { InputEvent } from "./InputEvent";
import { InputMap } from "./InputMap";

interface ActionState {
  pressed: boolean;
  /** Physics frame / process frame at which the last press/release happened. */
  pressedPhysics: number;
  pressedProcess: number;
  releasedPhysics: number;
  releasedProcess: number;
  /** Number of sources (keys/buttons) currently holding the action down. */
  holders: number;
}

type RawEvent =
  | { kind: "key"; code: string; pressed: boolean; echo: boolean }
  | { kind: "mouseButton"; button: number; pressed: boolean; x: number; y: number }
  | { kind: "mouseMotion"; x: number; y: number }
  | { kind: "action"; action: string; pressed: boolean };

/**
 * Per-tree input state. Platform code pushes raw events (`pushKey`, `pushAction`, ...); the tree
 * applies them at the start of the next frame so results are deterministic under `step(n)`.
 */
export class InputState {
  map: InputMap;
  private actions = new Map<string, ActionState>();
  private keys = new Set<string>();
  private mouseButtons = new Set<number>();
  /** Raw events by the frame they apply on: [0] is the next frame, [1] the one after, ... */
  private queue: RawEvent[][] = [[]];
  /** Pointer position in viewport (screen) pixels. */
  mousePosition = new Vector2();
  /** @internal set by the tree */
  _physicsFrame = 0;
  /** @internal set by the tree */
  _processFrame = 0;
  /** @internal true while running physics steps */
  _inPhysics = false;

  constructor(map = new InputMap()) {
    this.map = map;
  }

  private push(e: RawEvent, framesFromNow = 0): void {
    while (this.queue.length <= framesFromNow) this.queue.push([]);
    this.queue[framesFromNow]!.push(e);
  }

  pushKey(code: string, pressed: boolean, echo = false): void {
    this.push({ kind: "key", code, pressed, echo });
  }
  /** Mouse button (0 = left, 1 = middle, 2 = right) at viewport pixels; `framesFromNow` delays it. */
  pushMouseButton(button: number, pressed: boolean, x: number, y: number, framesFromNow = 0): void {
    this.push({ kind: "mouseButton", button, pressed, x, y }, framesFromNow);
  }
  /** Pointer movement to viewport pixels; `framesFromNow` delays it. */
  pushMouseMotion(x: number, y: number, framesFromNow = 0): void {
    this.push({ kind: "mouseMotion", x, y }, framesFromNow);
  }
  /** Press or release an action directly (used by agents via MCP `send_input`). */
  pushAction(action: string, pressed: boolean): void {
    this.map.assertAction(action);
    this.push({ kind: "action", action, pressed });
  }

  /** Frames until every queued (and delayed) event has been applied. */
  get pendingFrames(): number {
    let n = this.queue.length;
    while (n > 0 && this.queue[n - 1]!.length === 0) n--;
    return n;
  }

  /** @internal Applies the next frame's raw events; returns InputEvents for dispatch. */
  _flush(): InputEvent[] {
    const out: InputEvent[] = [];
    const q = this.queue.shift() ?? [];
    if (this.queue.length === 0) this.queue.push([]);
    for (const e of q) {
      switch (e.kind) {
        case "key": {
          if (e.pressed && this.keys.has(e.code) && !e.echo) continue;
          if (e.pressed) this.keys.add(e.code);
          else if (!this.keys.delete(e.code)) continue;
          const acts = this.map.actionsForKey(e.code);
          if (!e.echo) for (const a of acts) this.setAction(a, e.pressed);
          out.push(new InputEvent("key", e.pressed, acts, e.code, null, null, e.echo));
          break;
        }
        case "mouseButton": {
          if (e.pressed ? this.mouseButtons.has(e.button) : !this.mouseButtons.has(e.button)) continue;
          if (e.pressed) this.mouseButtons.add(e.button);
          else this.mouseButtons.delete(e.button);
          this.mousePosition.set(e.x, e.y);
          const acts = this.map.actionsForMouseButton(e.button);
          for (const a of acts) this.setAction(a, e.pressed);
          out.push(new InputEvent("mouseButton", e.pressed, acts, null, e.button, { x: e.x, y: e.y }));
          break;
        }
        case "mouseMotion": {
          const relative = { x: e.x - this.mousePosition.x, y: e.y - this.mousePosition.y };
          this.mousePosition.set(e.x, e.y);
          out.push(new InputEvent("mouseMotion", false, [], null, null, { x: e.x, y: e.y }, false, relative));
          break;
        }
        case "action":
          this.setAction(e.action, e.pressed);
          out.push(new InputEvent("action", e.pressed, [e.action]));
          break;
      }
    }
    return out;
  }

  private state(action: string): ActionState {
    let s = this.actions.get(action);
    if (!s) {
      s = { pressed: false, pressedPhysics: -1, pressedProcess: -1, releasedPhysics: -1, releasedProcess: -1, holders: 0 };
      this.actions.set(action, s);
    }
    return s;
  }

  private setAction(action: string, pressed: boolean): void {
    const s = this.state(action);
    if (pressed) {
      s.holders++;
      if (s.pressed) return;
      s.pressed = true;
      s.pressedPhysics = this._physicsFrame;
      s.pressedProcess = this._processFrame;
    } else {
      s.holders = Math.max(0, s.holders - 1);
      if (!s.pressed || s.holders > 0) return;
      s.pressed = false;
      s.releasedPhysics = this._physicsFrame;
      s.releasedProcess = this._processFrame;
    }
  }

  /** Releases everything (e.g. when the window loses focus). */
  releaseAll(): void {
    for (const code of this.keys) this.pushKey(code, false);
    for (const b of this.mouseButtons) this.pushMouseButton(b, false, this.mousePosition.x, this.mousePosition.y);
    for (const [a, s] of this.actions) if (s.pressed) {
      s.holders = 1;
      this.push({ kind: "action", action: a, pressed: false });
    }
  }

  isActionPressed(action: string): boolean {
    this.check(action);
    return this.actions.get(action)?.pressed ?? false;
  }
  isActionJustPressed(action: string): boolean {
    this.check(action);
    const s = this.actions.get(action);
    if (!s || !s.pressed) return false;
    return this._inPhysics ? s.pressedPhysics === this._physicsFrame : s.pressedProcess === this._processFrame;
  }
  isActionJustReleased(action: string): boolean {
    this.check(action);
    const s = this.actions.get(action);
    if (!s || s.pressed) return false;
    return this._inPhysics ? s.releasedPhysics === this._physicsFrame : s.releasedProcess === this._processFrame;
  }
  getActionStrength(action: string): number {
    return this.isActionPressed(action) ? 1 : 0;
  }
  /** -1, 0 or 1 from two actions: `getAxis("move_left", "move_right")`. */
  getAxis(negative: string, positive: string): number {
    return this.getActionStrength(positive) - this.getActionStrength(negative);
  }
  /** Normalized direction from four actions. */
  getVector(negX: string, posX: string, negY: string, posY: string): Vector2 {
    const v = new Vector2(this.getAxis(negX, posX), this.getAxis(negY, posY));
    return v.lengthSquared() > 1 ? v.normalized() : v;
  }
  isKeyPressed(code: string): boolean {
    return this.keys.has(code);
  }
  /** Whether a mouse button is held: 0 = left, 1 = middle, 2 = right. */
  isMouseButtonPressed(button: number): boolean {
    return this.mouseButtons.has(button);
  }
  getPressedActions(): string[] {
    return [...this.actions].filter(([, s]) => s.pressed).map(([a]) => a);
  }

  private check(action: string): void {
    if (!this.map.hasAction(action)) this.map.assertAction(action);
  }
}

let active: InputState | null = null;

/** @internal The tree that's currently running sets itself as the input source. */
export function _setActiveInput(state: InputState | null): void {
  active = state;
}

function current(): InputState {
  if (!active) {
    throw new LoomError("Input is only available while a scene is running (inside process/physicsProcess/input hooks).");
  }
  return active;
}

/** Global input singleton, like Godot's `Input`. Reads the state of the running scene tree. */
export const Input = {
  isActionPressed: (action: string) => current().isActionPressed(action),
  isActionJustPressed: (action: string) => current().isActionJustPressed(action),
  isActionJustReleased: (action: string) => current().isActionJustReleased(action),
  getActionStrength: (action: string) => current().getActionStrength(action),
  getAxis: (negative: string, positive: string) => current().getAxis(negative, positive),
  getVector: (negX: string, posX: string, negY: string, posY: string) => current().getVector(negX, posX, negY, posY),
  isKeyPressed: (code: string) => current().isKeyPressed(code),
  /** Whether a mouse button is held: 0 = left, 1 = middle, 2 = right. */
  isMouseButtonPressed: (button: number) => current().isMouseButtonPressed(button),
  /** Pointer position in viewport (screen) pixels. For world coordinates use `node.getGlobalMousePosition()`. */
  getMousePosition: () => current().mousePosition.clone(),
};
