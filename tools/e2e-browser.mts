/**
 * End-to-end check with a real browser: starts the built MCP bridge over stdio, opens the bare player (/play/) in
 * headless Chrome, builds a small level through MCP tools, plays it and saves screenshots.
 * Usage: pnpm test:browser [chromePath]  (or set CHROME_PATH; common install paths are tried)
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "playwright-core";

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
if (!chrome) throw new Error("No Chrome found. Pass its path: pnpm test:browser -- <path-to-chrome> (or set CHROME_PATH).");
const dir = mkdtempSync(path.join(tmpdir(), "loom-e2e-"));
const port = 7400 + Math.floor(Math.random() * 50);
const transport = new StdioClientTransport({
  command: "node",
  args: [path.resolve("packages/mcp/dist/cli.js"), "--project", dir, "--port", String(port)],
  stderr: "inherit",
});
const client = new Client({ name: "e2e", version: "0" });
await client.connect(transport);

async function tool(name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
  const text = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (r.isError) throw new Error(`${name}: ${text}`);
  return { text, image: r.content.find((c) => c.type === "image")?.data };
}

const status = (await tool("get_status")).text;
// The bare player (the editor at / has its own test, e2e-editor.mts).
const url = (/game-only view at (http:\/\/\S+)\)/.exec(status) ?? /player at (http:\/\/\S+?)\./.exec(status))![1]!;
console.log("player url", url);

await tool("new_scene", { path: "res://scenes/Main.scene.json", rootName: "Level" });
await tool("add_node", { parent: ".", type: "StaticBody2D", name: "Ground", props: { position: [576, 620] } });
await tool("add_node", { parent: "Ground", type: "CollisionShape2D", props: { size: [1152, 56] } });
await tool("add_node", { parent: "Ground", type: "ColorRect", props: { size: [1152, 56], color: "#3b4252" } });
await tool("write_script", {
  path: "res://scripts/Player.ts",
  source: `import { CharacterBody2D, Input, prop } from "@loom/runtime";
export class Player extends CharacterBody2D {
  @prop speed = 220;
  physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += 1400 * delta;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }
}`,
});
await tool("add_node", { parent: ".", type: "CharacterBody2D", name: "Player", script: "res://scripts/Player.ts", props: { position: [200, 300] } });
await tool("add_node", { parent: "Player", type: "CollisionShape2D", props: { size: [28, 48] } });
await tool("add_node", { parent: "Player", type: "ColorRect", props: { size: [28, 48], color: "#ebcb8b" } });
await tool("add_node", { parent: ".", type: "Label", props: { text: "Built by an agent over MCP", position: [40, 40], fontSize: 28 } });
await tool("add_node", { parent: ".", type: "CanvasLayer", name: "Hud", children: [{ type: "Button", name: "Go", props: { text: "Go", position: [1040, 50] } }] });
await tool("save_scene");

const browser = await chromium.launch({ executablePath: chrome, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
const consoleErrors: string[] = [];
page.on("console", (m) => {
  if (m.type() === "error") consoleErrors.push(m.text());
});
page.on("pageerror", (e) => consoleErrors.push(String(e)));
await page.goto(url);
for (let i = 0; i < 50; i++) {
  if ((await tool("get_status")).text.includes("): tools run in the browser")) break;
  await new Promise((r) => setTimeout(r, 200));
}
const st = (await tool("get_status")).text;
if (!st.includes("): tools run in the browser")) throw new Error(`browser never connected:\n${st}\n${consoleErrors.join("\n")}`);
console.log((await tool("get_tree")).text);

const shot1 = await tool("screenshot", { collisions: true });
writeFileSync("/tmp/loom-edit.png", Buffer.from(shot1.image!, "base64"));
await tool("play");
await tool("send_input", { action: "move_right" });
console.log((await tool("step", { frames: 90, watch: ["Player"] })).text);
// Pointer input through the browser host: a click on the button leaves it hovered (and drawn in its hover color).
await tool("send_input", { pointer: "press", at: "Hud/Go" });
const hovered = (await tool("step", { frames: 1, watch: ["Hud/Go.isHovered", "Hud/Go.isPressed"] })).text;
console.log(hovered);
if (!/isHovered\W+true/.test(hovered) || !/isPressed\W+true/.test(hovered)) throw new Error(`button didn't get the pointer:\n${hovered}`);
const shot2 = await tool("screenshot", { collisions: false });
writeFileSync("/tmp/loom-play.png", Buffer.from(shot2.image!, "base64"));
await tool("stop");
await page.screenshot({ path: "/tmp/loom-page.png" });
console.log("console errors:", consoleErrors.length ? consoleErrors : "none");

// Static web export: a plain file server, no bridge, and the game runs from game.json.
mkdirSync(path.join(dir, "assets"), { recursive: true });
writeFileSync(path.join(dir, "assets", "dot.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
await tool("add_node", { parent: ".", type: "Sprite2D", name: "Dot", props: { texture: "res://assets/dot.png", position: [600, 200] } });
await tool("save_scene");
const outDir = mkdtempSync(path.join(tmpdir(), "loom-export-"));
console.log((await tool("export_web", { outDir })).text);
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".wasm": "application/wasm" };
const server = createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname).slice(1) || "index.html";
  const file = path.join(outDir, rel);
  if (!file.startsWith(outDir) || !existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise<void>((r) => server.listen(port + 1, "127.0.0.1", r));
const gpage = await browser.newPage({ viewport: { width: 900, height: 600 } });
const gameErrors: string[] = [];
gpage.on("console", (m) => m.type() === "error" && gameErrors.push(m.text()));
gpage.on("pageerror", (e) => gameErrors.push(String(e)));
await gpage.goto(`http://127.0.0.1:${port + 1}/`);
await gpage.waitForFunction(() => (window as unknown as { loomGame?: unknown }).loomGame, null, { timeout: 15000 });
await gpage.keyboard.down("ArrowRight");
await gpage.waitForTimeout(1200);
await gpage.keyboard.up("ArrowRight");
const game = await gpage.evaluate(() => {
  const s = (window as unknown as { loomGame: { session: { gameTree: { currentScene: { getNode(p: string): { position: { x: number; y: number }; isOnFloor(): boolean } } } | null } } }).loomGame.session;
  const p = s.gameTree!.currentScene.getNode("Player");
  return { x: p.position.x, y: p.position.y, floor: p.isOnFloor(), title: document.title };
});
console.log("exported game:", game);
await gpage.screenshot({ path: "/tmp/loom-export.png" });
if (!existsSync(path.join(outDir, "res/assets/dot.png"))) throw new Error("asset missing from export");
if (!(game.x > 260 && game.floor)) throw new Error(`exported game didn't run as expected: ${JSON.stringify(game)}`);
if (gameErrors.length) throw new Error(`exported game console errors:\n${gameErrors.join("\n")}`);
server.close();
await browser.close();
await client.close();
console.log("OK");
