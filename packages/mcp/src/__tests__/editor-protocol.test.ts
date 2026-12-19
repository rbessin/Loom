import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Loom from "@loom/runtime";
import { NullRenderer, RapierPhysicsServer2D } from "@loom/runtime";
import { createRpcHandler, EditorSession, SceneMirror, type RpcRequest } from "@loom/commands";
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

/** A tab like the editor: mirrors the bridge's scene, answers engine calls with its own session and makes requests of the bridge. */
async function connectTab() {
  const session = new EditorSession({
    modules: { "@loom/runtime": Loom },
    createPhysics: (g) => RapierPhysicsServer2D.create(g),
    renderer: new NullRenderer(),
  });
  const rpc = createRpcHandler(session, { kind: "test tab" });
  const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}/ws`);
  const mirror = new SceneMirror(session, (msg) => ws.send(JSON.stringify(msg)));
  const pending = new Map<number, (m: { ok: boolean; result?: unknown; error?: string }) => void>();
  const notices: string[] = [];
  ws.on("message", async (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.type === "response") pending.get(msg.id)?.(msg);
    else if (msg.type) {
      notices.push(msg.type);
      mirror.handle(msg);
    } else ws.send(JSON.stringify(await rpc(msg as RpcRequest)));
  });
  await new Promise((r) => ws.once("open", r));
  let id = 1;
  const request = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<{ ok: boolean; result?: unknown; error?: string }>((resolve) => {
      const i = id++;
      pending.set(i, resolve);
      ws.send(JSON.stringify({ type: "request", id: i, method, params }));
    });
  const synced = () => until(() => mirror.epoch >= 0 && !mirror.hasPending);
  return { session, ws, request, notices, mirror, synced };
}

async function until(check: () => boolean | Promise<boolean>, what = "condition"): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

test("serves the editor at / and the player at /play/", async () => {
  const base = `http://127.0.0.1:${bridge.port}`;
  expect(await (await fetch(`${base}/`)).text()).toContain("editor");
  expect(await (await fetch(`${base}/play/`)).text()).toContain("player");
  const r = await fetch(`${base}/play`, { redirect: "manual" });
  expect(r.status).toBe(302);
});

