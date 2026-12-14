import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { audioLength } from "@loom/runtime";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { decodePng } from "../assets";
import { Bridge } from "../bridge";
import { peak, renderSfx, SFX_PRESETS, sfxPreset } from "../procedural";
import { createMcpServer } from "../tools";

let dir: string;
let bridge: Bridge;
let client: Client;
type Content = { type: string; text?: string; data?: string };
async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; images: Content[] }> {
  const r = (await client.callTool({ name, arguments: args })) as { content: Content[]; isError?: boolean };
  const text = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (r.isError) throw new Error(text);
  return { text, images: r.content.filter((c) => c.type === "image") };
}
async function toolError(name: string, args: Record<string, unknown>): Promise<string> {
  try {
    await call(name, args);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error(`expected ${name} to fail`);
}
const pixel = (file: string, x: number, y: number) => {
  const img = decodePng(readFileSync(path.join(dir, file)), file);
  return [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
};

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "loom-procedural-"));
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

describe("create_image_from_svg", () => {
  test("rasterizes SVG to a PNG and returns it", async () => {
    const r = await call("create_image_from_svg", {
      path: "res://assets/sun.png",
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="16" height="16" fill="#ff0000"/><circle cx="24" cy="8" r="6" fill="#00ff00"/></svg>',
      width: 64,
    });
    expect(r.text).toContain("Saved res://assets/sun.png (64x32 px)");
    expect(r.images).toHaveLength(1);
    expect(pixel("assets/sun.png", 10, 10)).toEqual([255, 0, 0, 255]);
    expect(pixel("assets/sun.png", 48, 16)).toEqual([0, 255, 0, 255]);
    expect(pixel("assets/sun.png", 34, 1)[3]).toBe(0);
  });

  test("explains bad input", async () => {
    expect(await toolError("create_image_from_svg", { path: "res://a.png", svg: "<div/>" })).toMatch(/needs an <svg> element/);
    expect(await toolError("create_image_from_svg", { path: "res://a.svg", svg: "<svg/>" })).toMatch(/path ending in .png/);
    expect(await toolError("create_image_from_svg", { path: "res://a.png", svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect' })).toMatch(/doesn't parse/);
  });
});

describe("create_pixel_sprite", () => {
  test("draws with a built-in palette and makes an animated strip", async () => {
    const r = await call("create_pixel_sprite", {
      path: "res://assets/blob.png",
      palette: "pico8",
      frames: [
        ["..8..", ".888.", "88788"],
        [".....", ".888.", "88788"],
      ],
      animations: { bounce: { frames: [0, 1], fps: 4 } },
    });
    expect(r.text).toContain("2 frame(s) of 5x3 px, 2 color(s)");
    expect(r.text).toContain("Saved res://assets/blob.frames.json");
    expect(pixel("assets/blob.png", 2, 0)).toEqual([255, 0, 77, 255]);
    expect(pixel("assets/blob.png", 7, 0)[3]).toBe(0);
    expect(pixel("assets/blob.png", 2, 2)).toEqual([255, 241, 232, 255]);
    const sf = JSON.parse(readFileSync(path.join(dir, "assets", "blob.frames.json"), "utf8"));
    expect(sf.grid).toEqual({ columns: 2, frameSize: [5, 3], rows: 1 });
  });

  test("custom palettes and scale", async () => {
    await call("create_pixel_sprite", { path: "res://assets/dot.png", palette: { k: "#102030" }, frames: [[".k", "k."]], scale: 3 });
    expect(decodePng(readFileSync(path.join(dir, "assets", "dot.png")), "dot").width).toBe(6);
    expect(pixel("assets/dot.png", 4, 1)).toEqual([16, 32, 48, 255]);
  });

  test("errors point at the pixel and list the palette", async () => {
    expect(await toolError("create_pixel_sprite", { path: "res://x.png", palette: "pico8", frames: [["0z"]] })).toMatch(/Frame 0, row 0, column 1: "z" isn't in the palette/);
    expect(await toolError("create_pixel_sprite", { path: "res://x.png", palette: "pico", frames: [["0"]] })).toMatch(/No palette "pico". Did you mean "pico8"\?/);
    expect(await toolError("create_pixel_sprite", { path: "res://x.png", palette: "pico8", frames: [["00", "0"]] })).toMatch(/row 1 is 1 characters wide; it must be 2/);
    expect(await toolError("create_pixel_sprite", { path: "res://x.png", palette: "pico8", frames: [["0"], ["0", "0"]] })).toMatch(/Frame 1 has 2 rows; frame 0 has 1/);
  });
});

describe("create_sound", () => {
  test("every preset is audible, deterministic and varies by seed", () => {
    for (const p of SFX_PRESETS) {
      const a = renderSfx(sfxPreset(p, 3), 3);
      expect(peak(a), p).toBeGreaterThan(0.05);
      expect(a.length / 44100, p).toBeLessThan(5);
      expect(renderSfx(sfxPreset(p, 3), 3)).toEqual(a);
    }
    expect(renderSfx(sfxPreset("laser", 1), 1)).not.toEqual(renderSfx(sfxPreset("laser", 2), 2));
  });

  test("writes a WAV the engine knows the length of", async () => {
    const text = await call("create_sound", { path: "res://assets/sfx/coin.wav", preset: "pickup", seed: 7 });
    expect(text.text).toMatch(/Saved res:\/\/assets\/sfx\/coin.wav: \d\.\d\d s, peak \d+%/);
    const len = audioLength(readFileSync(path.join(dir, "assets", "sfx", "coin.wav")));
    expect(len).toBeGreaterThan(0.05);
    expect(text.text).toContain(`${len!.toFixed(2)} s`);
  });

  test("explains bad params", async () => {
    expect(await toolError("create_sound", { path: "res://a.wav", preset: "jump", params: { frequncy: 0.5 } })).toMatch(/Unknown sound param "frequncy". Did you mean "frequency"\?/);
    expect(await toolError("create_sound", { path: "res://a.wav" })).toMatch(/Give a preset/);
    expect(await toolError("create_sound", { path: "res://a.ogg", preset: "jump" })).toMatch(/ending in .wav/);
  });
});
