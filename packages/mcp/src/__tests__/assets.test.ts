import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { decodePng, encodePng, newBitmap, parseAtlas } from "../assets";
import { Bridge } from "../bridge";
import { createMcpServer } from "../tools";

let dir: string;
let bridge: Bridge;
let client: Client;

type Content = { type: string; text?: string; data?: string; mimeType?: string };
async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; images: Content[] }> {
  const r = (await client.callTool({ name, arguments: args })) as { content: Content[]; isError?: boolean };
  const text = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (r.isError) throw new Error(text);
  return { text, images: r.content.filter((c) => c.type === "image") };
}
const tool = async (name: string, args: Record<string, unknown> = {}) => (await call(name, args)).text;
async function toolError(name: string, args: Record<string, unknown> = {}): Promise<string> {
  try {
    const t = await tool(name, args);
    throw new Error(`expected ${name} to fail but got: ${t}`);
  } catch (e) {
    return (e as Error).message;
  }
}

/** A 4x2 sheet of 8x8 cells, each a different solid color. */
function sheetPng(): Buffer {
  const bmp = newBitmap(32, 16);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 32; x++) {
      const cell = Math.floor(y / 8) * 4 + Math.floor(x / 8);
      const i = (y * 32 + x) * 4;
      bmp.data.set([cell * 30, 255 - cell * 30, 128, 255], i);
    }
  }
  return encodePng(bmp);
}

/** Silent 8-bit mono PCM at 8 kHz. */
function silentWav(seconds: number): Buffer {
  const n = Math.round(seconds * 8000);
  const b = Buffer.alloc(44 + n, 128);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(8000, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write("data", 36);
  b.writeUInt32LE(n, 40);
  return b;
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "loom-assets-"));
  mkdirSync(path.join(dir, "assets"), { recursive: true });
  writeFileSync(path.join(dir, "assets", "hero.png"), sheetPng());
  writeFileSync(
    path.join(dir, "assets", "hero.xml"),
    `<TextureAtlas imagePath="hero.png">
  <SubTexture name="walk1.png" x="0" y="0" width="8" height="8"/>
  <SubTexture name="walk2.png" x="8" y="0" width="8" height="8"/>
  <SubTexture name="walk10.png" x="16" y="0" width="8" height="8"/>
  <SubTexture name="jump.png" x="0" y="8" width="8" height="8"/>
</TextureAtlas>`,
  );
  writeFileSync(path.join(dir, "assets", "notes.txt"), "not an image");
  writeFileSync(path.join(dir, "assets", "beep.wav"), silentWav(0.25));
  bridge = new Bridge({ projectDir: dir, serve: false, watch: false });
  const server = createMcpServer(bridge);
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  await bridge.whenReady();
});

