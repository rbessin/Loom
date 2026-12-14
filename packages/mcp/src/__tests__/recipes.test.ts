import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { Bridge } from "../bridge";
import { DOCS_DIR } from "../reference";
import { createMcpServer } from "../tools";
import { fakeAssetFetcher } from "./fakeAssets";

/**
 * Runs the recipes in docs/recipes the way an agent would: every ```ts block that starts with
 * `// res://...` is written with write_script, and every ```mcp block is sent as tool calls
 * (one `tool_name {json}` per entry). Each test then checks the behavior the recipe promises.
 */

interface Recipe {
  scripts: Map<string, string>;
  /** One entry per ```mcp block, each a list of tool calls. */
  blocks: { tool: string; args: Record<string, unknown> }[][];
}

function parseRecipe(file: string): Recipe {
  return parseMarkdown(readFileSync(path.join(DOCS_DIR, "recipes", file), "utf8"));
}

function parseMarkdown(md: string): Recipe {
  const scripts = new Map<string, string>();
  const blocks: Recipe["blocks"] = [];
  for (const m of md.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)) {
    const [, lang, body] = m as unknown as [string, string, string];
    if (lang === "ts") {
      const first = /^\/\/ (res:\/\/\S+\.ts)\b.*\n/.exec(body);
      if (first) scripts.set(first[1]!, body);
    } else if (lang === "mcp") {
      const calls: Recipe["blocks"][number] = [];
      for (const line of body.split("\n")) {
        if (/^[a-z_]+(\s|$)/.test(line)) {
          const sp = line.indexOf(" ");
          calls.push({ tool: sp < 0 ? line : line.slice(0, sp), args: {} });
          if (sp >= 0) (calls.at(-1) as { json?: string }).json = line.slice(sp + 1);
        } else if (line.trim() && calls.length) {
          const last = calls.at(-1) as { json?: string };
          last.json = (last.json ?? "") + "\n" + line;
        }
      }
      for (const c of calls as ({ json?: string } & (typeof calls)[number])[]) {
        if (c.json?.trim()) c.args = JSON.parse(c.json) as Record<string, unknown>;
        delete c.json;
      }
      blocks.push(calls);
    }
  }
  return { scripts, blocks };
}

let dir: string;
let bridge: Bridge;
let client: Client;

async function tool(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const r = (await client.callTool({ name, arguments: args })) as { content: { type: string; text?: string }[]; isError?: boolean };
  const text = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (r.isError) throw new Error(`${name} ${JSON.stringify(args)} failed:\n${text}`);
  return text;
}

/** Writes the recipe's scripts (failing on type errors) and runs its mcp blocks (all, or the given ones). */
async function runRecipe(file: string, blockIndexes?: number[]): Promise<void> {
  const r = parseRecipe(file);
  for (const [p, source] of r.scripts) {
    const out = await tool("write_script", { path: p, source });
    expect(out, `${file}: ${p}`).toContain("Type check: OK");
  }
  const blocks = blockIndexes ? blockIndexes.map((i) => r.blocks[i]!) : r.blocks;
  for (const calls of blocks) for (const c of calls) await tool(c.tool, c.args);
}

/** Steps and returns the watched values, e.g. {"Player.isOnFloor": true}. */
async function stepWatch(frames: number, watch: string[]): Promise<Record<string, unknown>> {
  const out = await tool("step", { frames, watch });
  const values: Record<string, unknown> = {};
  for (const w of watch) {
    const line = out.split("\n").find((l) => l.trimStart().startsWith(w));
    if (!line) throw new Error(`step output has no line for ${w}:\n${out}`);
    const raw = line.trimStart().slice(w.length).replace(/^[\s:=]+/, "").trim();
    try {
      values[w] = JSON.parse(raw);
    } catch {
      values[w] = raw;
    }
  }
  return values;
}

async function gameNode(p: string): Promise<{ globalPosition: [number, number]; [k: string]: unknown }> {
  return JSON.parse(await tool("get_node", { path: p, source: "game" })) as { globalPosition: [number, number] };
}

async function gameTree(): Promise<string> {
  return tool("get_tree", { source: "game" });
}

// Each test gets a fresh project, like an agent starting a new game.
beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "loom-recipes-"));
  bridge = new Bridge({ projectDir: dir, serve: false, watch: false, assetFetcher: fakeAssetFetcher() });
  const server = createMcpServer(bridge);
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "recipes", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  await bridge.whenReady();
});

afterEach(async () => {
  await client.close();
  await bridge.close();
  rmSync(dir, { recursive: true, force: true });
});

