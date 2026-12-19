import { transformSync } from "esbuild";
import { beforeAll, describe, expect, test } from "vitest";
import * as Loom from "../index";
import {
  NodeRegistry,
  registerBuiltins,
  instantiateScene,
  serializeScene,
  parseSceneFile,
  stableStringify,
  loadScriptModule,
  SceneTree,
  RapierPhysicsServer2D,
  InputMap,
  InputState,
  Vector2,
  type SceneFile,
  type Node2D,
  type CharacterBody2D,
} from "../index";

const compile = (src: string) =>
  transformSync(src, { loader: "ts", format: "cjs", target: "es2022", tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } } }).code;

const PLAYER_TS = `
import { CharacterBody2D, Area2D, Node2D, Input, prop, signal } from "@loom/runtime";

export class Player extends CharacterBody2D {
  @prop speed = 200;
  @prop({ min: 0, max: 2000 }) jumpVelocity = 400;
  @prop gravity = 980;

  died = signal<[cause: string]>();

  ready() {
    this.$<Area2D>("Hitbox").bodyEntered.connect(this.onHit);
    this.addToGroup("player");
  }

  physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }

  onHit = (body: Node2D) => {
    if (body.isInGroup("enemies")) this.died.emit("enemy");
  };
}
`;

const LEVEL_SCRIPT = `
import { Node2D, print } from "@loom/runtime";
export class Level extends Node2D {
  deaths: string[] = [];
  onPlayerDied(cause: string) { this.deaths.push(cause); print("player died:", cause); }
}
`;

const ENEMY_SCENE: SceneFile = {
  format: "loom.scene",
  version: 1,
  nodes: [
    { id: "en000001", name: "Enemy", type: "StaticBody2D", groups: ["enemies"] },
    { id: "en000002", name: "Shape", type: "CollisionShape2D", parent: "en000001", props: { size: [30, 30] } },
    { id: "en000003", name: "Body", type: "ColorRect", parent: "en000001", props: { color: "#ff0000ff", size: [30, 30] } },
  ],
  connections: [],
};

const LEVEL_SCENE: SceneFile = {
  format: "loom.scene",
  version: 1,
  nodes: [
    { id: "lv000001", name: "Level", type: "Node2D", script: "res://scripts/Level.ts" },
    { id: "lv000002", name: "Floor", type: "StaticBody2D", parent: "lv000001", props: { position: [0, 400] } },
    { id: "lv000003", name: "Shape", type: "CollisionShape2D", parent: "lv000002", props: { size: [2000, 40] } },
    {
      id: "lv000004",
      name: "Player",
      type: "CharacterBody2D",
      parent: "lv000001",
      script: "res://scripts/Player.ts",
      props: { position: [0, 350], speed: 240 },
    },
    { id: "lv000005", name: "Shape", type: "CollisionShape2D", parent: "lv000004", props: { size: [24, 40] } },
    { id: "lv000006", name: "Hitbox", type: "Area2D", parent: "lv000004" },
    { id: "lv000007", name: "Shape", type: "CollisionShape2D", parent: "lv000006", props: { size: [28, 44] } },
    {
      id: "lv000008",
      name: "Goblin",
      parent: "lv000001",
      instance: "res://scenes/Enemy.scene.json",
      overrides: { ".": { position: [200, 360] }, Body: { color: "#00ff00ff" } },
    },
  ],
  connections: [{ from: "lv000004", signal: "died", to: "lv000001", method: "onPlayerDied" }],
};

let registry: NodeRegistry;
const scenes: Record<string, SceneFile> = { "res://scenes/Enemy.scene.json": ENEMY_SCENE };
const ctx = (editMode: boolean) => ({
  registry,
  editMode,
  loadScene: (p: string) => {
    const s = scenes[p];
    if (!s) throw new Error(`no scene ${p}`);
    return s;
  },
});

beforeAll(() => {
  registry = registerBuiltins(new NodeRegistry());
  loadScriptModule(registry, "res://scripts/Player.ts", compile(PLAYER_TS), { "@loom/runtime": Loom });
  loadScriptModule(registry, "res://scripts/Level.ts", compile(LEVEL_SCRIPT), { "@loom/runtime": Loom });
});

