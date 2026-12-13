/**
 * End-to-end check with a real browser: starts the built MCP bridge over stdio, opens the bare player (/play/) in
 * headless Chrome, builds a small level through MCP tools, plays it and saves screenshots.
 * Usage: pnpm test:browser [chromePath]  (or set CHROME_PATH; common install paths are tried)
 */
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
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
const shot2 = await tool("screenshot", { collisions: false });
writeFileSync("/tmp/loom-play.png", Buffer.from(shot2.image!, "base64"));
await tool("stop");
await page.screenshot({ path: "/tmp/loom-page.png" });
console.log("console errors:", consoleErrors.length ? consoleErrors : "none");
await browser.close();
await client.close();
console.log("OK");
