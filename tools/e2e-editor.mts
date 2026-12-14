/**
 * End-to-end check of the editor UI in headless Chrome, with an agent editing over MCP at the same
 * time: selection, inspector edits, gizmo drags, undo, add/rename/duplicate, save, play, and the
 * handoff to the headless engine when the tab closes.
 * Usage: pnpm test:editor [chromePath]  (or set CHROME_PATH)
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium, type Page } from "playwright-core";

const candidates = [
  process.argv[2],
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];
const chrome = candidates.find((p): p is string => !!p && existsSync(p));
if (!chrome) throw new Error("No Chrome found. Pass its path: pnpm test:editor -- <path-to-chrome> (or set CHROME_PATH).");
const dir = mkdtempSync(path.join(tmpdir(), "loom-editor-e2e-"));
const port = 7450 + Math.floor(Math.random() * 50);
const client = new Client({ name: "e2e-editor", version: "0" });
await client.connect(
  new StdioClientTransport({ command: "node", args: [path.resolve("packages/mcp/dist/cli.js"), "--project", dir, "--port", String(port)], stderr: "inherit" }),
);

async function tool(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const r = (await client.callTool({ name, arguments: args })) as { content: { type: string; text?: string }[]; isError?: boolean };
  const text = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (r.isError) throw new Error(`${name}: ${text}`);
  return text;
}
async function props(p: string, source?: string): Promise<Record<string, unknown>> {
  const text = await tool("get_node", { path: p, ...(source ? { source } : {}) });
  return (JSON.parse(text.slice(text.indexOf("{"))) as { props: Record<string, unknown> }).props;
}
let step = 0;
function check(cond: unknown, what: string, detail = ""): void {
  step++;
  if (!cond) throw new Error(`Step ${step} failed: ${what}${detail ? `\n${detail}` : ""}`);
  console.log(`ok ${step} - ${what}`);
}
async function until(fn: () => Promise<boolean> | boolean, what: string, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await fn()) return;
    } catch {
      // e.g. the tab closed mid-call; try again.
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for: ${what}`);
}

// The agent builds a small level.
await tool("new_scene", { path: "res://scenes/Main.scene.json", rootName: "Level" });
await tool("add_node", { parent: ".", type: "StaticBody2D", name: "Ground", props: { position: [576, 620] }, children: [
  { type: "CollisionShape2D", props: { size: [1152, 56] } },
  { type: "ColorRect", props: { size: [1152, 56], color: "#3b4252" } },
] });
await tool("write_script", {
  path: "res://scripts/Player.ts",
  source: `import { CharacterBody2D, Input, prop } from "@loom/runtime";
export class Player extends CharacterBody2D {
  @prop speed = 220;
  override physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += 1400 * delta;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }
}`,
});
await tool("add_node", { parent: ".", type: "CharacterBody2D", name: "Player", script: "res://scripts/Player.ts", props: { position: [200, 300] }, children: [
  { type: "CollisionShape2D", props: { size: [28, 48] } },
  { type: "ColorRect", props: { size: [28, 48], color: "#ebcb8b" } },
] });
await tool("save_scene");

const browser = await chromium.launch({ executablePath: chrome, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const page: Page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errors: string[] = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`http://localhost:${port}/`);
await until(async () => (await tool("get_status")).includes("Active engine: browser editor"), "editor connects as the engine");
check(true, "editor tab is the active engine");
await page.getByTestId("tree-Player").click();
check((await tool("get_status")).includes("editor selection: /Level/Player (Player)"), "get_status reports the editor's selection");

const row = (p: string) => page.getByTestId(`tree-${p}`);
await row("Player").waitFor();
check(await row("Ground/ColorRect").isVisible(), "hierarchy shows the agent's scene");
await page.getByTestId("file-res://scenes/Main.scene.json").waitFor();
check(true, "file panel lists project files");

// Themes: Thread by default; a pick restyles the editor and survives a reload.
const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
const threadAccent = await accent();
check((await page.getByTestId("theme").inputValue()) === "thread" && threadAccent !== "", "the editor starts in the Thread theme");
await page.getByTestId("theme").selectOption("blueprint");
check((await page.evaluate(() => document.documentElement.dataset.theme)) === "blueprint" && (await accent()) !== threadAccent, "picking a theme swaps the tokens");
check((await page.evaluate(() => localStorage.getItem("loom-theme"))) === "blueprint", "the theme choice is saved for this browser");
await page.getByTestId("theme").selectOption("thread");

// Select and edit in the inspector.
await row("Player").click();
check((await page.getByTestId("prop-position-x").inputValue()) === "200", "inspector shows the selected node's props");
await page.getByTestId("prop-speed").fill("300");
await page.getByTestId("prop-speed").press("Enter");
check((await props("Player")).speed === 300, "inspector edit reaches the engine the agent sees");

// Undo from the keyboard.
await page.getByTestId("viewport").click({ position: { x: 5, y: 5 } });
await row("Player").click();
await page.keyboard.press("Control+z");
check((await props("Player")).speed === 220, "Ctrl+Z undoes the inspector edit");

// Drag the player in the viewport with the move tool (one undo step).
const center = await page.evaluate(() => {
  const app = (window as unknown as { loomEditor: { worldToScreen(x: number, y: number): { x: number; y: number }; view: { zoom: number } } }).loomEditor;
  return { ...app.worldToScreen(200, 300), zoom: app.view.zoom };
});
const vp = (await page.getByTestId("viewport").boundingBox())!;
await page.mouse.move(vp.x + center.x + 2, vp.y + center.y + 2);
await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(vp.x + center.x + 2 + i * 10, vp.y + center.y + 2, { steps: 1 });
await page.mouse.up();
const x = ((await props("Player")).position as number[])[0]!;
check(Math.abs(x - (200 + 100 / center.zoom)) < 2, `dragging moves the node (x=${x})`);
await page.keyboard.press("Control+z");
check(((await props("Player")).position as number[])[0] === 200, "one Ctrl+Z undoes the whole drag");

// The agent edits while the editor is open: the UI follows.
await tool("add_node", { parent: ".", type: "Area2D", name: "Coin", props: { position: [500, 500] } });
await row("Coin").waitFor({ timeout: 3000 });
check(true, "agent add_node appears in the hierarchy");

// Add a node with the dialog, rename it, duplicate it.
await row("Coin").click();
await page.getByTestId("add-node").click();
await page.getByTestId("add-node-search").fill("CollisionShape2D");
await page.getByTestId("add-node-search").press("Enter");
await row("Coin/CollisionShape2D").waitFor({ timeout: 3000 });
check(true, "Add node dialog adds a child to the selection");
await row("Coin").click();
await page.keyboard.press("F2");
await page.getByTestId("rename-input").fill("Gem");
await page.getByTestId("rename-input").press("Enter");
await row("Gem").waitFor({ timeout: 3000 });
check(true, "F2 renames");
await page.keyboard.press("Control+d");
await row("Gem2").waitFor({ timeout: 3000 });
check(await row("Gem2/CollisionShape2D").count(), "Ctrl+D duplicates with children");
const tree = await tool("get_tree");
check(tree.includes("Gem2 (Area2D)"), "agent sees UI edits in get_tree", tree);

// Save from the editor.
await page.keyboard.press("Control+s");
await until(async () => (await tool("read_file", { path: "res://scenes/Main.scene.json" })).includes('"Gem2"'), "Ctrl+S writes the scene file");
check(true, "Ctrl+S saves through the bridge");

// Script editor (bridge mode): edit Player.ts, save with Ctrl+S, the bridge compiles and reloads it.
await page.getByTestId("file-res://scripts/Player.ts").dblclick();
const ed = page.getByTestId("script-editor-res://scripts/Player.ts");
await ed.locator(".cm-content").waitFor();
const playerSource = await tool("read_file", { path: "res://scripts/Player.ts" });
await ed.locator(".cm-content").click();
await page.keyboard.press("Control+a");
await page.keyboard.insertText(playerSource.replace("@prop speed = 220;", "@prop speed = 220;\n  @prop dash = 3;\n  oops("));
await page.keyboard.press("Control+s");
await ed.getByTestId("script-error").waitFor({ timeout: 5000 });
check((await ed.getByTestId("script-error").innerText()).includes("Player.ts:6:"), "a compile error shows in the script editor with its line");
await ed.locator(".cm-content").click();
await page.keyboard.press("Control+a");
await page.keyboard.insertText(playerSource.replace("@prop speed = 220;", "@prop speed = 220;\n  @prop dash = 3;"));
await page.keyboard.press("Control+s");
await until(async () => (await ed.getByTestId("script-error").count()) === 0, "error clears after fixing");
await until(async () => "dash" in (await props("Player")), "the edited script hot-reloads (new prop appears)");
check(true, "saving a script in the editor compiles and hot-reloads it");
// An agent edits the same file on disk: the open editor follows.
await tool("edit_file", { path: "res://scripts/Player.ts", edits: [{ find: "@prop dash = 3;", replace: "@prop dash = 4;" }] });
await until(async () => (await ed.locator(".cm-content").innerText()).includes("dash = 4"), "editor reloads the agent's change");
check(true, "the script editor picks up an agent's edit to the open file");
await page.getByTestId("tab-scene").click();

// Play, send keys to the game, stop.
await page.getByTestId("play").click();
await until(async () => (await tool("get_status")).includes("running"), "game starts");
await page.getByTestId("viewport").focus();
await page.keyboard.down("ArrowRight");
await page.waitForTimeout(600);
await page.keyboard.up("ArrowRight");
const lx = ((await props("Player", "game")).position as number[])[0]!;
check(lx > 210, `keyboard input reaches the running game (x=${lx})`);
await page.screenshot({ path: "/tmp/loom-editor-play.png" });
await page.keyboard.press("F8");
await until(async () => (await tool("get_status")).includes("game: stopped"), "game stops");
check(true, "F8 stops the game");

// Navigation: two-finger scroll pans, a mouse-wheel notch zooms, middle-drag pans.
const view = () => page.evaluate(() => ({ ...(window as unknown as { loomEditor: { view: { x: number; y: number; zoom: number } } }).loomEditor.view }));
const box = (await page.getByTestId("viewport").boundingBox())!;
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
let v0 = await view();
await page.mouse.wheel(30, 20);
await page.waitForTimeout(200);
let v1 = await view();
check(v1.zoom === v0.zoom && v1.x > v0.x && v1.y > v0.y, "trackpad scroll pans");
await page.mouse.wheel(0, -100);
await page.waitForTimeout(200);
v0 = v1;
v1 = await view();
check(v1.zoom > v0.zoom, "mouse wheel zooms");
await page.mouse.move(box.x + 50, box.y + 50);
await page.mouse.down({ button: "middle" });
await page.mouse.move(box.x + 150, box.y + 90, { steps: 5 });
await page.mouse.up({ button: "middle" });
v0 = v1;
v1 = await view();
check(v1.x < v0.x && v1.y < v0.y, "middle-drag pans");

await row("Player").click();
await page.screenshot({ path: "/tmp/loom-editor.png" });

// UI edits reach the bridge, which owns the scene.
await page.getByTestId("tool-move").click();
await row("Gem").click();
await page.getByTestId("prop-position-x").fill("640");
await page.getByTestId("prop-position-x").press("Enter");

// The bridge owns the scene, so a reload gets it back with its undo history.
await until(async () => (await tool("get_tree")).includes("Gem (Area2D) pos=(640,500)"), "the UI edit reaches the bridge");
await page.reload();
await until(
  () => page.evaluate(() => (window as unknown as { loomEditor?: { session: { hasScene: boolean; stack: { undoLabel(): string | null } } } }).loomEditor?.session.stack.undoLabel() === "Set position"),
  "the reloaded tab has the undo history",
);
check(true, "undo history survives a tab reload");
await page.keyboard.press("Control+z");
await until(async () => !(await tool("get_tree")).includes("Gem (Area2D) pos=(640,500)"), "undo in the reloaded tab reaches the bridge");
await page.keyboard.press("Control+Shift+z");
await until(async () => (await tool("get_tree")).includes("Gem (Area2D) pos=(640,500)"), "redo in the reloaded tab reaches the bridge");

await page.close();
await until(async () => (await tool("get_status")).includes("Active engine: headless"), "headless takes over");

const handoff = await tool("get_tree");
check(handoff.includes("Gem (Area2D) pos=(640,500)") && handoff.includes("Gem2"), "unsaved UI edits are kept when the tab closes", handoff);

check(errors.length === 0, "no console errors", errors.join("\n"));
await client.close();

// ---------------------------------------------------------------- folder mode (no bridge)
// The editor served as static files opens a project folder itself. Tests use the origin-private
// file system, which gives the same kind of directory handle as the folder picker.
const editorDist = path.resolve("packages/editor/dist");
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" };
const server = createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname).slice(1) || "index.html";
  const file = path.join(editorDist, rel);
  if (!file.startsWith(editorDist) || !existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise<void>((r) => server.listen(port + 1, "127.0.0.1", r));
const fpage = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const ferrors: string[] = [];
fpage.on("console", (m) => m.type() === "error" && ferrors.push(m.text()));
fpage.on("pageerror", (e) => ferrors.push(String(e)));
await fpage.goto(`http://127.0.0.1:${port + 1}/`);
await fpage.getByTestId("open-folder").waitFor();
check(true, "without a bridge the editor offers to open a folder");
const project = {
  "loom.project.json": JSON.stringify({ name: "folder-game", mainScene: "res://scenes/Main.scene.json" }),
  "scripts/Spinner.ts": `import { Node2D, prop } from "@loom/runtime";\nexport class Spinner extends Node2D {\n  @prop rate = 2;\n  override process(delta: number) { this.rotation += this.rate * delta; }\n}\n`,
  "scenes/Main.scene.json": JSON.stringify({ format: "loom.scene", version: 1, connections: [], nodes: [
    { id: "a", name: "Main", type: "Node2D" },
    { id: "b", name: "Spin", type: "Node2D", parent: "a", script: "res://scripts/Spinner.ts", props: { position: [300, 200] } },
    { id: "c", name: "Box", type: "ColorRect", parent: "b", props: { size: [80, 80], color: "#88c0d0" } },
  ] }),
};
const opened = await fpage.evaluate(async (files) => {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle("game", { create: true });
  for (const [p, text] of Object.entries(files)) {
    const parts = p.split("/");
    let d = dir;
    for (const part of parts.slice(0, -1)) d = await d.getDirectoryHandle(part, { create: true });
    const w = await (await d.getFileHandle(parts[parts.length - 1]!, { create: true })).createWritable();
    await w.write(text);
    await w.close();
  }
  return (window as unknown as { loomEditor: { openFolder(h: FileSystemDirectoryHandle): Promise<boolean> } }).loomEditor.openFolder(dir);
}, project);
check(opened, "the folder opens");
const frow = (p: string) => fpage.getByTestId(`tree-${p}`);
await frow("Spin/Box").waitFor({ timeout: 10000 });
check(await fpage.getByText("Spinner", { exact: true }).count(), "scripts compile in the browser (esbuild-wasm) and the main scene opens");
// Edit the script in the editor and save: compiled and hot-reloaded in the browser.
await fpage.getByTestId("file-res://scripts/Spinner.ts").dblclick();
const fed = fpage.getByTestId("script-editor-res://scripts/Spinner.ts");
await fed.locator(".cm-content").waitFor();
await fed.locator(".cm-content").click();
await fpage.keyboard.press("Control+a");
await fpage.keyboard.insertText(project["scripts/Spinner.ts"].replace("@prop rate = 2;", "@prop rate = 2;\n  @prop wobble = 1;"));
await fpage.keyboard.press("Control+s");
await until(() => fpage.evaluate(() => {
  const app = (window as unknown as { loomEditor: { session: { resolve(p: string): Record<string, unknown> } } }).loomEditor;
  return "wobble" in app.session.resolve("Spin");
}), "folder-mode script save hot-reloads");
check(true, "script edits save to the folder and hot-reload");
// Scene edit + save writes the file into the folder.
await fpage.getByTestId("tab-scene").click();
await frow("Spin").click();
await fpage.getByTestId("prop-position-x").fill("410");
await fpage.getByTestId("prop-position-x").press("Enter");
await fpage.keyboard.press("Control+s");
const savedScene = await fpage.evaluate(async () => {
  await new Promise((r) => setTimeout(r, 300));
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("game");
  const f = await (await (await dir.getDirectoryHandle("scenes")).getFileHandle("Main.scene.json")).getFile();
  return f.text();
});
check(savedScene.includes("410"), "Ctrl+S writes the scene into the folder");
// Asset import by dropping a file onto the file panel.
await fpage.evaluate(async () => {
  const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const dt = new DataTransfer();
  dt.items.add(new File([png], "dot.png", { type: "image/png" }));
  const el = document.querySelector('[data-testid="files-panel"]')!;
  el.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
  el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
});
await fpage.getByTestId("file-res://assets/dot.png").waitFor({ timeout: 5000 });
check(true, "dropping a file on the file panel imports it into res://assets/");
// Play works without the bridge.
await fpage.getByTestId("play").click();
await fpage.waitForTimeout(500);
const rot = await fpage.evaluate(() => {
  const app = (window as unknown as { loomEditor: { session: { gameTree: { root: { getNode(p: string): { rotation: number } } } | null } } }).loomEditor;
  return app.session.gameTree?.root.getNode("Main/Spin").rotation ?? 0;
});
check(rot > 0.2, `the game runs in folder mode (rotation ${rot.toFixed(2)})`);
await fpage.screenshot({ path: "/tmp/loom-editor-folder.png" });
await fpage.getByTestId("stop").click();
// Export writes a static game into export/web/ inside the folder.
await fpage.getByTestId("export").click();
const exported = await fpage.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  const proj = await root.getDirectoryHandle("game");
  // Wait for the export to finish (game.json is written last).
  let web: FileSystemDirectoryHandle | null = null;
  for (let i = 0; i < 150 && !web; i++) {
    web = await proj
      .getDirectoryHandle("export")
      .then((e) => e.getDirectoryHandle("web"))
      .then(async (w) => (await w.getFileHandle("game.json"), w))
      .catch(() => null);
    if (!web) await new Promise((r) => setTimeout(r, 200));
  }
  if (!web) return { names: [], scripts: [], dot: false };
  const names: string[] = [];
  for await (const [n] of web as unknown as AsyncIterable<[string]>) names.push(n);
  const game = JSON.parse(await (await (await web.getFileHandle("game.json")).getFile()).text()) as { scripts: Record<string, string> };
  const dot = await (await (await web.getDirectoryHandle("res")).getDirectoryHandle("assets")).getFileHandle("dot.png").then(() => true, () => false);
  return { names: names.sort(), scripts: Object.keys(game.scripts), dot };
});
check(
  exported.names.includes("index.html") && exported.names.includes("game.json") && exported.names.includes("assets") && exported.scripts.length > 0 && exported.dot,
  "Export in folder mode writes index.html, game.json (with compiled scripts) and res/ assets",
  JSON.stringify(exported),
);
// Chrome saves through a temporary "<name>.crswap" file that can vanish mid-scan; polling must skip it.
await fpage.evaluate(async () => {
  const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("game")).getDirectoryHandle("scenes");
  const w = await (await dir.getFileHandle("Main.scene.json.crswap", { create: true })).createWritable();
  await w.write("partial");
  await w.close();
});
await fpage.waitForTimeout(1800);
check((await fpage.getByTestId("file-res://scenes/Main.scene.json.crswap").count()) === 0, "folder polling ignores Chrome's .crswap swap files");
check(ferrors.length === 0, "no console errors in folder mode", ferrors.join("\n"));
server.close();
await browser.close();
console.log("OK");
