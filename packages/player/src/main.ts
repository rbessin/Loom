import * as Loom from "@loom/runtime";
import { initRapier, RapierPhysicsServer2D } from "@loom/runtime";
import { createRpcHandler, EditorSession, type RpcRequest } from "@loom/commands";
import { PixiRenderer } from "@loom/render-pixi";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $("status");
const dot = $("dot");
const logEl = $("log");
const playBtn = $<HTMLButtonElement>("play");
const stopBtn = $<HTMLButtonElement>("stop");
const shapes = $<HTMLInputElement>("shapes");
const canvas = $<HTMLCanvasElement>("view");

const params = new URLSearchParams(location.search);
const wsUrl = `${params.get("ws") ?? `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`}?client=player`;
const resBase = params.get("res") ?? new URL("/res/", wsUrl.replace(/^ws/, "http")).toString();

await initRapier();
const renderer = await PixiRenderer.create({
  canvas,
  width: 1152,
  height: 648,
  background: "#1d1f27",
  resolveUrl: (res) => resBase + res.slice("res://".length),
  onError: (m) => session.logger.error(m, "renderer"),
});
const session = new EditorSession({
  modules: { "@loom/runtime": Loom },
  createPhysics: (g) => RapierPhysicsServer2D.create(g),
  renderer,
});
session.logger.echo = true;
session.logger.onEntry((e) => {
  if (e.level === "error") {
    logEl.textContent = `${e.source ? e.source + ": " : ""}${e.message}`;
    setTimeout(() => (logEl.textContent = ""), 6000);
  }
});

const rpc = createRpcHandler(session, {
  kind: "browser",
  screenshot: async () => {
    // Give textures a moment to load so screenshots aren't blank.
    for (let i = 0; i < 20 && !renderer.texturesSettled; i++) await new Promise((r) => setTimeout(r, 50));
    return renderer.screenshot();
  },
});

let applied = "";
function applyProject(): void {
  const d = session.project.display;
  const key = `${d.width}x${d.height}${d.clearColor}`;
  if (key === applied) return;
  applied = key;
  renderer.resize(d.width, d.height);
  renderer.setBackground(d.clearColor);
  document.title = `${session.project.name} — Loom`;
}

// ------------------------------------------------------------ bridge connection
let socket: WebSocket | null = null;
let superseded = false;
let everConnected = false;
/** After the bridge restarts it may serve a newer player build, so reload the page instead of reconnecting with stale code. */
async function reloadWhenBridgeIsBack(): Promise<void> {
  statusEl.textContent = "Bridge disconnected. Reloading when it's back…";
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const r = await fetch("/__loom", { cache: "no-store" });
      if (r.ok) {
        location.reload();
        return;
      }
    } catch {
      // Still down.
    }
  }
}
function connect(): void {
  socket = new WebSocket(wsUrl);
  socket.onopen = () => {
    everConnected = true;
    dot.classList.add("on");
  };
  socket.onclose = () => {
    dot.classList.remove("on");
    if (superseded) return;
    if (everConnected) void reloadWhenBridgeIsBack();
    else setTimeout(connect, 1000);
  };
  socket.onmessage = async (ev) => {
    const msg = JSON.parse(ev.data as string) as RpcRequest | { type: string };
    if ("type" in msg) {
      if (msg.type === "superseded") {
        superseded = true;
        statusEl.textContent = "Another player tab took over. Reload to reconnect.";
      }
      return;
    }
    const res = await rpc(msg);
    if (msg.method === "set_project") applyProject();
    socket?.send(JSON.stringify(res));
  };
}
connect();

// ------------------------------------------------------------ input
const GAME_KEYS = new Set(["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
function forwardKey(e: KeyboardEvent, pressed: boolean): void {
  const tree = session.gameTree;
  if (!tree || session.isManual) return;
  if (GAME_KEYS.has(e.code)) e.preventDefault();
  tree.input.pushKey(e.code, pressed, e.repeat);
}
window.addEventListener("keydown", (e) => forwardKey(e, true));
window.addEventListener("keyup", (e) => forwardKey(e, false));
window.addEventListener("blur", () => session.gameTree?.input.releaseAll());
function pointer(e: PointerEvent): { x: number; y: number } {
  const r = canvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
}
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

// ------------------------------------------------------------ toolbar
playBtn.onclick = async () => {
  try {
    await session.play({ manual: false });
    canvas.focus();
  } catch (e) {
    session.logger.error((e as Error).message, "play");
  }
};
stopBtn.onclick = () => session.stopGame();
shapes.onchange = () => {
  session.editTree.debugCollisions = shapes.checked;
  if (session.gameTree) session.gameTree.debugCollisions = shapes.checked;
};

// ------------------------------------------------------------ loop
let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (session.gameTree) session.gameTree.debugCollisions = shapes.checked;
  session.tick(dt);
  playBtn.disabled = !session.hasScene;
  stopBtn.disabled = !session.isPlaying;
  statusEl.textContent = !session.hasScene
    ? "No scene open. Ask your agent to create one (new_scene)."
    : `${session.scenePath ?? "(unsaved)"}${session.isDirty ? " •" : ""} — ${
        session.isPlaying ? (session.isManual ? `game paused for agent stepping (frame ${session.gameTree!.physicsFrames})` : "playing") : "editing"
      }`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
