import type { EditorSession } from "@loom/commands";

const GAME_KEYS = new Set(["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/** Forwards keyboard and pointer input to the running game (not while an agent steps it manually). */
export function attachInput(canvas: HTMLCanvasElement, session: EditorSession): void {
  const forwardKey = (e: KeyboardEvent, pressed: boolean): void => {
    const tree = session.gameTree;
    if (!tree || session.isManual) return;
    if (GAME_KEYS.has(e.code)) e.preventDefault();
    tree.input.pushKey(e.code, pressed, e.repeat);
  };
  window.addEventListener("keydown", (e) => forwardKey(e, true));
  window.addEventListener("keyup", (e) => forwardKey(e, false));
  window.addEventListener("blur", () => session.gameTree?.input.releaseAll());
  const pointer = (e: PointerEvent): { x: number; y: number } => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
  };
  canvas.addEventListener("pointermove", (e) => {
    const p = pointer(e);
    session.gameTree?.input.pushMouseMotion(p.x, p.y);
  });
  canvas.addEventListener("pointerdown", (e) => {
    const p = pointer(e);
    session.gameTree?.input.pushMouseButton(e.button, true, p.x, p.y);
  });
  canvas.addEventListener("pointerup", (e) => {
    const p = pointer(e);
    session.gameTree?.input.pushMouseButton(e.button, false, p.x, p.y);
  });
}