describe("scene files", () => {
  test("round-trips byte-for-byte through instantiate/serialize", () => {
    const { root, connections, warnings } = instantiateScene(LEVEL_SCENE, ctx(true), "res://scenes/Level.scene.json");
    expect(warnings).toEqual([]);
    const out = serializeScene(root, ctx(true), connections);
    expect(stableStringify(out)).toBe(stableStringify(parseSceneFile(stableStringify(LEVEL_SCENE))));
  });

  test("stores only non-default props and sorted keys", () => {
    const text = stableStringify(LEVEL_SCENE);
    expect(text.indexOf('"connections"')).toBeLessThan(text.indexOf('"format"'));
    const { root } = instantiateScene(LEVEL_SCENE, ctx(true));
    const player = root.$<Node2D>("Player");
    player.position.set(0, 350);
    const file = serializeScene(root, ctx(true));
    const pdata = file.nodes.find((n) => n.name === "Player")!;
    expect(pdata.props).toEqual({ position: [0, 350], speed: 240 });
  });

  test("Label outline props round-trip and are left out at their defaults", () => {
    const file: SceneFile = {
      format: "loom.scene",
      version: 1,
      nodes: [
        { id: "lb000001", name: "Hud", type: "Node2D" },
        { id: "lb000002", name: "Score", type: "Label", parent: "lb000001", props: { outlineColor: "#ff0000ff", outlineSize: 4, text: "0" } },
        { id: "lb000003", name: "Plain", type: "Label", parent: "lb000001", props: { text: "x" } },
      ],
      connections: [],
    };
    const { root } = instantiateScene(file, ctx(true));
    const score = root.$<Loom.Label>("Score");
    expect(score.outlineSize).toBe(4);
    expect(score.outlineColor.toHex()).toBe("#ff0000ff");
    expect(root.$<Loom.Label>("Plain").outlineSize).toBe(0);
    expect(stableStringify(serializeScene(root, ctx(true)))).toBe(stableStringify(file));
  });

  test("instance overrides are applied and re-diffed", () => {
    const { root } = instantiateScene(LEVEL_SCENE, ctx(true));
    const goblin = root.$<Node2D>("Goblin");
    expect(goblin.position.toArray()).toEqual([200, 360]);
    expect((goblin.$("Body") as Loom.ColorRect).color.toHex()).toBe("#00ff00ff");
    expect(goblin.isInGroup("enemies")).toBe(true);
    expect(goblin.$("Shape").id).toBe("lv000008:en000002");
    (goblin.$("Shape") as Loom.CollisionShape2D).size.set(40, 40);
    const data = serializeScene(root, ctx(true)).nodes.find((n) => n.name === "Goblin")!;
    expect(data.overrides).toEqual({ ".": { position: [200, 360] }, Body: { color: "#00ff00ff" }, Shape: { size: [40, 40] } });
    expect(data.type).toBeUndefined();
  });

  test("missing script keeps type and props, with a warning", () => {
    const reg = registerBuiltins(new NodeRegistry());
    const { root, warnings } = instantiateScene(LEVEL_SCENE, { ...ctx(true), registry: reg }, "Level");
    expect(warnings.some((w) => w.includes("res://scripts/Player.ts") && w.includes("isn't loaded"))).toBe(true);
    const out = serializeScene(root, { ...ctx(true), registry: reg });
    expect(out.nodes.find((n) => n.name === "Player")!.props).toEqual({ position: [0, 350], speed: 240 });
    expect(out.nodes.find((n) => n.name === "Player")!.script).toBe("res://scripts/Player.ts");
  });

  test("helpful errors for bad files", () => {
    expect(() => parseSceneFile("{")).toThrow(/not valid JSON/);
    expect(() => parseSceneFile({ format: "x" })).toThrow(/not a Loom scene/);
    const bad = structuredClone(ENEMY_SCENE);
    bad.nodes[1]!.type = "CollisionShape";
    expect(() => instantiateScene(bad, ctx(true), "Enemy")).toThrow(/Did you mean "CollisionShape2D"/);
  });
});

describe("the canonical Player script", () => {
  test("runs: falls, walks with speed override, dies on enemy contact via editor connection", async () => {
    const physics = await RapierPhysicsServer2D.create(new Vector2(0, 980));
    const input = new InputState(InputMap.fromJSON({ jump: ["Space"], move_left: ["KeyA"], move_right: ["KeyD"] }));
    const tree = new SceneTree({ physics, input });
    const { root, warnings } = instantiateScene(LEVEL_SCENE, ctx(false));
    expect(warnings).toEqual([]);
    tree.changeSceneToNode(root);
    const player = root.$<CharacterBody2D & { speed: number }>("Player");
    expect(player.speed).toBe(240);
    expect(player.isInGroup("player")).toBe(true);
    tree.step(30);
    expect(player.isOnFloor()).toBe(true);
    input.pushAction("move_right", true);
    tree.step(60);
    expect(tree.logger.getEntries(0, "error")).toEqual([]);
    expect((root as unknown as { deaths: string[] }).deaths).toEqual(["enemy"]);
    expect(tree.logger.getEntries().map((e) => e.message)).toContain("player died: enemy");
  });
});
