import { transformSync } from "esbuild";
import { beforeEach, describe, expect, test } from "vitest";
import * as Loom from "@loom/runtime";
import { RapierPhysicsServer2D, type SceneFile } from "@loom/runtime";
import { EditorSession, createRpcHandler } from "../index";

const compile = (src: string, sourcefile = "script.ts") =>
  transformSync(src, {
    loader: "ts",
    format: "cjs",
    target: "es2022",
    sourcefile,
    sourcemap: "inline",
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
  }).code;

const PLAYER = `
import { CharacterBody2D, Input, prop, signal } from "@loom/runtime";
export class Player extends CharacterBody2D {
  @prop speed = 200;
  @prop jumpVelocity = 450;
  coins = 0;
  collected = signal<[total: number]>();
  physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += 980 * delta;
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }
  collect() { this.coins++; this.collected.emit(this.coins); }
}
`;

let session: EditorSession;
let rpc: ReturnType<typeof createRpcHandler>;
let nextId = 1;
const call = async (method: string, params: Record<string, unknown> = {}) => {
  const r = await rpc({ id: nextId++, method, params });
  if (!r.ok) throw new Error(r.error);
  return r.result.text;
};
const fail = async (method: string, params: Record<string, unknown> = {}) => {
  const r = await rpc({ id: nextId++, method, params });
  if (r.ok) throw new Error(`expected ${method} to fail, got: ${r.result.text}`);
  return r.error;
};

beforeEach(() => {
  session = new EditorSession({
    modules: { "@loom/runtime": Loom },
    createPhysics: (g) => RapierPhysicsServer2D.create(g),
  });
  rpc = createRpcHandler(session, { kind: "test" });
});