afterAll(async () => {
  await bridge.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("create_sprite_frames", () => {
  test("cuts a grid and defines animations", async () => {
    const text = await tool("create_sprite_frames", {
      path: "res://assets/hero.frames.json",
      image: "res://assets/hero.png",
      grid: { frameSize: [8, 8] },
      animations: { run: { frames: [4, 5, 6, 7], fps: 10 }, die: { frames: [0, 1], loop: false } },
    });
    expect(text).toContain("Grid: 4x2 cells of 8x8 px");
    expect(text).toContain("run [4, 5, 6, 7]");
    expect(text).toContain('"spriteFrames": "res://assets/hero.frames.json"');
    const file = JSON.parse(readFileSync(path.join(dir, "assets", "hero.frames.json"), "utf8"));
    expect(file).toMatchObject({
      format: "loom.spriteframes",
      image: "res://assets/hero.png",
      imageSize: [32, 16],
      grid: { frameSize: [8, 8], columns: 4, rows: 2 },
      animations: { die: { fps: 8, loop: false } },
    });
  });

  test("reads Kenney/Starling XML atlases and groups frames by prefix in natural order", async () => {
    const text = await tool("create_sprite_frames", {
      path: "res://assets/atlas.frames.json",
      image: "res://assets/hero.png",
      atlas: "res://assets/hero.xml",
      animations: { walk: { prefix: "walk", fps: 6 } },
    });
    expect(text).toContain("walk [walk1, walk2, walk10]");
    expect(text).toContain("Named frames: walk1, walk2, walk10, jump");
  });

  test("explains bad input", async () => {
    expect(await toolError("create_sprite_frames", { path: "res://assets/x.json", image: "res://assets/hero.png", grid: { frameSize: [8, 8] } })).toMatch(
      /end in .frames.json.*Try res:\/\/assets\/x.frames.json/,
    );
    expect(await toolError("create_sprite_frames", { path: "res://assets/x.frames.json", image: "res://assets/notes.txt", grid: { frameSize: [8, 8] } })).toMatch(/isn't a PNG/);
    expect(await toolError("create_sprite_frames", { path: "res://assets/x.frames.json", image: "res://assets/hero.png", atlas: "res://assets/hero.xml", animations: { j: { prefix: "jum p" } } })).toMatch(
      /no frame names start with "jum p". Did you mean "jump"\?/,
    );
    expect(await toolError("create_sprite_frames", { path: "res://assets/x.frames.json", image: "res://assets/hero.png", grid: { frameSize: [64, 64] } })).toMatch(/doesn't fit in res:\/\/assets\/hero.png \(32x16 px\)/);
    expect(await toolError("create_sprite_frames", { path: "res://assets/x.frames.json", image: "res://assets/hero.png" })).toMatch(/Give grid.*atlas.*frames/);
  });

  test("parses TexturePacker JSON atlases", () => {
    const hash = parseAtlas(JSON.stringify({ frames: { "a.png": { frame: { x: 1, y: 2, w: 3, h: 4 } } } }), "t.json");
    const array = parseAtlas(JSON.stringify({ frames: [{ filename: "b", frame: { x: 0, y: 0, w: 5, h: 5 } }] }), "t.json");
    expect(hash).toEqual({ a: [1, 2, 3, 4] });
    expect(array).toEqual({ b: [0, 0, 5, 5] });
    expect(() => parseAtlas("<TextureAtlas></TextureAtlas>", "t.xml")).toThrow(/no <SubTexture> entries/);
  });
});

describe("preview_asset", () => {
  test("shows a PNG scaled up for pixel art", async () => {
    const r = await call("preview_asset", { path: "res://assets/hero.png" });
    expect(r.text).toBe("res://assets/hero.png: 32x16 px, shown at 8x.");
    expect(r.images).toHaveLength(1);
    const img = decodePng(Buffer.from(r.images[0]!.data!, "base64"), "preview");
    expect([img.width, img.height]).toEqual([256, 128]);
  });

  test("shows a sheet with its frames, one frame, or an animation strip", async () => {
    const sheet = await call("preview_asset", { path: "res://assets/hero.frames.json" });
    expect(sheet.text).toContain("8 frames, outlined");
    expect(sheet.text).toContain("Animations: die (2 frames, 8 fps), run (4 frames, 10 fps, loop)");
    const strip = await call("preview_asset", { path: "res://assets/hero.frames.json", animation: "run" });
    const img = decodePng(Buffer.from(strip.images[0]!.data!, "base64"), "strip");
    expect(img.width).toBeGreaterThan(img.height * 3);
    // The first cell of the strip is frame 4's color.
    expect([...img.data.slice(0, 3)]).toEqual([120, 135, 128]);
    const one = await call("preview_asset", { path: "res://assets/hero.frames.json", frame: "5" });
    expect(one.text).toContain("#5: [8, 8, 8, 8]");
  });

  test("errors name what exists", async () => {
    expect(await toolError("preview_asset", { path: "res://assets/hero.frames.json", animation: "rn" })).toMatch(/no animation "rn". Did you mean "run"\?/);
    expect(await toolError("preview_asset", { path: "res://assets/notes.txt" })).toMatch(/shows PNG images and .frames.json files/);
    expect(await toolError("preview_asset", { path: "res://assets/heros.png" })).toMatch(/doesn't exist. Files in res:\/\/assets\/: .*hero.png/);
  });
});

describe("AnimatedSprite2D through MCP", () => {
  test("plays headless and warns about broken references", async () => {
    await tool("new_scene", { path: "res://scenes/Anim.scene.json", rootName: "Level" });
    const added = await tool("add_node", { parent: ".", type: "AnimatedSprite2D", name: "Hero", props: { spriteFrames: "res://assets/hero.frames.json", animation: "run", autoplay: "run" } });
    expect(added).not.toContain("Warning");
    expect(await tool("set_prop", { path: "Hero", prop: "animation", value: "runn" })).toMatch(/Warning: \/Level\/Hero: .*no animation "runn". Did you mean "run"\?/);
    await tool("set_prop", { path: "Hero", prop: "animation", value: "run" });
    expect(await tool("add_node", { parent: ".", type: "Sprite2D", name: "Icon", props: { texture: "res://assets/hero.frames.json#99" } })).toMatch(/Warning: .*no frame "99"/);
    await tool("play");
    const stepped = await tool("step", { frames: 12, watch: ["Hero.frame", "Hero.animation"] });
    expect(stepped).toMatch(/Hero.frame = 2/);
    await tool("stop");
  });
});

describe("AudioStreamPlayer through MCP", () => {
  test("step reports sounds played and finished fires at the file's length", async () => {
    await tool("write_script", {
      path: "res://scripts/Beeper.ts",
      source: `import { AudioStreamPlayer, Input } from "@loom/runtime";
export class Beeper extends AudioStreamPlayer {
  ends = 0;
  ready() { this.finished.connect(() => this.ends++); }
  physicsProcess() { if (Input.isActionJustPressed("jump")) this.play(); }
}`,
    });
    await tool("new_scene", { path: "res://scenes/Sound.scene.json", rootName: "Level", discardChanges: true });
    await tool("add_node", { parent: ".", type: "AudioStreamPlayer", name: "Beep", script: "res://scripts/Beeper.ts", props: { stream: "res://assets/beep.wav" } });
    await tool("play");
    await tool("send_input", { action: "jump" });
    const first = await tool("step", { frames: 1, watch: ["Beep.playing"] });
    expect(first).toMatch(/Sounds played: f\d+ \/Level\/Beep res:\/\/assets\/beep.wav/);
    expect(first).toContain("Beep.playing = true");
    // 0.25 s at 60 Hz: done 15 frames after it started.
    const later = await tool("step", { frames: 15, watch: ["Beep.playing", "Beep.ends"] });
    expect(later).toContain("Beep.playing = false");
    expect(later).toContain("Beep.ends = 1");
    expect(later).not.toContain("Sounds played");
    await tool("stop");
  });
});
