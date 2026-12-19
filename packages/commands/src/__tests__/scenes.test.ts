import { transformSync } from "esbuild";
import { beforeEach, describe, expect, test } from "vitest";
import * as Loom from "@loom/runtime";
import {
  RapierPhysicsServer2D,
  SCENE_FORMAT,
  SCENE_VERSION,
  type Node2D,
  type SceneFile,
} from "@loom/runtime";
import { EditorSession } from "../index";

const compile = (src: string, sourcefile: string) =>
  transformSync(src, {
    loader: "ts",
    format: "cjs",
    target: "es2022",
    sourcefile,
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
  }).code;

const scene = (nodes: SceneFile["nodes"], connections: SceneFile["connections"] = []): SceneFile => ({
  format: SCENE_FORMAT,
  version: SCENE_VERSION,
  nodes,
  connections,
});

// A prefab with a script and an internal signal connection, so instancing has to wire both.
const BULLET = scene(
  [
    { id: "b1", name: "Bullet", type: "Node2D", script: "res://scripts/Bullet.ts", groups: ["bullets"] },
    {
      id: "b2",
      name: "Life",
      type: "Timer",
      parent: "b1",
      props: { waitTime: 0.5, autostart: true, oneShot: true },
    },
  ],
  [{ from: "b2", signal: "timeout", to: "b1", method: "expire" }],
);
const BULLET_TS = `
import { Node2D } from "@loom/runtime";
export class Bullet extends Node2D {
  expire() { this.queueFree(); }
  physicsProcess(delta: number) { this.position.x += 600 * delta; }
}`;
const MAIN = scene([{ id: "m1", name: "Main", type: "Node2D", script: "res://scripts/Main.ts" }]);
const MAIN_TS = `
import { Node2D, load, randfRange } from "@loom/runtime";
const Bullet = load("res://scenes/Bullet.scene.json");
export class Main extends Node2D {
  frames = 0;
  physicsProcess() {
    this.frames++;
    if (this.frames % 10 === 0) {
      const b = Bullet.instantiate<Node2D>();
      b.position.y = randfRange(0, 100);
      this.addChild(b);
    }
    if (this.frames === 45) this.getTree().changeSceneToFile("res://scenes/Over.scene.json");
  }
}`;
const OVER = scene([{ id: "o1", name: "Over", type: "Node2D", script: "res://scripts/Over.ts" }]);
const OVER_TS = `
import { Node2D } from "@loom/runtime";
export class Over extends Node2D {
  frames = 0;
  physicsProcess() { if (++this.frames === 5) this.getTree().changeSceneToFile("res://scenes/Main.scene.json"); }
}`;

let session: EditorSession;

beforeEach(() => {
  session = new EditorSession({
    modules: { "@loom/runtime": Loom },
    createPhysics: (g) => RapierPhysicsServer2D.create(g),
  });
  session.scenes.set("res://scenes/Bullet.scene.json", BULLET);
  session.scenes.set("res://scenes/Main.scene.json", MAIN);
  session.scenes.set("res://scenes/Over.scene.json", OVER);
  session.loadScript("res://scripts/Bullet.ts", compile(BULLET_TS, "Bullet.ts"));
  session.loadScript("res://scripts/Main.ts", compile(MAIN_TS, "Main.ts"));
  session.loadScript("res://scripts/Over.ts", compile(OVER_TS, "Over.ts"));
});

describe("runtime scene loading", () => {
  test("load + instantiate spawns scripted prefabs with their connections", async () => {
    const tree = await session.play({ manual: true, scene: "res://scenes/Main.scene.json" });
    session.step(20);
    const bullets = tree.getNodesInGroup<Node2D>("bullets");
    expect(bullets.map((b) => b.getPath())).toEqual(["/Main/Bullet", "/Main/Bullet2"]);
    expect(bullets[0]!.scriptPath).toBe("res://scripts/Bullet.ts");
    expect(bullets[0]!.position.x).toBeGreaterThan(bullets[1]!.position.x);
    expect(new Set(bullets.map((b) => b.id)).size).toBe(2);
    // The saved timeout -> expire connection frees each bullet after 0.5 s (30 frames): the first one
    // (spawned at frame 10) is gone at frame 40, and the bullet spawned then reuses its free name.
    const first = bullets[0]!;
    session.step(20);
    expect(first.isInsideTree()).toBe(false);
    expect(tree.getNodesInGroup("bullets").map((b) => b.name)).toEqual(["Bullet2", "Bullet3", "Bullet"]);
    expect(session.getLogs()).not.toMatch(/\[error\]/);
  });

  test("changeSceneToFile swaps scenes at the end of the frame", async () => {
    const tree = await session.play({ manual: true, scene: "res://scenes/Main.scene.json" });
    session.step(45);
    expect(tree.currentScene!.name).toBe("Over");
    expect(tree.getNodesInGroup("bullets")).toEqual([]);
    expect(session.getLogs()).toMatch(/Scene changed: \/Main -> res:\/\/scenes\/Over.scene.json/);
    session.step(5);
    expect(tree.currentScene!.name).toBe("Main");
    expect((tree.currentScene as unknown as { frames: number }).frames).toBe(0);
  });

  test("reloadCurrentScene restarts the played (unsaved) scene", async () => {
    session.openScene("res://scenes/Over.scene.json", OVER);
    session.newScene("Node2D", "Level");
    const tree = await session.play({ manual: true });
    (tree.currentScene as Node2D).position.x = 99;
    tree.reloadCurrentScene();
    expect((tree.currentScene as Node2D).position.x).toBe(99); // deferred to the end of the frame
    session.step(1);
    expect((tree.currentScene as Node2D).position.x).toBe(0);
    expect(tree.currentScene!.getPath()).toBe("/Level");
  });

  test("same seed and inputs give the same spawns", async () => {
    const run = async () => {
      const tree = await session.play({ manual: true, scene: "res://scenes/Main.scene.json" });
      session.step(40);
      return tree.getNodesInGroup<Node2D>("bullets").map((b) => `${b.name}@${b.position.toString()}`);
    };
    const a = await run();
    const b = await run();
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  test("errors name the missing scene and what exists", async () => {
    const tree = await session.play({ manual: true, scene: "res://scenes/Over.scene.json" });
    expect(() => tree.changeSceneToFile("res://scenes/Bulet.scene.json")).toThrow(
      /Did you mean "res:\/\/scenes\/Bullet.scene.json"/,
    );
    expect(() => Loom.load("res://assets/player.png")).toThrow(/only scene files/);
    session.stopGame();
    // Outside a running game, load() is lazy and instantiate() explains why it can't run.
    const packed = Loom.load("res://scenes/Bullet.scene.json");
    expect(() => packed.instantiate()).toThrow(/needs a running game/);
    session.newScene("Node2D", "Level");
    const t2 = await session.play({ manual: true });
    expect(() => t2.reloadCurrentScene()).not.toThrow();
  });
});