describe("editing", () => {
  test("build a scene, undo/redo, get_tree output", async () => {
    await call("new_scene", { rootType: "Node2D", name: "Level" });
    await call("add_node", { parent: ".", type: "StaticBody2D", name: "Floor", props: { position: [0, 400] } });
    await call("add_node", { parent: "Floor", type: "CollisionShape2D", name: "Shape", props: { size: [800, 40] } });
    await call("add_node", { parent: "/Level/Floor", type: "ColorRect", props: { size: [800, 40], color: "#445566" } });
    const tree = await call("get_tree");
    expect(tree).toContain("/Level (Node2D)");
    expect(tree).toContain("  Floor (StaticBody2D) pos=(0,400)");
    expect(tree).toContain("    Shape (CollisionShape2D) rect 800x40");
    expect(tree).toContain('    ColorRect (ColorRect) size=(800,40) color=#445566ff');
    await call("set_prop", { path: "Floor", prop: "position", value: { x: 10, y: 420 } });
    expect(session.resolve("Floor").getPath()).toBe("/Level/Floor");
    expect((session.resolve("Floor") as Loom.Node2D).position.toArray()).toEqual([10, 420]);
    await call("undo");
    expect((session.resolve("Floor") as Loom.Node2D).position.toArray()).toEqual([0, 400]);
    await call("undo");
    expect(session.resolve("Floor").getChildCount()).toBe(1);
    await call("redo");
    expect(session.resolve("Floor/ColorRect").id).toBeTruthy();
    await call("delete_node", { path: "Floor" });
    expect(await fail("get_node", { path: "Floor" })).toMatch(/No node at "Floor"/);
    await call("undo");
    expect(session.resolve("Floor/Shape").getPath()).toBe("/Level/Floor/Shape");
  });

  test("add_node with children builds a subtree in one undo step", async () => {
    await call("new_scene", { rootType: "Node2D", name: "Level" });
    const out = await call("add_node", {
      parent: ".",
      type: "StaticBody2D",
      name: "Wall",
      props: { position: [100, 200], bounce: 1 },
      children: [
        { type: "CollisionShape2D", props: { size: [40, 400] } },
        { type: "ColorRect", name: "Look", props: { size: [40, 400], color: "#445566" } },
        { type: "Node2D", children: [{ type: "Node2D" }, { type: "Node2D" }] },
      ],
    });
    expect(out).toContain("Wall (StaticBody2D)");
    expect(out).toContain("Look (ColorRect)");
    expect(out).toContain("Node2D2");
    expect(session.resolve("Wall/Node2D").getChildCount()).toBe(2);
    expect(await fail("add_node", { parent: ".", type: "Node2D", children: [{ type: "ColorRec" }] })).toMatch(/Did you mean "ColorRect"/);
    expect(await fail("add_node", { parent: ".", type: "Node2D", children: [{ type: "ColorRect", props: { sise: [1, 1] } }] })).toMatch(/Did you mean "size"/);
    expect(session.sceneRoot.getChildCount()).toBe(1);
    await call("undo");
    expect(session.sceneRoot.getChildCount()).toBe(0);
  });

  test("undoing back to the saved state is not dirty", async () => {
    await call("new_scene", { rootType: "Node2D", name: "Level", path: "res://scenes/A.scene.json" });
    expect(session.isDirty).toBe(true);
    await call("add_node", { parent: ".", type: "Node2D", name: "A" });
    session.markSaved("res://scenes/A.scene.json", session.serialize());
    expect(session.isDirty).toBe(false);
    await call("set_prop", { path: "A", prop: "position", value: [1, 2] });
    expect(session.isDirty).toBe(true);
    await call("undo");
    expect(session.isDirty).toBe(false);
    await call("redo");
    expect(session.isDirty).toBe(true);
    await call("undo");
    await call("undo");
    expect(session.isDirty).toBe(true);
  });

  test("errors are specific and suggest fixes", async () => {
    await call("new_scene", { rootType: "Node2D", name: "Level" });
    await call("add_node", { parent: ".", type: "Node2D", name: "Player" });
    expect(await fail("add_node", { parent: ".", type: "Sprite", name: "X" })).toMatch(/Unknown node type "Sprite". Did you mean "Sprite2D"\?/);
    expect(await fail("set_prop", { path: "/Level/Plyer", prop: "position", value: [0, 0] })).toBe(
      'No node at "/Level/Plyer". Did you mean "/Level/Player"? Children of /Level: Player.',
    );
    expect(await fail("set_prop", { path: "Player", prop: "positon", value: [0, 0] })).toMatch(/has no prop "positon". Did you mean "position"\?/);
    expect(await fail("set_prop", { path: "Player", prop: "position", value: "10,20" })).toMatch(/Expected \[x, y\]/);
    expect(await fail("get_tree", { path: "/Lvl/Player" })).toMatch(/the scene root is "\/Level"/);
    expect(await fail("connect_signal", { from: "Player", signal: "ready", to: ".", method: "x" })).toMatch(/has no signal "ready"/);
    expect(await fail("step", { frames: 1 })).toMatch(/isn't running/);
  });

  test("list_node_types summary and detail", async () => {
    const all = await call("list_node_types");
    expect(all).toContain("CharacterBody2D (extends CollisionObject2D)");
    const detail = await call("list_node_types", { type: "CharacterBody2D" });
    expect(detail).toContain("velocity: vector2 = (0,0)");
    expect(detail).toContain("signals: treeEntered, treeExiting");
  });

  test("scripts: write, attach, hot reload keeps prop values, connect to script method", async () => {
    await call("new_scene", { rootType: "Node2D", name: "Level" });
    await call("load_script", { path: "res://scripts/Player.ts", code: compile(PLAYER) });
    await call("add_node", { parent: ".", type: "CharacterBody2D", name: "Player", script: "res://scripts/Player.ts", props: { speed: 300 } });
    expect(await call("get_tree")).toContain("Player (CharacterBody2D) script=res://scripts/Player.ts speed=300");
    expect(await fail("attach_script", { path: ".", script: "res://scripts/Player.ts" })).toMatch(/extends CharacterBody2D, but the node is a Node2D/);
    const r = await call("load_script", { path: "res://scripts/Player.ts", code: compile(PLAYER.replace("jumpVelocity = 450", "jumpVelocity = 500")) });
    expect(r).toMatch(/Hot-reloaded 1 node/);
    const info = session.getNodeInfo("Player") as { props: Record<string, unknown> };
    expect(info.props.speed).toBe(300);
    expect(info.props.jumpVelocity).toBe(500);
    await call("add_node", { parent: ".", type: "Area2D", name: "Coin" });
    expect(await fail("connect_signal", { from: "Coin", signal: "bodyEntered", to: "Player", method: "colect" })).toMatch(/Did you mean "collect"/);
    await call("connect_signal", { from: "Coin", signal: "bodyEntered", to: "Player", method: "collect" });
    const file = session.serialize();
    expect(file.connections).toHaveLength(1);
    await call("delete_node", { path: "Coin" });
    expect(session.connections).toHaveLength(0);
    await call("undo");
    expect(session.connections).toHaveLength(1);
  });

  test("instances: add with overrides, set_prop on internals is an override, structure edits are refused", async () => {
    const enemy: SceneFile = {
      format: "loom.scene",
      version: 1,
      nodes: [
        { id: "e1", name: "Enemy", type: "StaticBody2D", groups: ["enemies"] },
        { id: "e2", name: "Body", type: "ColorRect", parent: "e1", props: { color: "#ff0000ff" } },
      ],
      connections: [],
    };
    await call("set_scene_file", { path: "res://scenes/Enemy.scene.json", file: enemy });
    await call("new_scene", { rootType: "Node2D", name: "Level" });
    await call("instance_scene", { parent: ".", scene: "res://scenes/Enemy.scene.json", name: "Goblin", props: { position: [100, 50] } });
    await call("set_prop", { path: "Goblin/Body", prop: "color", value: "#00ff00" });
    expect(await fail("delete_node", { path: "Goblin/Body" })).toMatch(/inside an instance of res:\/\/scenes\/Enemy.scene.json/);
    const g = session.serialize().nodes.find((n) => n.name === "Goblin")!;
    expect(g).toMatchObject({ instance: "res://scenes/Enemy.scene.json", overrides: { ".": { position: [100, 50] }, Body: { color: "#00ff00ff" } } });
    expect(await call("get_tree")).toContain("Goblin (instance res://scenes/Enemy.scene.json) pos=(100,50) groups=[enemies]");
  });
});

describe("editor operations", () => {
  test("a merge group makes a long drag one undo step, and doesn't merge into the edit before it", async () => {
    await call("new_scene", { rootType: "Node2D", name: "Level" });
    await call("add_node", { parent: ".", type: "Node2D", name: "A" });
    session.setProp("A", "position", [5, 5]);
    session.stack.beginMergeGroup();
    for (let i = 1; i <= 5; i++) {
      session.setProp("A", "position", [10 * i, 0]);
      await new Promise((r) => setTimeout(r, i === 3 ? session.stack.mergeWindowMs + 20 : 0));
    }
    session.stack.endMergeGroup();
    expect(session.resolve("A").getPath()).toBe("/Level/A");
    expect((session.resolve("A") as Loom.Node2D).position.x).toBe(50);
    session.undo();
    expect((session.resolve("A") as Loom.Node2D).position.toArray()).toEqual([5, 5]);
    session.redo();
    expect((session.resolve("A") as Loom.Node2D).position.x).toBe(50);
  });

  test("duplicate copies a subtree with fresh ids, keeps instances as instances and internal connections", async () => {
    const enemy: SceneFile = {
      format: "loom.scene",
      version: 1,
      nodes: [
        { id: "e1", name: "Enemy", type: "Area2D" },
        { id: "e2", name: "Body", type: "ColorRect", parent: "e1" },
      ],
      connections: [],
    };
    await call("set_scene_file", { path: "res://scenes/Enemy.scene.json", file: enemy });
    await call("new_scene", { rootType: "Node2D", name: "Level" });
    await call("add_node", { parent: ".", type: "Area2D", name: "Zone", children: [{ type: "CollisionShape2D" }, { type: "Timer", name: "T" }] });
    await call("connect_signal", { from: "Zone/T", signal: "timeout", to: "Zone", method: "queueFree" });
    await call("instance_scene", { parent: ".", scene: "res://scenes/Enemy.scene.json", name: "Goblin", props: { position: [10, 20] } });
    const zone = session.resolve("Zone");
    const copy = session.duplicateNode("Zone");
    expect(copy.name).toBe("Zone2");
    expect(copy.getIndex()).toBe(zone.getIndex() + 1);
    expect(copy.id).not.toBe(zone.id);
    expect(copy.getChildren().map((c) => c.name)).toEqual(["CollisionShape2D", "T"]);
    expect(session.connections.filter((c) => c.signal === "timeout")).toHaveLength(2);
    const g2 = session.duplicateNode("Goblin");
    expect(g2._instanceOf).toBe("res://scenes/Enemy.scene.json");
    const saved = session.serialize().nodes.find((n) => n.name === g2.name)!;
    expect(saved).toMatchObject({ instance: "res://scenes/Enemy.scene.json", overrides: { ".": { position: [10, 20] } } });
    session.undo();
    session.undo();
    expect(session.sceneRoot.getChildren().map((c) => c.name)).toEqual(["Zone", "Goblin"]);
    expect(session.connections).toHaveLength(1);
  });
});

describe("play mode", () => {
  test("watch resolves the root by name, chains members, and code-created script nodes keep their script", async () => {
    await call("new_scene", { rootType: "Node2D", name: "Main" });
    await call("load_script", {
      path: "res://scripts/Enemy.ts",
      code: compile(`import { Node2D } from "@loom/runtime";\nexport class Enemy extends Node2D {}`),
    });
    await call("load_script", {
      path: "res://scripts/Main.ts",
      code: compile(`import { Node2D } from "@loom/runtime";
import { Enemy } from "./Enemy";
export class Main extends Node2D {
  deck = [1, 2, 3];
  hand: { cards: string[] } = { cards: ["A"] };
  ready() { const e = new Enemy(); e.name = "Spawned"; this.addChild(e); }
}`),
    });
    await call("attach_script", { path: ".", script: "res://scripts/Main.ts" });
    await call("add_node", { parent: "Main", type: "Node2D", name: "Child" });
    expect(session.resolve("Main/Child").getPath()).toBe("/Main/Child");
    await call("play");
    const out = await call("step", { frames: 1, watch: ["Main.deck.length", ".deck", "Main.hand.cards.0", "Main", "Main.deck.size"] });
    expect(out).toContain("Main.deck.length = 3");
    expect(out).toContain(".deck = [1,2,3]");
    expect(out).toContain('Main.hand.cards.0 = "A"');
    expect(out).toMatch(/^\/Main: /m);
    expect(out).toMatch(/Main.deck.size: \/Main.deck is an array of 3; read "length" or an index 0..2, not "size"\./);
    expect(await call("get_tree", { source: "game" })).toMatch(/Spawned \(Node2D\) script=res:\/\/scripts\/Enemy.ts/);
  });

  test("editing an imported script reloads the scripts that import it", async () => {
    const enemy = (hp: number) => compile(`import { Node2D } from "@loom/runtime";\nexport class Enemy extends Node2D { hp = ${hp}; }`);
    await call("new_scene", { rootType: "Node2D", name: "Main" });
    await call("load_script", { path: "res://scripts/Enemy.ts", code: enemy(1) });
    await call("load_script", {
      path: "res://scripts/Boss.ts",
      code: compile(`import { Enemy } from "./Enemy";\nexport class Boss extends Enemy { armor = 2; }`),
    });
    await call("load_script", {
      path: "res://scripts/Main.ts",
      code: compile(`import { Node2D } from "@loom/runtime";
import { Boss } from "./Boss";
export class Main extends Node2D {
  ready() { const b = new Boss(); b.name = "Spawned"; this.addChild(b); }
}`),
    });
    await call("attach_script", { path: ".", script: "res://scripts/Main.ts" });
    const out = await call("load_script", { path: "res://scripts/Enemy.ts", code: enemy(5) });
    expect(out).toContain("Also reloaded the scripts that import it: res://scripts/Boss.ts, res://scripts/Main.ts.");
    await call("play");
    expect(await call("step", { frames: 1, watch: ["/Main/Spawned.hp"] })).toContain("/Main/Spawned.hp = 5");
    await call("stop");
    // An edit that breaks an importer is reported, not silent.
    const broken = await call("load_script", { path: "res://scripts/Enemy.ts", code: compile(`import { Node2D } from "@loom/runtime";\nexport class Foe extends Node2D {}`) });
    expect(broken).toMatch(/Scripts that import it failed to reload[^]*res:\/\/scripts\/Boss.ts: /);
  });

  test("importers reload after every script they import, whatever the load order", async () => {
    const enemy = (hp: number) => compile(`import { Node2D } from "@loom/runtime";\nexport class Enemy extends Node2D { hp = ${hp}; }`);
    const boss = compile(`import { Enemy } from "./Enemy";\nexport class Boss extends Enemy { armor = 2; }`);
    await call("new_scene", { rootType: "Node2D", name: "Main" });
    await call("load_script", { path: "res://scripts/Enemy.ts", code: enemy(1) });
    await call("load_script", { path: "res://scripts/Boss.ts", code: boss });
    await call("load_script", {
      path: "res://scripts/Main.ts",
      code: compile(`import { Node2D } from "@loom/runtime";
import { Enemy } from "./Enemy";
import { Boss } from "./Boss";
export class Main extends Node2D {
  ready() { const b = new Boss(); b.name = "Spawned"; this.addChild(b); if (!(b instanceof Enemy)) throw new Error("stale Enemy"); }
}`),
    });
    // Boss is now loaded after Main, so plain load order would reload Main before Boss.
    session.unloadScript("res://scripts/Boss.ts");
    await call("load_script", { path: "res://scripts/Boss.ts", code: boss });
    await call("attach_script", { path: ".", script: "res://scripts/Main.ts" });
    const out = await call("load_script", { path: "res://scripts/Enemy.ts", code: enemy(7) });
    expect(out).toContain("Also reloaded the scripts that import it: res://scripts/Boss.ts, res://scripts/Main.ts.");
    await call("play");
    expect(await call("step", { frames: 1, watch: ["/Main/Spawned.hp"] })).toContain("/Main/Spawned.hp = 7");
    await call("stop");
  });

  test("play, send_input, step with watch, stop leaves the scene untouched", async () => {
    await call("new_scene", { rootType: "Node2D", name: "Level" });
    await call("load_script", { path: "res://scripts/Player.ts", code: compile(PLAYER) });
    await call("add_node", { parent: ".", type: "StaticBody2D", name: "Floor", props: { position: [0, 400] } });
    await call("add_node", { parent: "Floor", type: "CollisionShape2D", props: { size: [2000, 40] } });
    await call("add_node", { parent: ".", type: "CharacterBody2D", name: "Player", script: "res://scripts/Player.ts", props: { position: [0, 300] } });
    await call("add_node", { parent: "Player", type: "CollisionShape2D", props: { size: [24, 40] } });
    expect(await call("play")).toMatch(/manual/);
    const s1 = await call("step", { frames: 60, watch: ["Player"] });
    expect(s1).toMatch(/\/Level\/Player: pos=\[0,359.5\] velocity=\[0,0\] isOnFloor=true/);
    await call("send_input", { action: "move_right" });
    const s2 = await call("step", { frames: 30, watch: ["/Level/Player"] });
    expect(s2).toMatch(/pos=\[100,359\.\d+\]/);
    expect(await call("get_tree", { source: "game" })).toMatch(/Player \(CharacterBody2D\) script=res:\/\/scripts\/Player.ts pos=\(100,359\.\d+\) velocity=\(200,0\) on=floor/);
    expect(await fail("send_input", { action: "jmup" })).toMatch(/Did you mean "jump"/);
    await call("stop");
    expect((session.resolve("Player") as Loom.Node2D).position.toArray()).toEqual([0, 300]);
  });

  test("hot reload while playing swaps code in place and keeps runtime state", async () => {
    await call("new_scene", { rootType: "Node2D", name: "Level" });
    await call("load_script", { path: "res://scripts/Player.ts", code: compile(PLAYER) });
    await call("add_node", { parent: ".", type: "StaticBody2D", name: "Floor", props: { position: [0, 400] } });
    await call("add_node", { parent: "Floor", type: "CollisionShape2D", props: { size: [2000, 40] } });
    await call("add_node", { parent: ".", type: "CharacterBody2D", name: "Player", script: "res://scripts/Player.ts", props: { position: [0, 300], jumpVelocity: 450 } });
    await call("add_node", { parent: "Player", type: "CollisionShape2D", props: { size: [24, 40] } });
    await call("play");
    await call("send_input", { action: "move_right" });
    await call("step", { frames: 30 });
    const live = session.gameTree!.currentScene!.getNode("Player") as Loom.CharacterBody2D & { speed: number; coins: number };
    live.coins = 3;
    const x0 = live.position.x;
    const r = await call("load_script", { path: "res://scripts/Player.ts", code: compile(PLAYER.replace("speed = 200", "speed = 400").replace("coins = 0;", "coins = 0;\n  lives = 3;")) });
    expect(r).toMatch(/Updated 1 node\(s\) in the running game/);
    expect(session.gameTree!.currentScene!.getNode("Player")).toBe(live);
    expect(live.speed).toBe(400);
    expect(live.coins).toBe(3);
    expect((live as unknown as { lives: number }).lives).toBe(3);
    await call("step", { frames: 30 });
    expect(live.position.x - x0).toBeCloseTo(200, 0);
  });

  test("set values in the running game, watch members, freed nodes", async () => {
    await call("new_scene", { rootType: "Node2D", name: "Level" });
    await call("load_script", { path: "res://scripts/Player.ts", code: compile(PLAYER) });
    await call("add_node", { parent: ".", type: "StaticBody2D", name: "Floor", props: { position: [0, 400] } });
    await call("add_node", { parent: "Floor", type: "CollisionShape2D", props: { size: [2000, 40] } });
    await call("add_node", { parent: ".", type: "CharacterBody2D", name: "Player", script: "res://scripts/Player.ts", props: { position: [0, 300] } });
    await call("add_node", { parent: "Player", type: "CollisionShape2D", props: { size: [24, 40] } });
    await call("add_node", { parent: ".", type: "Label", name: "Score", props: { text: "0" } });
    await call("play");
    expect(await call("set_prop", { path: "Player", prop: "speed", value: 999 })).toMatch(/running game isn't affected/);
    expect(await call("set_prop", { path: "Player", props: { globalPosition: [500, 300], coins: 7 }, source: "game" })).toMatch(/running game only/);
    expect(await fail("set_prop", { path: "Player", prop: "coinz", value: 1, source: "game" })).toMatch(/Did you mean "coins"/);
    const out = await call("step", { frames: 60, watch: ["Player", "Player.coins", "Score.text", "Player.isOnFloor"] });
    expect(out).toMatch(/\/Level\/Player: pos=\[500,359.5\].*floor="\/Level\/Floor"/);
    expect(out).toContain("Player.coins = 7");
    expect(out).toContain('Score.text = "0"');
    expect(out).toContain("Player.isOnFloor = true");
    session.gameTree!.currentScene!.getNode("Score").queueFree();
    await call("step", { frames: 1 });
    expect(await call("step", { frames: 0, watch: ["Score"] })).toMatch(/\/Level\/Score was freed \(queueFree\) at frame 6\d/);
    await call("stop");
    expect((session.resolve("Player") as Loom.Node2D).position.toArray()).toEqual([0, 300]);
  });

  test("script runtime errors show up in step output with node path", async () => {
    await call("new_scene", { rootType: "Node2D", name: "Level" });
    await call("load_script", {
      path: "res://scripts/Bad.ts",
      code: compile(
        [
          `import { Node2D, prop } from "@loom/runtime";`,
          `export class Bad extends Node2D {`,
          `  @prop speed = 1;`,
          `  process() {`,
          `    const tree = this.getTree() as any;`,
          `    tree.getNodesInGrop("enemies");`,
          `  }`,
          `}`,
        ].join("\n"),
        "res://scripts/Bad.ts",
      ),
    });
    await call("add_node", { parent: ".", type: "Node2D", name: "B", script: "res://scripts/Bad.ts" });
    await call("play");
    const out = await call("step", { frames: 10 });
    expect(out).toMatch(
      /\[error\] f\d+ \/Level\/B.process \[res:\/\/scripts\/Bad.ts\]: tree.getNodesInGrop is not a function. Did you mean "getNodesInGroup"\? \(at res:\/\/scripts\/Bad.ts:6:10\) \(x10\)/,
    );
  });
});
