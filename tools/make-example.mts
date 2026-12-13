/**
 * Builds examples/platformer entirely through the MCP tools (the same way an agent would).
 * Usage: pnpm build && node --experimental-strip-types tools/make-example.mts
 */
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const dir = path.resolve("examples/platformer");
const client = new Client({ name: "make-example", version: "0" });
await client.connect(
  new StdioClientTransport({ command: "node", args: [path.resolve("packages/mcp/dist/cli.js"), "--project", dir, "--no-serve"], stderr: "inherit" }),
);
async function t(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const r = (await client.callTool({ name, arguments: args })) as { content: { text?: string }[]; isError?: boolean };
  const text = r.content.map((c) => c.text ?? "").join("\n");
  if (r.isError) throw new Error(`${name} ${JSON.stringify(args)}: ${text}`);
  return text;
}

// ---------------------------------------------------------------- scripts
await t("write_script", {
  path: "res://scripts/Player.ts",
  source: `import { Area2D, CharacterBody2D, Input, Node2D, prop, signal } from "@loom/runtime";

/** Run and jump. Emits died when touching an enemy and coinCollected when picking up a coin. */
export class Player extends CharacterBody2D {
  @prop speed = 240;
  @prop({ min: 0 }) jumpVelocity = 620;
  @prop gravity = 1500;

  coins = 0;
  died = signal<[cause: string]>();
  coinCollected = signal<[total: number]>();

  override ready() {
    this.$<Area2D>("Hitbox").bodyEntered.connect(this.onHit);
  }

  override physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    // Short hop when jump is released early.
    if (Input.isActionJustReleased("jump") && this.velocity.y < 0) this.velocity.y *= 0.5;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }

  addCoin() {
    this.coins++;
    this.coinCollected.emit(this.coins);
  }

  onHit = (body: Node2D) => {
    if (body.isInGroup("enemies")) this.died.emit("enemy");
  };
}
`,
});
await t("write_script", {
  path: "res://scripts/Coin.ts",
  source: `import { Area2D, Node2D, prop } from "@loom/runtime";

/** Gives the player a coin on contact, then disappears. */
export class Coin extends Area2D {
  @prop bobHeight = 4;
  private t = 0;
  private baseY = 0;

  override ready() {
    this.baseY = this.position.y;
    this.bodyEntered.connect(this.onBody);
  }

  override process(delta: number) {
    this.t += delta;
    this.position.y = this.baseY + Math.sin(this.t * 4) * this.bobHeight;
  }

  onBody = (body: Node2D) => {
    if (!body.isInGroup("player")) return;
    (body as unknown as { addCoin(): void }).addCoin();
    this.queueFree();
  };
}
`,
});
await t("write_script", {
  path: "res://scripts/Enemy.ts",
  source: `import { CharacterBody2D, prop } from "@loom/runtime";

/** Walks back and forth, turning around at walls and ledges. */
export class Enemy extends CharacterBody2D {
  @prop speed = 80;
  @prop({ enum: ["left", "right"] }) startDirection: "left" | "right" = "left";
  private dir = -1;

  override ready() {
    this.dir = this.startDirection === "left" ? -1 : 1;
    this.addToGroup("enemies");
  }

  override physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += 1500 * delta;
    this.velocity.x = this.dir * this.speed;
    this.moveAndSlide();
    if (this.isOnWall()) this.dir = -this.dir;
  }
}
`,
});
await t("write_script", {
  path: "res://scripts/Level.ts",
  source: `import { Label, Node2D, Vector2, print, prop } from "@loom/runtime";
import type { Player } from "./Player";

/** Keeps score and respawns the player. */
export class Level extends Node2D {
  @prop spawn = new Vector2(120, 500);
  deaths = 0;

  onCoinCollected(total: number) {
    this.$<Label>("Hud/Score").text = \`Coins: \${total}   Deaths: \${this.deaths}\`;
    print("coins", total);
  }

  onPlayerDied(cause: string) {
    this.deaths++;
    const player = this.$<Player>("Player");
    player.globalPosition = this.spawn.clone();
    player.velocity.set(0, 0);
    this.$<Label>("Hud/Score").text = \`Coins: \${player.coins}   Deaths: \${this.deaths}\`;
    print("player died:", cause);
  }
}
`,
});

