/**
 * Standalone player for exported games: loads game.json (settings, scenes, precompiled scripts)
 * and assets from ./res/, then runs the main scene. No bridge, no editor.
 */
import * as Loom from "@loom/runtime";
import { initRapier, RapierPhysicsServer2D } from "@loom/runtime";
import { EditorSession, isGameManifest, loadGameManifest } from "@loom/commands";
import { PixiRenderer, WebAudioBackend } from "@loom/render-pixi";
import { attachInput } from "./input";

const canvas = document.getElementById("view") as HTMLCanvasElement;
const messageEl = document.getElementById("message")!;

function fail(text: string): never {
  messageEl.className = "error";
  messageEl.textContent = text;
  throw new Error(text);
}

const res = await fetch("game.json").catch(() => null);
if (!res?.ok) {
  fail(
    location.protocol === "file:"
      ? "This game has to be served over http(s); browsers block loading it from a file:// URL.\nRun any static server in this folder, e.g. `npx serve .`, or upload it to a static host."
      : `Couldn't load game.json (${res ? `HTTP ${res.status}` : "network error"}).`,
  );
}
const manifest: unknown = await res.json();
if (!isGameManifest(manifest)) fail("game.json isn't a Loom game export.");

await initRapier();
const renderer = await PixiRenderer.create({
  canvas,
  width: 1152,
  height: 648,
  background: "#000000",
  resolveUrl: (p) => "res/" + p.slice("res://".length).split("/").map(encodeURIComponent).join("/"),
  onError: (m) => session.logger.error(m, "renderer"),
});
const session = new EditorSession({
  modules: { "@loom/runtime": Loom },
  createPhysics: (g) => RapierPhysicsServer2D.create(g),
  renderer,
  audio: new WebAudioBackend((p) => renderer.resolveUrl(p), (m) => session.logger.error(m, "audio")),
});
session.logger.echo = true;

const problems = loadGameManifest(session, manifest);
// Each exported game keeps its saves (saveData) in this browser's localStorage, under its name.
session.userStorage.attachKeyValue(localStorage, `loom:user:${session.project.name}:`);
const d = session.project.display;
renderer.resize(d.width, d.height);
renderer.setBackground(d.clearColor);
document.title = session.project.name;
canvas.classList.toggle("pixel", d.pixelArt);
const main = session.project.mainScene;
if (!main || !session.scenes.has(main)) fail(problems.join("\n"));
for (const p of problems) session.logger.error(p, "load");

/** Scales the canvas to fill the window while keeping the game's aspect ratio. */
function fit(): void {
  const scale = Math.min(window.innerWidth / d.width, window.innerHeight / d.height);
  const s = d.pixelArt && scale >= 1 ? Math.floor(scale) : scale;
  canvas.style.width = `${Math.round(d.width * s)}px`;
  canvas.style.height = `${Math.round(d.height * s)}px`;
}
window.addEventListener("resize", fit);
fit();

attachInput(canvas, session);
await session.play({ scene: main, manual: false });
messageEl.textContent = "";
canvas.focus();

let last = performance.now();
function frame(now: number): void {
  session.tick(Math.min(0.25, (now - last) / 1000));
  last = now;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Exposed for automated tests and debugging from the console.
(window as unknown as { loomGame: unknown }).loomGame = { session };
