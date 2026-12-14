/**
 * End-to-end check of the editor UI in headless Chrome, with an agent editing over MCP at the same
 * time: selection, inspector edits, gizmo drags, undo, add/rename/duplicate, save, play, and the
 * handoff to the headless engine when the tab closes.
 * Usage: pnpm test:editor [chromePath]  (or set CHROME_PATH)
 */
import { existsSync, mkdtempSync } from "node:fs";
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
let s = "";
await until(async () => (s = await tool("get_status")).includes("browser editor") && s.includes("tools run in the browser"), "editor connects as the engine");
check(true, "editor tab is the active engine");
await page.getByTestId("tree-Player").click();
check((await tool("get_status")).includes("editor selection: /Level/Player (Player)"), "get_status reports the editor's selection");

const row = (p: string) => page.getByTestId(`tree-${p}`);
await row("Player").waitFor();
check(await row("Ground/ColorRect").isVisible(), "hierarchy shows the agent's scene");
await page.getByTestId("file-res://scenes/Main.scene.json").waitFor();
check(true, "file panel lists project files");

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

// Play, send keys to the game, stop.
await page.getByTestId("play").click();
await until(async () => (s = await tool("get_status")).includes("running"), "game starts");
await page.getByTestId("viewport").focus();
await page.keyboard.down("ArrowRight");
await page.waitForTimeout(600);
await page.keyboard.up("ArrowRight");
const lx = ((await props("Player", "game")).position as number[])[0]!;
check(lx > 210, `keyboard input reaches the running game (x=${lx})`);
await page.screenshot({ path: "/tmp/loom-editor-play.png" });
await page.keyboard.press("F8");
await until(async () => (s = await tool("get_status")).includes("game: stopped"), "game stops");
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

// Closing the tab hands the scene (including UI edits) to the headless engine.
await page.getByTestId("tool-move").click();
await row("Gem").click();
await page.getByTestId("prop-position-x").fill("640");
await page.getByTestId("prop-position-x").press("Enter");
await page.close();
await until(async () => (s = await tool("get_status")).includes("Active engine: headless"), "headless takes over");

const handoff = await tool("get_tree");
check(handoff.includes("Gem (Area2D) pos=(640,500)") && handoff.includes("Gem2"), "unsaved UI edits survive the handoff", handoff);

check(errors.length === 0, "no console errors", errors.join("\n"));
await browser.close();
await client.close();
console.log("OK");