// ---------------------------------------------------------------- reusable scenes
await t("new_scene", { path: "res://scenes/Coin.scene.json", rootType: "Area2D", rootName: "Coin", main: false });
await t("attach_script", { path: ".", script: "res://scripts/Coin.ts" });
await t("add_node", { parent: ".", type: "CollisionShape2D", props: { shape: "circle", radius: 10 } });
await t("add_node", { parent: ".", type: "ColorRect", name: "Look", props: { size: [16, 16], color: "#f1c40f", rotation: 0.785398 } });
await t("save_scene");

await t("new_scene", { path: "res://scenes/Enemy.scene.json", rootType: "CharacterBody2D", rootName: "Enemy", main: false });
await t("attach_script", { path: ".", script: "res://scripts/Enemy.ts" });
await t("add_node", { parent: ".", type: "CollisionShape2D", props: { size: [32, 28] } });
await t("add_node", { parent: ".", type: "ColorRect", name: "Look", props: { size: [32, 28], color: "#bf616a" } });
await t("save_scene");

// ---------------------------------------------------------------- level
await t("new_scene", { path: "res://scenes/Main.scene.json", rootType: "Node2D", rootName: "Level", discardChanges: true, main: true });
await t("attach_script", { path: ".", script: "res://scripts/Level.ts" });
const solid = async (name: string, x: number, y: number, w: number, h: number, color = "#4c566a") => {
  await t("add_node", { parent: ".", type: "StaticBody2D", name, props: { position: [x, y] } });
  await t("add_node", { parent: name, type: "CollisionShape2D", props: { size: [w, h] } });
  await t("add_node", { parent: name, type: "ColorRect", name: "Look", props: { size: [w, h], color } });
};
await solid("Ground", 1200, 640, 2400, 64);
await solid("WallLeft", -16, 320, 32, 700);
await solid("WallRight", 2416, 320, 32, 700);
await solid("Ledge1", 520, 500, 200, 24, "#5e81ac");
await solid("Ledge2", 860, 400, 180, 24, "#5e81ac");
await solid("Ledge3", 1250, 470, 220, 24, "#5e81ac");
await solid("Block", 1650, 580, 64, 56);

await t("add_node", { parent: ".", type: "CharacterBody2D", name: "Player", script: "res://scripts/Player.ts", props: { position: [120, 560] } });
await t("add_to_group", { path: "Player", group: "player" });
await t("add_node", { parent: "Player", type: "CollisionShape2D", props: { size: [28, 48] } });
await t("add_node", { parent: "Player", type: "ColorRect", name: "Look", props: { size: [28, 48], color: "#ebcb8b" } });
await t("add_node", { parent: "Player", type: "Area2D", name: "Hitbox" });
await t("add_node", { parent: "Player/Hitbox", type: "CollisionShape2D", props: { size: [30, 50] } });
await t("add_node", {
  parent: "Player",
  type: "Camera2D",
  props: { limitLeft: -32, limitRight: 2432, limitTop: -200, limitBottom: 672, positionSmoothingEnabled: true },
});
await t("add_node", { parent: ".", type: "CanvasLayer", name: "Hud" });
await t("add_node", { parent: "Hud", type: "Label", name: "Score", props: { text: "Coins: 0   Deaths: 0", position: [24, 18], fontSize: 22 } });

const coins: [number, number][] = [[420, 590], [520, 460], [860, 360], [1250, 430], [1450, 590], [2000, 590]];
for (const [i, [x, y]] of coins.entries()) {
  await t("instance_scene", { parent: ".", scene: "res://scenes/Coin.scene.json", name: `Coin${i + 1}`, props: { position: [x, y] } });
}
await t("instance_scene", { parent: ".", scene: "res://scenes/Enemy.scene.json", name: "Enemy1", props: { position: [1100, 590] } });
await t("instance_scene", { parent: ".", scene: "res://scenes/Enemy.scene.json", name: "Enemy2", props: { position: [2100, 590], startDirection: "right" } });

await t("connect_signal", { from: "Player", signal: "coinCollected", to: ".", method: "onCoinCollected" });
await t("connect_signal", { from: "Player", signal: "died", to: ".", method: "onPlayerDied" });
await t("save_scene");

// Smoke test: walk right for 2 seconds.
await t("play");
await t("send_input", { action: "move_right" });
console.log(await t("step", { frames: 120, watch: ["Player"] }));
await t("stop");
console.log(await t("get_tree"));
await client.close();
