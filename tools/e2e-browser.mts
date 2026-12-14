/**
 * End-to-end check with a real browser: starts the built MCP bridge over stdio, opens the bare player (/play/) in
 * headless Chrome, builds a small level through MCP tools, plays it and saves screenshots.
 * Usage: pnpm test:browser [chromePath]  (or set CHROME_PATH; common install paths are tried)
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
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

/** A PNG of solid 8x8 cells in a row (one RGB color per cell), without an image library. */
function cellsPng(colors: [number, number, number][]): Buffer {
  const w = colors.length * 8;
  const h = 8;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) raw.set([...colors[Math.floor(x / 8)]!, 255], y * (w * 4 + 1) + 1 + x * 4);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Number of strongly red pixels in a rectangle of a base64 PNG. */
async function redPixels(png: string, x: number, y: number, w: number, h: number): Promise<number> {
  return page.evaluate(
    async ([src, rx, ry, rw, rh]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${src}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(rx as number, ry as number, rw as number, rh as number).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! > 200 && d[i + 1]! < 60 && d[i + 2]! < 60) n++;
      return n;
    },
    [png, x, y, w, h] as const,
  );
}

/** RGB of one pixel of a base64 PNG, decoded by the browser. */
async function pixelAt(png: string, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    async ([src, px, py]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${src}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(px as number, py as number, 1, 1).data.slice(0, 3)];
    },
    [png, x, y] as const,
  );
}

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

const browser = await chromium.launch({ executablePath: chrome, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--autoplay-policy=no-user-gesture-required"] });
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
// Saves made in the browser tab reach the project's .loom/user folder through the bridge.
await tool("user_data", { action: "write", path: "user://e2e.json", content: '{"ok":true}' });
const savedOnDisk = path.join(dir, ".loom", "user", "e2e.json");
for (let i = 0; i < 50 && !existsSync(savedOnDisk); i++) await new Promise((r) => setTimeout(r, 100));
if (!existsSync(savedOnDisk) || readFileSync(savedOnDisk, "utf8") !== '{"ok":true}') throw new Error("A user:// save in the browser tab didn't reach .loom/user.");
console.log("browser save persisted to .loom/user");

// Label outline: a red outline shows around white text, and none without it.
await tool("add_node", { parent: ".", type: "Label", name: "Outlined", props: { text: "III", fontSize: 80, position: [600, 160], outlineSize: 10, outlineColor: "#ff0000" } });
await tool("add_node", { parent: ".", type: "Label", name: "Unoutlined", props: { text: "III", fontSize: 80, position: [800, 160] } });
// Wait for the tab to draw the new labels (text renders asynchronously on slow CI machines).
let outlined = 0;
let unoutlined = 0;
for (let i = 0; i < 20 && outlined < 200; i++) {
  if (i > 0) await new Promise((r) => setTimeout(r, 100));
  const outlineShot = (await tool("screenshot")).image!;
  outlined = await redPixels(outlineShot, 590, 150, 150, 120);
  unoutlined = await redPixels(outlineShot, 790, 150, 150, 120);
}
console.log("label outline red pixels:", { outlined, unoutlined });
if (outlined < 200 || unoutlined > 0) throw new Error(`Label outline: expected red pixels around the outlined text only, got ${outlined} vs ${unoutlined}`);
await tool("delete_node", { path: "Outlined" });
await tool("delete_node", { path: "Unoutlined" });

// SpriteFrames: an AnimatedSprite2D drawn from a sheet changes color as it animates.
mkdirSync(path.join(dir, "assets"), { recursive: true });
writeFileSync(path.join(dir, "assets", "cells.png"), cellsPng([[255, 0, 0], [0, 255, 0]]));
await tool("create_sprite_frames", { path: "res://assets/cells.frames.json", image: "res://assets/cells.png", grid: { frameSize: [8, 8] }, animations: { blink: { frames: [0, 1], fps: 2 } } });
await tool("add_node", { parent: ".", type: "AnimatedSprite2D", name: "Blinker", props: { spriteFrames: "res://assets/cells.frames.json", animation: "blink", autoplay: "blink", position: [900, 100], scale: [4, 4] } });
await tool("add_node", { parent: ".", type: "Sprite2D", name: "Cell", props: { texture: "res://assets/cells.frames.json#1", position: [1000, 100], scale: [4, 4] } });
await tool("play");
await tool("step", { frames: 1 });
let shot = (await tool("screenshot")).image!;
for (let i = 0; i < 20 && (await pixelAt(shot, 900, 100))[0]! < 200; i++) {
  await new Promise((r) => setTimeout(r, 100));
  shot = (await tool("screenshot")).image!;
}
const frame0 = await pixelAt(shot, 900, 100);
const cell = await pixelAt(shot, 1000, 100);
await tool("step", { frames: 30 });
const frame1 = await pixelAt((await tool("screenshot")).image!, 900, 100);
await tool("stop");
console.log("animated sprite pixels:", { frame0, frame1, cell });
if (!(frame0[0]! > 200 && frame0[1]! < 50)) throw new Error(`AnimatedSprite2D frame 0 should be red, got ${frame0.join(",")}`);
if (!(frame1[1]! > 200 && frame1[0]! < 50)) throw new Error(`AnimatedSprite2D frame 1 should be green, got ${frame1.join(",")}`);
if (!(cell[1]! > 200 && cell[0]! < 50)) throw new Error(`Sprite2D with a frame reference should be green, got ${cell.join(",")}`);
await tool("delete_node", { path: "Blinker" });
await tool("delete_node", { path: "Cell" });

// Sound: an AudioStreamPlayer loads and plays its WAV in the browser without errors.
const n = 2000;
const wav = Buffer.alloc(44 + n, 128);
wav.write("RIFF", 0);
wav.writeUInt32LE(36 + n, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(8000, 28);
wav.writeUInt16LE(1, 32);
wav.writeUInt16LE(8, 34);
wav.write("data", 36);
wav.writeUInt32LE(n, 40);
writeFileSync(path.join(dir, "assets", "beep.wav"), wav);
await new Promise((r) => setTimeout(r, 300));
await tool("add_node", { parent: ".", type: "AudioStreamPlayer", name: "Beep", props: { stream: "res://assets/beep.wav", autoplay: true } });
await tool("play");
const soundStep = (await tool("step", { frames: 20, watch: ["Beep.playing"] })).text;
await new Promise((r) => setTimeout(r, 500));
await tool("stop");
await tool("delete_node", { path: "Beep" });
const soundErrors = consoleErrors.filter((e) => /sound|audio/i.test(e));
console.log("sound step:", soundStep.split("\n").find((l) => l.startsWith("Beep")));
if (!soundStep.includes("Beep.playing = false")) throw new Error(`the 0.25 s beep should have finished after 20 frames:\n${soundStep}`);
if (soundErrors.length) throw new Error(`sound errors in the browser:\n${soundErrors.join("\n")}`);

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
