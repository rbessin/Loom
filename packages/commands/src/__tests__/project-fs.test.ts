import { describe, expect, test } from "vitest";
import { stableStringify } from "@loom/runtime";
import {
  describeExport,
  exportGame,
  isIgnoredEntry,
  isScriptPath,
  loadScriptsInOrder,
  type ExportTarget,
  type GameManifest,
  type PlayerFiles,
  type ProjectFs,
  type ScriptCompiler,
} from "../index";

const SCENE = stableStringify({
  format: "loom.scene",
  version: 1,
  nodes: [{ id: "a", name: "Main", type: "Node2D" }],
  connections: [],
});

function memFs(files: Record<string, string>): ProjectFs {
  const enc = new TextEncoder();
  return {
    files: async () =>
      Object.keys(files)
        .sort()
        .map((p) => ({ path: p, size: enc.encode(files[p]!).length })),
    readText: async (p) => files[p]!,
    readBytes: async (p) => enc.encode(files[p]!),
  };
}

const player: PlayerFiles = {
  list: async () => ["assets/game.js", "game.html"],
  read: async (rel) => new TextEncoder().encode(rel),
};

function memTarget(): ExportTarget & { out: Map<string, string>; cleared: number } {
  const t = {
    out: new Map<string, string>(),
    cleared: 0,
    clear: async () => {
      t.cleared++;
      t.out.clear();
    },
    write: async (rel: string, data: Uint8Array | string) => {
      t.out.set(rel, typeof data === "string" ? data : new TextDecoder().decode(data));
    },
  };
  return t;
}

const compile: ScriptCompiler = async (p, src) => {
  if (src.includes("syntax error")) throw new Error('1:5: Expected ";"');
  return `/* ${p} */`;
};

const project = (extra: Record<string, string> = {}) =>
  memFs({
    "res://loom.project.json": JSON.stringify({ name: "Demo", mainScene: "res://scenes/Main.scene.json" }),
    "res://scenes/Main.scene.json": SCENE,
    "res://scripts/Player.ts": "export class Player {}",
    "res://scripts/types.d.ts": "declare const x: number;",
    "res://assets/hero.png": "PNG",
    "res://README.md": "# notes",
    ...extra,
  });

describe("exportGame", () => {
  test("writes the player, game.json and only asset files", async () => {
    const out = memTarget();
    const r = await exportGame(project(), compile, player, out);
    expect([...out.out.keys()].sort()).toEqual([
      "assets/game.js",
      "game.json",
      "index.html",
      "res/assets/hero.png",
    ]);
    const manifest = JSON.parse(out.out.get("game.json")!) as GameManifest;
    expect(Object.keys(manifest.scenes)).toEqual(["res://scenes/Main.scene.json"]);
    expect(manifest.scripts).toEqual({ "res://scripts/Player.ts": "/* res://scripts/Player.ts */" });
    expect(r).toMatchObject({ scenes: 1, scripts: 1, assets: 1 });
    expect(describeExport(r, "out/", "res://scenes/Main.scene.json")).toContain(
      "res://scenes/Main.scene.json has unsaved changes",
    );
  });

  test("refuses before touching the output when something is wrong", async () => {
    const out = memTarget();
    await expect(
      exportGame(project({ "res://scripts/Bad.ts": "syntax error" }), compile, player, out),
    ).rejects.toThrow("Can't export because scripts don't compile:\nres://scripts/Bad.ts: 1:5");
    await expect(
      exportGame(project({ "res://loom.project.json": "{}" }), compile, player, out),
    ).rejects.toThrow("The project has no main scene.");
    await expect(
      exportGame(
        project({ "res://loom.project.json": JSON.stringify({ mainScene: "res://scenes/Mian.scene.json" }) }),
        compile,
        player,
        out,
      ),
    ).rejects.toThrow(
      "The main scene res://scenes/Mian.scene.json doesn't exist. Point mainScene at one of: res://scenes/Main.scene.json.",
    );
    await expect(
      exportGame(project(), compile, { list: async () => [], read: player.read }, out),
    ).rejects.toThrow("standalone player isn't built");
    expect(out.cleared).toBe(0);
  });
});

describe("project rules", () => {
  test("ignored entries and scripts", () => {
    expect(isIgnoredEntry("export", true, true)).toBe(true);
    expect(isIgnoredEntry("export", true, false)).toBe(false);
    expect(isIgnoredEntry("node_modules", true, false)).toBe(true);
    expect(isIgnoredEntry(".gitignore", false, true)).toBe(false);
    expect(isIgnoredEntry(".env", false, true)).toBe(true);
    expect(isScriptPath("res://scripts/A.ts")).toBe(true);
    expect(isScriptPath("res://scripts/A.d.ts")).toBe(false);
    expect(isScriptPath("res://scripts/test/A.ts")).toBe(false);
  });

  test("loadScriptsInOrder retries until imports resolve, and reports what never loads", async () => {
    const loaded = new Set<string>();
    const deps: Record<string, string> = { A: "B", B: "C", C: "", X: "missing" };
    const errors = await loadScriptsInOrder(["A", "B", "C", "X"], (p) => {
      if (deps[p] && !loaded.has(deps[p])) throw new Error(`needs ${deps[p]}`);
      loaded.add(p);
    });
    expect([...loaded]).toEqual(["C", "B", "A"]);
    expect([...errors]).toEqual([["X", "needs missing"]]);
  });
});
