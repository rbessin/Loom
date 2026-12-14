export type InputEventKind = "key" | "mouseButton" | "mouseMotion" | "action";

/** An input event delivered to `input()` / `unhandledInput()` hooks. */
export class InputEvent {
  /** @internal */ _handled = false;
  constructor(
    public readonly kind: InputEventKind,
    public readonly pressed: boolean,
    /** Actions (from the project input map) this event triggers. */
    public readonly actions: readonly string[],
    /** KeyboardEvent.code for key events ("Space", "KeyA", "ArrowLeft"). */
    public readonly code: string | null = null,
    /** Mouse button index (0 = left) for mouse button events. */
    public readonly button: number | null = null,
    /** Pointer position in viewport pixels, for mouse events. */
    public readonly position: { x: number; y: number } | null = null,
    public readonly echo = false,
    /** Movement since the previous pointer position, for mouseMotion events. */
    public readonly relative: { x: number; y: number } | null = null,
  ) {}

  isAction(action: string): boolean {
    return this.actions.includes(action);
  }
  isActionPressed(action: string): boolean {
    return this.pressed && this.actions.includes(action);
  }
  isActionReleased(action: string): boolean {
    return !this.pressed && this.actions.includes(action);
  }
}
