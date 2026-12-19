import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Loom from "@loom/runtime";
import { initRapier, RapierPhysicsServer2D, stableStringify } from "@loom/runtime";
import { EditorSession, loadGameManifest, type GameManifest } from "@loom/commands";
import { beforeAll, describe, expect, test } from "vitest";
import { exportWeb } from "../export";
import { Project } from "../project";

const SCENE = {
  format: "loom.scene",
  version: 1,
  nodes: [
    { id: "a", name: "Main", type: "Node2D" },
    { id: "b", name: "Spin", type: "Node2D", parent: "a", script: "res://scripts/Spin.ts" },
    { id: "c", name: "Coin", type: "AnimatedSprite2D", parent: "a", props: { spriteFrames: "res://assets/coin.frames.json", animation: "spin", autoplay: "spin" } },
  ],
  connections: [],
};
const SPIN = `import { Node2D, prop } from "@loom/runtime";
export class Spin extends Node2D {
  @prop speed = 2;
  process(delta: number) { this.rotation += this.speed * delta; }
}`;

let root: string;
let gameDir: string;

beforeAll(async () => {
  await initRapier();
  root = mkdtempSync(path.join(tmpdir(), "loom-export-test-"));
  gameDir = mkdtempSync(path.join(tmpdir(), "loom-game-player-"));
  writeFileSync(path.join(gameDir, "game.html"), "<!doctype html>");
  mkdirSync(path.join(gameDir, "assets"));
  writeFileSync(path.join(gameDir, "assets", "game.js"), "");
});

function makeProject(): Project {
  const p = new Project(root);
  p.write("res://scenes/Main.scene.json", stableStringify(SCENE));
  p.write("res://scripts/Spin.ts", SPIN);
  p.write("res://assets/dot.png", new Uint8Array([1, 2, 3]));
  p.write(
    "res://assets/coin.frames.json",
    stableStringify({ format: "loom.spriteframes", version: 1, image: "res://assets/dot.png", grid: { frameSize: [1, 1], columns: 3, rows: 1 }, animations: { spin: { frames: [0, 1, 2], fps: 4, loop: true } } }),
  );
  p.write("res://README.md", "notes");
  p.write("res://assets/song.mp3", new Uint8Array([0xff, 0xfb, 0x90, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  const cfg = JSON.parse(p.read("res://loom.project.json"));
  cfg.mainScene = "res://scenes/Main.scene.json";
  p.write("res://loom.project.json", stableStringify(cfg));
  return p;
}

describe("exportWeb", () => {
  test("writes the player, game.json and assets, and the manifest runs", async () => {
    const r = await exportWeb(makeProject(), gameDir);
    expect(r.outDir).toBe(path.join(root, "export", "web"));
    expect(existsSync(path.join(r.outDir, "index.html"))).toBe(true);
    expect(existsSync(path.join(r.outDir, "assets", "game.js"))).toBe(true);
    expect(existsSync(path.join(r.outDir, "res", "assets", "dot.png"))).toBe(true);
    expect(existsSync(path.join(r.outDir, "res", "README.md"))).toBe(false);
    expect(existsSync(path.join(r.outDir, "res", "scripts", "Spin.ts"))).toBe(false);
    const manifest = JSON.parse(readFileSync(path.join(r.outDir, "game.json"), "utf8")) as GameManifest;
    expect(Object.keys(manifest.scripts)).toEqual(["res://scripts/Spin.ts"]);
    expect(Object.keys(manifest.resources ?? {})).toEqual(["res://assets/coin.frames.json"]);
    expect(manifest.audio).toEqual({ "res://assets/song.mp3": null });
    expect(existsSync(path.join(r.outDir, "res", "assets", "song.mp3"))).toBe(true);
    expect(existsSync(path.join(r.outDir, "res", "assets", "coin.frames.json"))).toBe(false);

    const session = new EditorSession({ modules: { "@loom/runtime": Loom }, createPhysics: (g) => RapierPhysicsServer2D.create(g) });
    expect(loadGameManifest(session.host, manifest)).toEqual([]);
    const tree = await session.play({ scene: session.project.mainScene!, manual: true });
    tree.step(30);
    const spin = tree.currentScene!.getNode("Spin") as Loom.Node2D;
    expect(spin.rotation).toBeGreaterThan(0.5);
    expect((tree.currentScene!.getNode("Coin") as Loom.AnimatedSprite2D).frame).toBe(2);
  });

  test("the export folder isn't part of the project", () => {
    const p = new Project(root);
    expect(p.list().some((f) => f.path.startsWith("res://export/"))).toBe(false);
  });

  test("refuses when a script doesn't compile", async () => {
    const p = makeProject();
    p.write("res://scripts/Broken.ts", "export class Broken extends {");
    await expect(exportWeb(p, gameDir)).rejects.toThrow(/Broken\.ts.*\d+:\d+/s);
  });

  test("refuses to write into the project's own files", async () => {
    await expect(exportWeb(makeProject(), gameDir, path.join(root, "scenes"))).rejects.toThrow(/export\//);
  });
});
