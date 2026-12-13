import { didYouMean, listOrNone, LoomError } from "../core/errors";

export type InputBinding =
  | { type: "key"; code: string }
  | { type: "mouseButton"; button: number }
  | { type: "gamepadButton"; button: number };

/** Named actions ("jump", "move_left") bound to keys and buttons. Stored in loom.project.json. */
export class InputMap {
  private actions = new Map<string, InputBinding[]>();

  static fromJSON(json: Record<string, (string | InputBinding)[]> | undefined): InputMap {
    const map = new InputMap();
    for (const [action, bindings] of Object.entries(json ?? {})) {
      map.addAction(action, bindings.map(parseBinding));
    }
    return map;
  }

  toJSON(): Record<string, (string | InputBinding)[]> {
    const out: Record<string, (string | InputBinding)[]> = {};
    for (const [a, bs] of this.actions) out[a] = bs.map((b) => (b.type === "key" ? b.code : b));
    return out;
  }

  addAction(action: string, bindings: InputBinding[] = []): void {
    this.actions.set(action, [...(this.actions.get(action) ?? []), ...bindings]);
  }
  eraseAction(action: string): void {
    this.actions.delete(action);
  }
  hasAction(action: string): boolean {
    return this.actions.has(action);
  }
  getActions(): string[] {
    return [...this.actions.keys()];
  }
  getBindings(action: string): readonly InputBinding[] {
    return this.actions.get(action) ?? [];
  }

  /** Actions triggered by a key code. */
  actionsForKey(code: string): string[] {
    const out: string[] = [];
    for (const [a, bs] of this.actions) if (bs.some((b) => b.type === "key" && b.code === code)) out.push(a);
    return out;
  }
  actionsForMouseButton(button: number): string[] {
    const out: string[] = [];
    for (const [a, bs] of this.actions) if (bs.some((b) => b.type === "mouseButton" && b.button === button)) out.push(a);
    return out;
  }

  assertAction(action: string): void {
    if (this.actions.has(action)) return;
    const names = this.getActions();
    throw new LoomError(
      `Unknown input action "${action}".${didYouMean(action, names)} Actions: ${listOrNone(names)}. ` +
        `Define actions in loom.project.json under "input", e.g. "jump": ["Space", "KeyW"].`,
    );
  }
}

/** Default actions every project gets (mirrors Godot's ui_* defaults plus common game actions). */
export const DEFAULT_INPUT_MAP: Record<string, string[]> = {
  ui_accept: ["Enter", "Space"],
  ui_cancel: ["Escape"],
  ui_left: ["ArrowLeft"],
  ui_right: ["ArrowRight"],
  ui_up: ["ArrowUp"],
  ui_down: ["ArrowDown"],
};

function parseBinding(b: string | InputBinding): InputBinding {
  if (typeof b !== "string") return b;
  const m = /^Mouse(\d)$/.exec(b);
  if (m) return { type: "mouseButton", button: Number(m[1]) };
  return { type: "key", code: b };
}
