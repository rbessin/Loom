import { transformSync } from "esbuild";
import { describe, expect, test } from "vitest";
import * as Loom from "@loom/runtime";
import { RapierPhysicsServer2D, type Node2D } from "@loom/runtime";
import { EditorSession, GameRunner, loadGameManifest, ScriptHost, type GameManifest } from "../index";

const compile = (src: string) =>
  transformSync(src, {
    loader: "ts",
    format: "cjs",
    target: "es2022",
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
  }).code;

const MOVER = compile(`
import { Node2D, prop } from "@loom/runtime";
export class Mover extends Node2D {
  @prop speed = 60;
  physicsProcess(delta: number) {
    this.position.x += this.speed * delta + this.getTree().rng.randf();
  }
}
`);

const createPhysics = (g: Loom.Vector2) => RapierPhysicsServer2D.create(g);

/** Builds a small level through the editor and exports it the way export_web does. */
async function exportedGame(): Promise<{ session: EditorSession; manifest: GameManifest }> {
  const session = new EditorSession({ modules: { "@loom/runtime": Loom }, createPhysics });
  session.loadScript("res://scripts/Mover.ts", MOVER);
  session.newScene("Node2D", "Level");
  session.addNode(".", "Node2D", "Box", { position: [10, 20] });
  session.attachScript("Box", "res://scripts/Mover.ts");
  session.setProp("Box", "speed", 90);
  const manifest: GameManifest = {
    format: "loom.game",
    version: 1,
    project: { ...session.project, mainScene: "res://main.scene.json" },
    scenes: { "res://main.scene.json": session.serialize() },
    scripts: { "res://scripts/Mover.ts": MOVER },
  };
  return { session, manifest };
}

describe("ScriptHost + GameRunner", () => {
  test("an exported game runs without an EditorSession, identically to play mode", async () => {
    const { session, manifest } = await exportedGame();

    const host = new ScriptHost({ modules: { "@loom/runtime": Loom } });
    expect(loadGameManifest(host, manifest)).toEqual([]);
    const runner = new GameRunner(host, { createPhysics });
    await runner.play(host.scenes.get("res://main.scene.json")!, "res://main.scene.json", true);
    runner.step(30);

    await session.play({ manual: true });
    session.step(30);

    const a = runner.tree!.currentScene!.getNode<Node2D>("Box").position;
    const b = session.gameTree!.currentScene!.getNode<Node2D>("Box").position;
    expect(a.x).toBeGreaterThan(10 + 90 * 0.4);
    expect([a.x, a.y]).toEqual([b.x, b.y]);
    expect(
      host.logger
        .getEntries()
        .some((e) => e.message.includes("Game started from res://main.scene.json (manual stepping)")),
    ).toBe(true);
  });

  test("tick only advances an unpaused, non-manual run; stop ends it", async () => {
    const { manifest } = await exportedGame();
    const host = new ScriptHost({ modules: { "@loom/runtime": Loom } });
    loadGameManifest(host, manifest);
    const runner = new GameRunner(host, { createPhysics });
    expect(runner.tick(1 / 60)).toBe(false);
    expect(() => runner.step(1)).toThrow("The game isn't running. Call play first.");
    await runner.play(host.scenes.get("res://main.scene.json")!, "main", false);
    expect(runner.tick(0.1)).toBe(true);
    expect(runner.tree!.physicsFrames).toBeGreaterThan(0);
    runner.setManual(true);
    expect(runner.tick(0.1)).toBe(false);
    expect(runner.stop()).toBe(true);
    expect(runner.isPlaying).toBe(false);
    expect(runner.stop()).toBe(false);
  });

  test("hot-swapping a script keeps the running node's state", async () => {
    const { manifest } = await exportedGame();
    const host = new ScriptHost({ modules: { "@loom/runtime": Loom } });
    loadGameManifest(host, manifest);
    const runner = new GameRunner(host, { createPhysics });
    await runner.play(host.scenes.get("res://main.scene.json")!, "main", true);
    runner.step(10);
    const box = runner.tree!.currentScene!.getNode<Node2D>("Box");
    const x = box.position.x;
    const { oldCtor } = host.loadScript("res://scripts/Mover.ts", MOVER.replace("this.speed * delta", "0"));
    expect(runner.hotSwap("res://scripts/Mover.ts", oldCtor!)).toBe(1);
    expect(box.position.x).toBe(x);
  });
});