test("every recipe with runnable blocks has a test here", () => {
  const files = readdirSync(path.join(DOCS_DIR, "recipes")).filter((f) => f.endsWith(".md"));
  const runnable = files.filter((f) => parseRecipe(f).blocks.length > 0);
  // Tests below are named "<recipe file without .md>: what it checks".
  const tested = new Set([...readFileSync(fileURLToPath(import.meta.url), "utf8").matchAll(/^ {2}test\("([\w-]+):/gm)].map((m) => `${m[1]}.md`));
  expect(runnable.filter((f) => !tested.has(f)), "Recipes without a test case here").toEqual([]);
  expect(runnable.length).toBeGreaterThanOrEqual(5);
});

test("scripts in the guides and the Claude skill compile and type-check", async () => {
  const sources = [
    ...readdirSync(path.join(DOCS_DIR, "guide")).map((f) => path.join(DOCS_DIR, "guide", f)),
    path.join(DOCS_DIR, "..", ".claude", "skills", "loom", "SKILL.md"),
  ];
  let checked = 0;
  for (const file of sources) {
    for (const [p, source] of parseMarkdown(readFileSync(file, "utf8")).scripts) {
      expect(await tool("write_script", { path: p, source }), `${path.basename(file)}: ${p}`).toContain("Type check: OK");
      checked++;
    }
  }
  expect(checked).toBeGreaterThanOrEqual(2);
});

describe("docs/recipes", () => {
  test("save-load: first run has no save, a staged save loads, checkpoints and high scores save", async () => {
    await runRecipe("save-load.md");
    await tool("user_data", { action: "clear" });
    await tool("play");
    await tool("step", { frames: 1 });
    expect(await tool("get_logs")).toContain("no save yet");
    await tool("stop");
    await tool("user_data", { action: "write", path: "user://save.json", content: '{"version": 1, "level": 3, "checkpoint": [640, 200], "highScore": 900}' });
    await tool("play");
    const w = await stepWatch(1, [".level", ".highScore"]);
    expect(w).toEqual({ ".level": 3, ".highScore": 900 });
    await tool("stop");
    // A script calling addPoints past the high score saves it.
    await tool("write_script", {
      path: "res://scripts/Scorer.ts",
      source: `import { Node2D, Vector2 } from "@loom/runtime";\nimport type { Progress } from "./Progress";\nexport class Scorer extends Node2D {\n  ready() { const p = this.getParent() as Progress; p.addPoints(1000); p.reachCheckpoint(new Vector2(10, 20), 4); }\n}\n`,
    });
    await tool("add_node", { parent: ".", type: "Node2D", name: "Scorer", script: "res://scripts/Scorer.ts" });
    await tool("play");
    await tool("step", { frames: 1 });
    await tool("stop");
    expect(JSON.parse(await tool("user_data", { action: "read", path: "user://save.json" }))).toEqual({ version: 1, level: 4, checkpoint: [10, 20], highScore: 1000 });
  });

  test("bouncing-ball: the ball breaks bricks and stays in the box, the crate reports contacts", async () => {
    await runRecipe("bouncing-ball.md");
    await tool("play");
    const w = await stepWatch(600, ["Ball.score", "Crate.hits"]);
    expect(w["Ball.score"]).toBeGreaterThanOrEqual(1);
    expect(w["Crate.hits"]).toBeGreaterThanOrEqual(1);
    expect(await tool("get_logs")).toContain("thud: Bottom");
    const tree = await gameTree();
    expect(["Brick1", "Brick2", "Brick3"].filter((b) => tree.includes(b)).length).toBe(3 - (w["Ball.score"] as number));
    const [x, y] = (await gameNode("Ball")).globalPosition;
    expect(x).toBeGreaterThan(20);
    expect(x).toBeLessThan(1132);
    expect(y).toBeGreaterThan(20);
    expect(y).toBeLessThan(628);
  });

  test("character-movement: platformer runs and jumps", async () => {
    await runRecipe("character-movement.md", [0]);
    await tool("play");
    expect((await stepWatch(40, ["Player.isOnFloor"]))["Player.isOnFloor"]).toBe(true);
    const x0 = (await gameNode("Player")).globalPosition[0];
    await tool("send_input", { action: "move_right" });
    await tool("step", { frames: 30 });
    expect((await gameNode("Player")).globalPosition[0]).toBeGreaterThan(x0 + 50);
    await tool("send_input", { action: "move_right", pressed: false });
    await tool("send_input", { action: "jump" });
    const y0 = (await gameNode("Player")).globalPosition[1];
    await tool("step", { frames: 10 });
    expect((await gameNode("Player")).globalPosition[1]).toBeLessThan(y0 - 30);
    await tool("send_input", { action: "jump", pressed: false });
    expect((await stepWatch(90, ["Player.isOnFloor"]))["Player.isOnFloor"]).toBe(true);
  });

  test("character-movement: top-down moves diagonally", async () => {
    await runRecipe("character-movement.md", [1]);
    await tool("play");
    const [x0, y0] = (await gameNode("Hero")).globalPosition;
    await tool("send_input", { action: "move_right" });
    await tool("send_input", { action: "move_down" });
    await tool("step", { frames: 30 });
    const [x1, y1] = (await gameNode("Hero")).globalPosition;
    expect(x1 - x0).toBeGreaterThan(50);
    expect(y1 - y0).toBeGreaterThan(50);
  });

  test("stomp: landing on an enemy removes it, walking into one respawns the player", async () => {
    await runRecipe("stomp.md");
    await tool("play");
    await tool("step", { frames: 20 });
    const [ex] = (await gameNode("Enemy")).globalPosition;
    await tool("set_prop", { path: "Player", prop: "globalPosition", value: [ex, 450], source: "game" });
    const w = await stepWatch(40, ["/Level.deaths"]);
    expect(w["/Level.deaths"]).toBe(0);
    expect(await gameTree()).not.toContain("Enemy");
    expect((await gameNode("Player")).globalPosition[1]).toBeLessThan(560);
    await tool("stop");

    await tool("play");
    // The enemy walks left from x=700 toward the player at x=200.
    const w2 = await stepWatch(600, ["/Level.deaths"]);
    expect(w2["/Level.deaths"]).toBeGreaterThanOrEqual(1);
    expect(await tool("get_logs")).toContain("player died: enemy");
  });

  test("moving-platforms: the player rides the platform and the conveyor", async () => {
    await runRecipe("moving-platforms.md");
    await tool("play");
    expect((await stepWatch(30, ["Player.isOnFloor"]))["Player.isOnFloor"]).toBe(true);
    const p0 = (await gameNode("Player")).globalPosition[0];
    const r0 = (await gameNode("Rider")).globalPosition[0];
    await tool("step", { frames: 60 });
    const p1 = (await gameNode("Player")).globalPosition[0];
    const plat = (await gameNode("Platform")).globalPosition[0];
    expect(p1 - p0).toBeGreaterThan(40);
    expect(Math.abs(p1 - plat)).toBeLessThan(20);
    expect((await gameNode("Rider")).globalPosition[0] - r0).toBeGreaterThan(60);
  });

  test("hud: collecting coins updates the score label", async () => {
    await runRecipe("hud.md");
    await tool("play");
    expect((await stepWatch(5, ["Hud/Score.text"]))["Hud/Score.text"]).toBe("Score: 1");
    await tool("set_prop", { path: "Player", prop: "globalPosition", value: [600, 300], source: "game" });
    expect((await stepWatch(5, ["Hud/Score.text"]))["Hud/Score.text"]).toBe("Score: 6");
  });

  test("library-art: imported animations drive the player's sprite", async () => {
    await runRecipe("library-art.md", [0, 1, 2]);
    const credits = readFileSync(path.join(dir, "CREDITS.md"), "utf8");
    expect(credits).toContain("New Platformer Pack by Kenney");
    const r = parseRecipe("library-art.md");
    for (const calls of r.blocks.slice(3, 4)) for (const c of calls) await tool(c.tool, c.args);
    await tool("play");
    const landed = await stepWatch(30, ["Player.isOnFloor", "Player/Sprite.animation"]);
    expect(landed).toEqual({ "Player.isOnFloor": true, "Player/Sprite.animation": "idle" });
    await tool("send_input", { action: "move_left" });
    const walking = await stepWatch(10, ["Player/Sprite.animation", "Player/Sprite.flipH", "Slime.frame"]);
    expect(walking).toEqual({ "Player/Sprite.animation": "walk", "Player/Sprite.flipH": true, "Slime.frame": 0 });
    await tool("send_input", { action: "move_left", pressed: false });
    await tool("send_input", { action: "jump" });
    expect((await stepWatch(5, ["Player/Sprite.animation"]))["Player/Sprite.animation"]).toBe("jump");
    expect(((await stepWatch(10, ["Slime.frame"])) as Record<string, number>)["Slime.frame"]).toBe(1);
  });

  test("scene-instancing: instances keep overrides and the spawner drops crates", async () => {
    await runRecipe("scene-instancing.md");
    const tree = await tool("get_tree");
    expect(tree).toContain("RedCoin (instance res://scenes/Coin.scene.json)");
    const scene = readFileSync(path.join(dir, "scenes", "Coins.scene.json"), "utf8");
    expect(scene).toContain('"#ef5350');
    await tool("play");
    await tool("step", { frames: 100 });
    const crates = (t: string) => (t.match(/Crate\d* \(instance res:\/\/scenes\/Crate\.scene\.json\)/g) ?? []).length;
    expect(crates(await gameTree())).toBeGreaterThanOrEqual(3);
    // Restart: ui_accept reloads the scene, so the spawned crates are gone.
    await tool("send_input", { action: "ui_accept" });
    await tool("step", { frames: 1 });
    await tool("send_input", { action: "ui_accept", pressed: false });
    expect(crates(await gameTree())).toBe(0);
    expect(await tool("get_logs")).toMatch(/Scene changed: \/Level -> res:\/\/scenes\/Coins\.scene\.json/);
    await tool("step", { frames: 31 });
    expect(crates(await gameTree())).toBe(1);
  });

  test("tweens: the piece slides one tile per press and the gem pulses", async () => {
    await runRecipe("tweens.md");
    const after = await stepWatch(1, ["Piece.position", "Piece.moving"]);
    expect(after["Piece.position"]).toEqual([160, 96]);
    expect(after["Piece.moving"]).toBe(false);
    // The gem loops forever: at 0.4 s it's at full size, at 0.8 s it's back.
    await tool("stop");
    await tool("play");
    expect((await stepWatch(24, ["Gem.scale"]))["Gem.scale"]).toEqual([1.3, 1.3]);
    expect((await stepWatch(24, ["Gem.scale"]))["Gem.scale"]).toEqual([1, 1]);
  });

  test("mouse-and-buttons: clicking the button and dragging the card over MCP", async () => {
    await runRecipe("mouse-and-buttons.md");
    expect((await stepWatch(1, ["Hud/Status.text"]))["Hud/Status.text"]).toBe("Deals: 1");
    expect((await gameNode("Card")).globalPosition).toEqual([700, 250]);
    // A click beside the button does nothing; replies say how long to step.
    expect(await tool("send_input", { pointer: "click", at: [100, 600], space: "screen" })).toBe(
      "Clicked left at screen (100, 600) (press on the next frame, release on the one after). Step at least 2 frames to apply it.",
    );
    expect((await stepWatch(2, ["Hud/Status.text"]))["Hud/Status.text"]).toBe("Deals: 1");
    await expect(tool("send_input", { pointer: "click", at: "Hud/Dael" })).rejects.toThrow(/Did you mean "Hud\/Deal"\?/);
    await expect(tool("send_input", { pointer: "drag", at: "Card" })).rejects.toThrow(/A drag needs "to"/);
    await expect(tool("send_input", { pointer: "click", at: "Hud" })).rejects.toThrow(/Hud is a CanvasLayer, which has no position/);
    await expect(tool("send_input", {})).rejects.toThrow(/needs either action .* or pointer/);
  });
});

describe("docs/tutorial", () => {
  test("first-game: the player runs, reaches the platforms and collects every coin", async () => {
    const t = parseMarkdown(readFileSync(path.join(DOCS_DIR, "tutorial", "first-game.md"), "utf8"));
    expect([...t.scripts.keys()].sort()).toEqual(["res://scripts/Coin.ts", "res://scripts/Level.ts", "res://scripts/Player.ts"]);
    for (const [p, source] of t.scripts) expect(await tool("write_script", { path: p, source }), p).toContain("Type check: OK");
    for (const calls of t.blocks) for (const c of calls) await tool(c.tool, c.args);

    await tool("play");
    const start = await stepWatch(30, ["Player.isOnFloor", "Hud/Score.text"]);
    expect(start).toEqual({ "Player.isOnFloor": true, "Hud/Score.text": "Coins left: 4" });

    // Run right and jump from the floor onto Platform1 (x 300..500, top at y=500).
    await tool("set_prop", { path: "Player", prop: "globalPosition", value: [230, 578], source: "game" });
    await tool("step", { frames: 5 });
    await tool("send_input", { action: "move_right" });
    await tool("send_input", { action: "jump" });
    await tool("step", { frames: 25 });
    await tool("send_input", { action: "move_right", pressed: false });
    await tool("send_input", { action: "jump", pressed: false });
    expect((await stepWatch(60, ["Player.isOnFloor"]))["Player.isOnFloor"]).toBe(true);
    expect((await gameNode("Player")).globalPosition[1]).toBeLessThan(500);
    // Walk into the coin above Platform1.
    await tool("send_input", { action: "move_right" });
    await tool("step", { frames: 15 });
    await tool("send_input", { action: "move_right", pressed: false });
    expect((await stepWatch(1, ["Hud/Score.text"]))["Hud/Score.text"]).toBe("Coins left: 3");

    for (const [x, y] of [[750, 380], [1000, 570], [300, 570]]) {
      await tool("set_prop", { path: "Player", prop: "globalPosition", value: [x, y], source: "game" });
      await tool("step", { frames: 3 });
    }
    expect((await stepWatch(1, ["Hud/Score.text"]))["Hud/Score.text"]).toBe("You win!");
    expect(await gameTree()).not.toContain("Coin");
  });
});
