import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { decodePng } from "../assets";
import { Bridge } from "../bridge";
import { AssetLibrary } from "../library";
import { createMcpServer } from "../tools";
import { fakeAssetFetcher } from "./fakeAssets";

const fakeFetcher = fakeAssetFetcher();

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

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "loom-library-"));
  bridge = new Bridge({ projectDir: dir, serve: false, watch: false, assetFetcher: fakeFetcher });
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

describe("the curated index", () => {
  test("every pack has files, a style and CC0 source pinned to a commit", () => {
    const lib = new AssetLibrary(fakeFetcher);
    expect(lib.index.source.license).toMatch(/CC0/);
    expect(lib.index.source.baseUrl).toContain(lib.index.source.commit);
    expect(lib.packs.length).toBeGreaterThan(25);
    for (const p of lib.packs) {
      expect(p.files.length, p.id).toBeGreaterThan(0);
      expect(["pixel", "vector", "sketch"]).toContain(p.style);
      // Duplicated resolutions are left out.
      expect(p.files.some(([rel]) => /(^|\/)(Double|Retina)\//.test(rel)), p.id).toBe(false);
    }
  });

  test("search ranks file names, groups series and honors style", () => {
    const lib = new AssetLibrary(fakeFetcher);
    const walk = lib.search({ query: "player walk", limit: 5 });
    expect(walk[0]!.frames.length).toBeGreaterThan(1);
    expect(walk.every((h) => /walk/i.test(h.id))).toBe(true);
    expect(lib.search({ query: "coin", style: "pixel" }).every((h) => h.pack.style === "pixel")).toBe(true);
    expect(lib.search({ query: "spaceship" }).some((h) => h.pack.id.startsWith("space") || h.pack.id === "simple-space")).toBe(true);
    expect(lib.search({ query: "coin" })).toEqual(lib.search({ query: "coin" }));
  });
});

describe("search_assets", () => {
  test("lists packs without a query", async () => {
    const r = await call("search_assets");
    expect(r.text).toMatch(/asset packs from Kenney .*CC0/);
    expect(r.text).toContain("- pixel-platformer (pixel,");
    expect(r.images).toHaveLength(0);
  });

  test("returns numbered results and a contact sheet", async () => {
    const r = await call("search_assets", { query: "coin", style: "vector", limit: 4 });
    expect(r.text).toMatch(/^4 result\(s\), numbered in the image:\n1\. [a-z0-9-]+:\S+\.png \(\d+x\d+, vector\)/);
    const sheet = decodePng(Buffer.from(r.images[0]!.data!, "base64"), "sheet");
    expect(sheet.width).toBe(4 * 100 + 4);
  });

  test("explains unknown packs and empty results", async () => {
    expect(await toolError("search_assets", { pack: "pixel-platfomer" })).toMatch(/No asset pack "pixel-platfomer". Did you mean "pixel-platformer"\?/);
    expect((await call("search_assets", { query: "zzqqxx" })).text).toMatch(/Nothing matches "zzqqxx"/);
  });
});

describe("import_asset", () => {
  test("copies files and credits the pack", async () => {
    const id = "new-platformer-pack:Sprites/Tiles/coin_gold.png";
    const r = await call("import_asset", { ids: [id] });
    expect(r.text).toContain('res://assets/new-platformer-pack/coin_gold.png (64x64): Sprite2D texture "res://assets/new-platformer-pack/coin_gold.png"');
    expect(decodePng(readFileSync(path.join(dir, "assets", "new-platformer-pack", "coin_gold.png")), "coin").width).toBe(64);
    expect(readFileSync(path.join(dir, "CREDITS.md"), "utf8")).toContain("- New Platformer Pack by Kenney (www.kenney.nl), CC0 1.0");
    await call("import_asset", { ids: [id] });
    expect(readFileSync(path.join(dir, "CREDITS.md"), "utf8").match(/New Platformer Pack/g)).toHaveLength(1);
  });

  test("packs animation frames into a sheet with a SpriteFrames file", async () => {
    const walk = ["new-platformer-pack:Sprites/Characters/character_beige_walk_a.png", "new-platformer-pack:Sprites/Characters/character_beige_walk_b.png"];
    const r = await call("import_asset", { name: "player", animations: { walk: { frames: walk, fps: 10 }, idle: ["new-platformer-pack:Sprites/Characters/character_beige_idle.png"] } });
    expect(r.text).toContain("Saved res://assets/new-platformer-pack/player.frames.json");
    const sf = JSON.parse(readFileSync(path.join(dir, "assets", "new-platformer-pack", "player.frames.json"), "utf8"));
    expect(sf.animations.walk).toEqual({ frames: ["character_beige_walk_a", "character_beige_walk_b"], fps: 10, loop: true });
    expect(sf.frames.character_beige_idle).toEqual([256, 0, 128, 128]);
    const sheet = decodePng(readFileSync(path.join(dir, "assets", "new-platformer-pack", "player.png")), "sheet");
    expect([sheet.width, sheet.height]).toEqual([384, 128]);
    // The SpriteFrames file is live: an AnimatedSprite2D can use it right away.
    await call("new_scene", { path: "res://scenes/Lib.scene.json", rootName: "Level" });
    const added = await call("add_node", { parent: ".", type: "AnimatedSprite2D", props: { spriteFrames: "res://assets/new-platformer-pack/player.frames.json", animation: "walk" } });
    expect(added.text).not.toContain("Warning");
  });

  test("explains bad ids and missing names", async () => {
    expect(await toolError("import_asset", { ids: ["coin_gold.png"] })).toMatch(/look like "pack-id:Folder\/file.png"/);
    expect(await toolError("import_asset", { ids: ["new-platformer-pack:Sprites/Tiles/coin_gld.png"] })).toMatch(/has no "Sprites\/Tiles\/coin_gld.png". Did you mean "Sprites\/Tiles\/coin_gold.png"\?/);
    expect(await toolError("import_asset", { animations: { walk: ["new-platformer-pack:Sprites/Tiles/coin_gold.png"] } })).toMatch(/give name/);
    expect(await toolError("import_asset", {})).toMatch(/Give ids/);
  });
});
