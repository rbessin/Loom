import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Bridge } from "../bridge";
import { createMcpServer } from "../tools";

let dir: string;
let bridge: Bridge;
let client: Client;

async function tool(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const r = (await client.callTool({ name, arguments: args })) as { content: { type: string; text?: string }[]; isError?: boolean };
  const text = r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (r.isError) throw new Error(text);
  return text;
}
async function toolError(name: string, args: Record<string, unknown> = {}): Promise<string> {
  try {
    const t = await tool(name, args);
    throw new Error(`expected ${name} to fail but got: ${t}`);
  } catch (e) {
    return (e as Error).message;
  }
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "loom-"));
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

const PLAYER = `import { CharacterBody2D, Input, prop, signal, print } from "@loom/runtime";

export class Player extends CharacterBody2D {
  @prop speed = 220;
  @prop jumpVelocity = 650;
  @prop gravity = 1400;
  coins = 0;
  coinCollected = signal<[total: number]>();

  physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }

  addCoin() {
    this.coins++;
    print("coins:", this.coins);
    this.coinCollected.emit(this.coins);
  }
}
`;

const COIN = `import { Area2D, Node2D, prop } from "@loom/runtime";

export class Coin extends Area2D {
  @prop value = 1;
  ready() {
    this.bodyEntered.connect(this.onBody);
  }
  onBody = (body: Node2D) => {
    if (body.isInGroup("player")) {
      (body as unknown as { addCoin(): void }).addCoin();
      this.queueFree();
    }
  };
}
`;

