import { prop } from "../core/props";
import { signal } from "../core/Signal";
import type { InputEvent } from "../input/InputEvent";
import { Color } from "../math/Color";
import { Vector2 } from "../math/Vector2";
import { Node2D } from "./Node2D";

/**
 * A clickable rectangle with a text label. Emits `pressed` when the left mouse button goes down and
 * comes back up over it (Godot's default "release" action mode), plus `buttonDown` / `buttonUp`.
 * Put it under a CanvasLayer for menus and HUDs; in the world it follows the camera.
 * Unlike Godot's Button (a Control), this is a Node2D and is centered on its position by default.
 */
export class Button extends Node2D {
  static override readonly typeName: string = "Button";

  @prop text = "";
  /** Width and height in pixels. */
  @prop size = new Vector2(120, 40);
  @prop({ type: "int", min: 1 }) fontSize = 18;
  /** Background color. */
  @prop color = Color.fromHex("#3b4252");
  /** Background while the pointer is over it. */
  @prop hoverColor = Color.fromHex("#4c566a");
  /** Background while held down. */
  @prop pressedColor = Color.fromHex("#2e3440");
  @prop textColor = new Color(1, 1, 1, 1);
  /** Rounds the corners (pixels). */
  @prop({ min: 0 }) cornerRadius = 6;
  /** Centered on the position (otherwise the top-left corner is at the position). */
  @prop centered = true;
  /** A disabled button draws faded and ignores the pointer. */
  @prop disabled = false;

  /** Clicked: pressed and released over the button. */
  pressed = signal();
  buttonDown = signal();
  buttonUp = signal();
  mouseEntered = signal();
  mouseExited = signal();

  private _hovered = false;
  private _down = false;

  /** Whether the pointer is over the button. */
  isHovered(): boolean {
    return this._hovered;
  }
  /** Whether the button is held down. */
  isPressed(): boolean {
    return this._down;
  }

  /** The background color for the current state (what the renderer draws). */
  getDrawColor(): Color {
    if (this.disabled) return new Color(this.color.r, this.color.g, this.color.b, this.color.a * 0.5);
    if (this._down) return this.pressedColor;
    if (this._hovered) return this.hoverColor;
    return this.color;
  }

  /** Whether a viewport (screen) pixel position is over the button. */
  hasScreenPoint(screen: Vector2): boolean {
    const p = this.toLocal(this.screenToCanvas(screen));
    const x0 = this.centered ? -this.size.x / 2 : 0;
    const y0 = this.centered ? -this.size.y / 2 : 0;
    return p.x >= x0 && p.x <= x0 + this.size.x && p.y >= y0 && p.y <= y0 + this.size.y;
  }

  /** @internal Pointer handling; runs after input() hooks and before unhandledInput(). */
  override _internalGuiInput(event: InputEvent): void {
    if (!event.position) return;
    if (!this.isVisibleInTree()) {
      // Hidden while hovered or held: drop that state so it doesn't come back pressed when shown.
      this._hovered = false;
      this._down = false;
      return;
    }
    const inside = !this.disabled && this.hasScreenPoint(new Vector2(event.position.x, event.position.y));
    if (inside !== this._hovered) {
      this._hovered = inside;
      (inside ? this.mouseEntered : this.mouseExited).emit();
    }
    if (event.kind !== "mouseButton" || event.button !== 0) return;
    if (event.pressed && inside) {
      this._down = true;
      this.getTree().setInputAsHandled(event);
      this.buttonDown.emit();
    } else if (!event.pressed && this._down) {
      this._down = false;
      this.getTree().setInputAsHandled(event);
      this.buttonUp.emit();
      if (inside) this.pressed.emit();
    }
  }

  override _internalExitTree(): void {
    this._hovered = false;
    this._down = false;
  }
}