test("editor tab: file requests, saving, and UI edits that reach the bridge's scene", async () => {
  const tab = await connectTab();
  // Requests work right away.
  const files = await tab.request("list_files");
  expect(files.ok).toBe(true);
  expect((files.result as { path: string }[]).map((f) => f.path)).toContain("res://scenes/Main.scene.json");
  await tab.synced();
  expect(tab.session.sceneRoot.name).toBe("Level");

  // A UI edit applies in the tab and in the bridge's scene, with the same node id.
  const node = tab.session.addNode(".", "Node2D", "FromUi", { position: [1, 2] });
  await tab.synced();
  const owned = (await bridge.call("serialize_scene")).data as Loom.SceneFile;
  expect(owned.nodes.find((n) => n.name === "FromUi")?.id).toBe(node.id);
  const saved = await tab.request("save_scene");
  expect(saved.ok).toBe(true);
  expect(readFileSync(path.join(dir, "project/scenes/Main.scene.json"), "utf8")).toContain("FromUi");
  expect(tab.session.isDirty).toBe(false);
  await until(() => tab.notices.includes("files_changed"), "files_changed");

  // Asset import: binary files written into the project.
  const imported = await tab.request("write_binary", {
    path: "res://assets/a.bin",
    base64: Buffer.from([0, 255, 7]).toString("base64"),
  });
  expect(imported.ok).toBe(true);
  expect([...readFileSync(path.join(dir, "project/assets/a.bin"))]).toEqual([0, 255, 7]);
  expect((await tab.request("write_binary", { path: "../escape.bin", base64: "AA==" })).ok).toBe(false);

  // Bad requests come back as errors.
  const bad = await tab.request("open_scene", { path: "res://nope.scene.json" });
  expect(bad.ok).toBe(false);
  expect(bad.error).toMatch(/doesn't exist/);
  tab.ws.close();
  await until(
    async () => (await bridge.status()).includes("Active engine: headless"),
    "headless runs the game",
  );
});

test("tabs mirror the agent's edits, and undo history survives a tab reload", async () => {
  const a = await connectTab();
  const b = await connectTab();
  await a.synced();
  await b.synced();
  expect(await bridge.status()).toContain("mirrored live in 2 tab(s)");

  // The agent edits: both tabs see it.
  await bridge.call("add_node", { parent: ".", type: "Node2D", name: "FromAgent" });
  await until(
    () =>
      a.session.editTree.root.getNodeOrNull("Level/FromAgent") !== null &&
      b.session.editTree.root.getNodeOrNull("Level/FromAgent") !== null,
    "agent edit in both tabs",
  );

  // Tab A edits (a drag merges into one step); tab B sees it.
  a.session.stack.beginMergeGroup();
  for (let x = 0; x < 4; x++) a.session.setProp("FromAgent", "position", [x, 0]);
  a.session.stack.endMergeGroup();
  await a.synced();
  await until(
    () => (b.session.resolve("FromAgent") as Loom.Node2D).position.x === 3,
    "tab A's drag in tab B",
  );
  expect(b.session.stack.undoLabel()).toBe("Set position");

  // Tab A reloads: the new tab gets the scene with its whole undo history.
  a.ws.close();
  const a2 = await connectTab();
  await a2.synced();
  expect((a2.session.resolve("FromAgent") as Loom.Node2D).position.x).toBe(3);
  expect(a2.session.isDirty).toBe(true);
  a2.session.undo();
  await a2.synced();
  expect((await bridge.call("get_node", { path: "FromAgent" })).text).toContain(
    '"position": [\n      0,\n      0',
  );
  await until(
    () => (b.session.resolve("FromAgent") as Loom.Node2D).position.x === 0,
    "undo from the reloaded tab in tab B",
  );

  // The agent's undo reaches the tabs too.
  expect((await bridge.call("undo")).text).toContain("Add FromAgent");
  await until(
    () =>
      a2.session.editTree.root.getNodeOrNull("Level/FromAgent") === null &&
      b.session.editTree.root.getNodeOrNull("Level/FromAgent") === null,
    "agent undo in both tabs",
  );
  a2.ws.close();
  b.ws.close();
});

test("a tab whose edit crosses another edit is resynced to the bridge's order", async () => {
  const tab = await connectTab();
  await tab.synced();
  await bridge.call("add_node", { parent: ".", type: "Node2D", name: "Race" });
  await until(() => tab.session.editTree.root.getNodeOrNull("Level/Race") !== null, "Race in the tab");
  // Pretend the tab's edit and the agent's crossed on the wire: the tab has an unconfirmed edit
  // when the agent's arrives.
  let conflicted = false;
  tab.mirror.onConflict = () => (conflicted = true);
  const realSend = tab.ws.send.bind(tab.ws);
  const held: string[] = [];
  tab.ws.send = ((data: string) => held.push(data)) as typeof tab.ws.send;
  tab.session.setProp("Race", "rotation", 1);
  await bridge.call("set_prop", { path: "Race", prop: "scale", value: [2, 2] });
  await until(() => conflicted, "conflict");
  tab.ws.send = realSend;
  for (const d of held) realSend(d);
  await tab.synced();
  await until(
    async () =>
      JSON.stringify(tab.session.serialize()) === JSON.stringify((await bridge.call("serialize_scene")).data),
    "tab equals the bridge",
  );
  tab.ws.close();
});

test("user_data reads the saves of the engine that runs the game, and the game keeps them when it moves", async () => {
  const tab = await connectTab();
  // Like the player: the game's saves go to the bridge, which writes them to .loom/user.
  tab.session.userStorage.onChange((p, text) => void tab.request("write_user_file", { path: p, text }));
  await tab.synced();
  await until(async () => (await bridge.status()).includes("Active engine: browser"), "the tab to run the game");

  tab.session.userStorage.write("user://best.json", '{"score":7}');
  const onDisk = path.join(dir, "project/.loom/user/best.json");
  await until(() => {
    try {
      return readFileSync(onDisk, "utf8") === '{"score":7}';
    } catch {
      return false;
    }
  }, "the save on disk");
  expect((await bridge.call("user_data", { action: "read", path: "user://best.json" })).text).toBe('{"score":7}');

  tab.ws.close();
  await until(async () => (await bridge.status()).includes("Active engine: headless"), "the headless engine to take over");
  expect((await bridge.call("user_data", { action: "read", path: "user://best.json" })).text).toBe('{"score":7}');
  await bridge.call("user_data", { action: "clear" });
});
