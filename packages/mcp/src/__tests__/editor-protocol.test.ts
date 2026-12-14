import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Loom from "@loom/runtime";
import { NullRenderer, RapierPhysicsServer2D } from "@loom/runtime";
import { createRpcHandler, EditorSession, type RpcRequest } from "@loom/commands";
import { afterAll, beforeAll, expect, test } from "vitest";
import WebSocket from "ws";
import { Bridge } from "../bridge";

let dir: string;
let bridge: Bridge;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "loom-editor-proto-"));
  for (const app of ["editor", "player"]) {
    mkdirSync(path.join(dir, app), { recursive: true });
    writeFileSync(path.join(dir, app, "index.html"), `<title>${app}</title>`);
  }
  mkdirSync(path.join(dir, "project"));
  bridge = new Bridge({
    projectDir: path.join(dir, "project"),
    port: 7600 + Math.floor(Math.random() * 300),
    editorDir: path.join(dir, "editor"),
    playerDir: path.join(dir, "player"),
    watch: false,
  });
  await bridge.whenReady();
  await bridge.newScene("res://scenes/Main.scene.json", "Node2D", "Level", true, true);
});

afterAll(async () => {
  await bridge.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A tab like the editor: answers engine calls with its own session and makes requests of the bridge. */
async function connectTab() {
  const session = new EditorSession({ modules: { "@loom/runtime": Loom }, createPhysics: (g) => RapierPhysicsServer2D.create(g), renderer: new NullRenderer() });
  const rpc = createRpcHandler(session, { kind: "test tab" });
  const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}/ws`);
  const pending = new Map<number, (m: { ok: boolean; result?: unknown; error?: string }) => void>();
  const notices: string[] = [];
  ws.on("message", async (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.type === "response") pending.get(msg.id)?.(msg);
    else if (msg.type) notices.push(msg.type);
    else ws.send(JSON.stringify(await rpc(msg as RpcRequest)));
  });
  await new Promise((r) => ws.once("open", r));
  let id = 1;
  const request = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<{ ok: boolean; result?: unknown; error?: string }>((resolve) => {
      const i = id++;
      pending.set(i, resolve);
      ws.send(JSON.stringify({ type: "request", id: i, method, params }));
    });
  return { session, ws, request, notices };
}

test("serves the editor at / and the player at /play/", async () => {
  const base = `http://127.0.0.1:${bridge.port}`;
  expect(await (await fetch(`${base}/`)).text()).toContain("editor");
  expect(await (await fetch(`${base}/play/`)).text()).toContain("player");
  const r = await fetch(`${base}/play`, { redirect: "manual" });
  expect(r.status).toBe(302);
});

test("editor tab: file requests, saving, UI edits and handoff to headless on close", async () => {
  const tab = await connectTab();
  // Requests work even before the tab has become the active engine.
  const files = await tab.request("list_files");
  expect(files.ok).toBe(true);
  expect((files.result as { path: string }[]).map((f) => f.path)).toContain("res://scenes/Main.scene.json");
  for (let i = 0; i < 50 && !tab.session.hasScene; i++) await new Promise((r) => setTimeout(r, 50));
  expect(tab.session.sceneRoot.name).toBe("Level");

  // A UI edit (not through the bridge), then save through the bridge.
  tab.session.addNode(".", "Node2D", "FromUi", { position: [1, 2] });
  const saved = await tab.request("save_scene");
  expect(saved.ok).toBe(true);
  expect(readFileSync(path.join(dir, "project/scenes/Main.scene.json"), "utf8")).toContain("FromUi");
  for (let i = 0; i < 20 && !tab.notices.includes("files_changed"); i++) await new Promise((r) => setTimeout(r, 50));
  expect(tab.notices).toContain("files_changed");

  // Asset import: binary files written into the project.
  const imported = await tab.request("write_binary", { path: "res://assets/a.bin", base64: Buffer.from([0, 255, 7]).toString("base64") });
  expect(imported.ok).toBe(true);
  expect([...readFileSync(path.join(dir, "project/assets/a.bin"))]).toEqual([0, 255, 7]);
  expect((await tab.request("write_binary", { path: "../escape.bin", base64: "AA==" })).ok).toBe(false);

  // Bad requests come back as errors.
  const bad = await tab.request("open_scene", { path: "res://nope.scene.json" });
  expect(bad.ok).toBe(false);
  expect(bad.error).toMatch(/doesn't exist/);

  // An unsaved UI edit, reported with a snapshot, survives the tab closing.
  tab.session.addNode(".", "Node2D", "Unsaved");
  tab.ws.send(JSON.stringify({ type: "edited", snapshot: { path: tab.session.scenePath, file: tab.session.serialize(), dirty: true } }));
  await new Promise((r) => setTimeout(r, 50));
  tab.ws.close();
  for (let i = 0; i < 50 && !(await bridge.status()).includes("Active engine: headless"); i++) await new Promise((r) => setTimeout(r, 50));
  const tree = (await bridge.call("get_tree")).text;
  expect(tree).toContain("FromUi");
  expect(tree).toContain("Unsaved");
  expect((await bridge.call("status")).text).toContain("unsaved changes");
});

test("scripts and scene files written while a tab is active survive the handoff to headless", async () => {
  await bridge.newScene("res://scenes/Handoff.scene.json", "Node2D", "Main", true, false);
  const tab = await connectTab();
  for (let i = 0; i < 50 && !(await bridge.status()).includes("Active engine: browser"); i++) await new Promise((r) => setTimeout(r, 50));
  await bridge.writeScript(
    "res://scripts/Counter.ts",
    `import { Node2D } from "@loom/runtime";\nexport class Counter extends Node2D { ticks = 0; physicsProcess() { this.ticks++; } }\n`,
  );
  await bridge.writeFile("res://scenes/Bit.scene.json", JSON.stringify({ format: "loom.scene", version: 1, nodes: [{ id: "b1", name: "Bit", type: "Node2D" }] }));
  await bridge.call("attach_script", { path: ".", script: "res://scripts/Counter.ts" }, true);
  await bridge.call("instance_scene", { parent: ".", scene: "res://scenes/Bit.scene.json" }, true);
  await bridge.call("play", {}, true);
  await bridge.call("step", { frames: 3 }, true);
  tab.ws.close();
  for (let i = 0; i < 50 && !(await bridge.status()).includes("Active engine: headless"); i++) await new Promise((r) => setTimeout(r, 50));
  const status = (await bridge.call("status")).text;
  expect(status).toContain("res://scripts/Counter.ts");
  const stepped = (await bridge.call("step", { frames: 2, watch: ["/Main.ticks"] })).text;
  // The replayed game ran 3 frames, then 2 more: the script runs in the headless engine.
  expect(stepped).toMatch(/\/Main\.ticks\W+5/);
  expect((await bridge.call("get_tree")).text).toContain("Bit (instance res://scenes/Bit.scene.json)");
});