describe("M1 done-check: an agent builds a platformer through MCP alone", () => {
  test("tool list", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const t of ["get_status", "get_tree", "add_node", "set_prop", "write_script", "play", "step", "send_input", "screenshot"]) {
      expect(names).toContain(t);
    }
  });

  test("build, save, play, verify", async () => {
    expect(await tool("get_status")).toContain("Active engine: headless");
    expect(await tool("new_scene", { path: "res://scenes/Main.scene.json", rootName: "Level" })).toContain("main scene");

    // Ground and a platform.
    await tool("add_node", { parent: ".", type: "StaticBody2D", name: "Ground", props: { position: [576, 620] } });
    await tool("add_node", { parent: "Ground", type: "CollisionShape2D", props: { size: [1152, 56] } });
    await tool("add_node", { parent: "Ground", type: "ColorRect", name: "Look", props: { size: [1152, 56], color: "#3b4252" } });
    await tool("add_node", { parent: ".", type: "StaticBody2D", name: "Ledge", props: { position: [700, 470] } });
    await tool("add_node", { parent: "Ledge", type: "CollisionShape2D", props: { size: [200, 24] } });
    await tool("add_node", { parent: "Ledge", type: "ColorRect", props: { size: [200, 24], color: "#5e81ac" } });

    // Player with a script.
    const written = await tool("write_script", { path: "res://scripts/Player.ts", source: PLAYER });
    expect(written).toContain("class Player extends CharacterBody2D");
    expect(written).toContain("Type check: OK.");
    await tool("add_node", { parent: ".", type: "CharacterBody2D", name: "Player", script: "res://scripts/Player.ts", props: { position: [200, 540] } });
    await tool("add_node", { parent: "Player", type: "CollisionShape2D", props: { size: [28, 48] } });
    await tool("add_node", { parent: "Player", type: "ColorRect", props: { size: [28, 48], color: "#ebcb8b" } });
    await tool("add_to_group", { path: "Player", group: "player" });
    await tool("add_node", { parent: "Player", type: "Camera2D" });

    // A coin scene, instanced on the ledge.
    await tool("write_script", { path: "res://scripts/Coin.ts", source: COIN });
    await tool("save_scene");
    await tool("new_scene", { path: "res://scenes/Coin.scene.json", rootType: "Area2D", rootName: "Coin" });
    await tool("attach_script", { path: ".", script: "res://scripts/Coin.ts" });
    await tool("add_node", { parent: ".", type: "CollisionShape2D", props: { shape: "circle", radius: 10 } });
    await tool("add_node", { parent: ".", type: "ColorRect", props: { size: [16, 16], color: "#f1c40f" } });
    await tool("save_scene");
    await tool("open_scene", { path: "res://scenes/Main.scene.json" });
    await tool("instance_scene", { parent: ".", scene: "res://scenes/Coin.scene.json", name: "Coin1", props: { position: [700, 430] } });
    await tool("instance_scene", { parent: ".", scene: "res://scenes/Coin.scene.json", name: "Coin2", props: { position: [400, 575] } });
    expect(await tool("save_scene")).toContain("Saved res://scenes/Main.scene.json");

    const tree = await tool("get_tree");
    expect(tree).toContain("Player (CharacterBody2D) script=res://scripts/Player.ts pos=(200,540) groups=[player]");
    expect(tree).toContain("Coin1 (instance res://scenes/Coin.scene.json) script=res://scripts/Coin.ts pos=(700,430)");

    // The saved file is clean JSON an agent could also edit by hand.
    const saved = JSON.parse(readFileSync(path.join(dir, "scenes", "Main.scene.json"), "utf8"));
    expect(saved.format).toBe("loom.scene");
    expect(saved.nodes[0].name).toBe("Level");

    // Play: land, walk right through Coin2, jump onto the ledge, collect Coin1.
    await tool("play");
    let out = await tool("step", { frames: 30, watch: ["Player"] });
    expect(out).toMatch(/isOnFloor=true/);
    await tool("send_input", { action: "move_right" });
    out = await tool("step", { frames: 75, watch: ["Player"] });
    expect(out).toContain("coins: 1");
    expect(await tool("get_tree", { source: "game" })).not.toContain("Coin2");
    await tool("send_input", { action: "jump" });
    out = await tool("step", { frames: 70, watch: ["Player"] });
    await tool("send_input", { action: "jump", pressed: false });
    await tool("send_input", { action: "move_right", pressed: false });
    out = await tool("step", { frames: 30, watch: ["Player"] });
    expect(out).toMatch(/\/Level\/Player: pos=\[7\d\d(\.\d+)?,433\.\d+\].*isOnFloor=true/);
    const logs = await tool("get_logs");
    expect(logs).toContain("coins: 2");
    expect(await tool("get_logs", { level: "error" })).toContain("No log entries");
    await tool("stop");
    expect(await tool("get_tree")).toContain("Coin2 (instance");
  });

  test("agent-facing errors", async () => {
    expect(await toolError("add_node", { parent: "/Level/Plyer", type: "Node2D" })).toContain('Did you mean "/Level/Player"?');
    expect(await toolError("write_script", { path: "res://scripts/Broken.ts", source: "export class Broken extends {" })).toMatch(
      /doesn't compile:\nres:\/\/scripts\/Broken.ts:1:\d+: /,
    );
    expect(await toolError("read_file", { path: "../secret.txt" })).toContain("outside the project");
    expect(await toolError("open_scene", { path: "res://scenes/Nope.scene.json" })).toContain("doesn't exist");
    expect(await toolError("screenshot")).toContain("browser tab");
    expect(await tool("get_status")).toContain("res://scripts/Broken.ts");

    const typo = await tool("write_script", {
      path: "res://scripts/Typo.ts",
      source: [
        `import { Node2D } from "@loom/runtime";`,
        `export class Typo extends Node2D {`,
        `  override ready() {`,
        `    this.getTree().getNodesInGrop("enemies");`,
        `    const n: number = "hello";`,
        `  }`,
        `}`,
      ].join("\n"),
    });
    expect(typo).toContain("class Typo extends Node2D");
    expect(typo).toContain("2 type error(s)");
    expect(typo).toMatch(/res:\/\/scripts\/Typo.ts:4:20: Property 'getNodesInGrop' does not exist on type 'SceneTree'. Did you mean 'getNodesInGroup'\?/);
    expect(typo).toMatch(/Typo.ts:5:11: Type 'string' is not assignable to type 'number'/);
    expect(await tool("get_status")).toContain("Type errors (2):");
    const fixed = await tool("edit_file", {
      path: "res://scripts/Typo.ts",
      edits: [
        { find: "getNodesInGrop", replace: "getNodesInGroup" },
        { find: `const n: number = "hello";`, replace: "const n: number = 1;" },
      ],
    });
    expect(fixed).toContain("Applied 2 edit(s).");
    expect(fixed).toContain("Type check: OK.");
    expect(await toolError("edit_file", { path: "res://scripts/Typo.ts", edits: [{ find: "nope()", replace: "x" }] })).toContain("isn't in res://scripts/Typo.ts");
    expect(await toolError("edit_file", { path: "res://scripts/Typo.ts", edits: [{ find: "n", replace: "x" }] })).toMatch(/appears \d+ times/);
  });

  test("delete_file removes probes and unloads scripts; set_prop on the game takes arrays and objects", async () => {
    await tool("new_scene", { path: "res://scenes/Cards.scene.json", rootName: "Table" });
    await tool("write_script", {
      path: "res://scripts/Table.ts",
      source: `import { Node2D, Vector2 } from "@loom/runtime";\nexport class Table extends Node2D {\n  deck: number[] = [1, 2, 3];\n  hand = { cards: ["A"] };\n  path: Vector2[] = [new Vector2(0, 0)];\n}\n`,
    });
    await tool("attach_script", { path: ".", script: "res://scripts/Table.ts" });
    await tool("play");
    expect(await tool("set_prop", { path: ".", props: { deck: [10, 11], hand: { cards: ["K", "Q"] }, path: [[1, 2], [3, 4]] }, source: "game" })).toContain("deck=[10,11]");
    const w = await tool("step", { frames: 1, watch: ["/Table.deck", "/Table.hand", "/Table.path"] });
    expect(w).toContain("/Table.deck = [10,11]");
    expect(w).toContain('/Table.hand = {"cards":["K","Q"]}');
    expect(w).toContain('/Table.path = [{"x":1,"y":2},{"x":3,"y":4}]');
    expect(await toolError("set_prop", { path: ".", prop: "deck", value: { a: 1 }, source: "game" })).toContain("/Table.deck holds an array; pass JSON of the same kind");
    expect(await toolError("set_prop", { path: ".", prop: "path", value: [[1]], source: "game" })).toContain("/Table.path[0] is a Vector2; pass [x, y]");
    await tool("stop");

    await tool("write_script", { path: "res://scripts/Probe.ts", source: `import { Node2D } from "@loom/runtime";\nexport class Probe extends Node2D {}\n` });
    expect(await tool("delete_file", { path: "res://scripts/Probe.ts" })).toBe("Deleted res://scripts/Probe.ts. Unloaded res://scripts/Probe.ts.");
    expect(await tool("list_files", { dir: "res://scripts" })).not.toContain("Probe.ts");
    expect(await tool("get_status")).not.toContain("Probe.ts");
    expect(await toolError("delete_file", { path: "res://scripts/Probe.ts" })).toMatch(/File res:\/\/scripts\/Probe.ts doesn't exist. Files in res:\/\/scripts\/: .*Table.ts/);
    expect(await toolError("delete_file", { path: "res://loom.project.json" })).toContain("can't be deleted");
    expect(await toolError("delete_file", { path: "res://scripts" })).toContain("is a folder");
    const main = JSON.parse(await tool("read_file", { path: "res://loom.project.json" })) as { mainScene: string };
    expect(await toolError("delete_file", { path: main.mainScene })).toContain("is the project's main scene");
  });
});
