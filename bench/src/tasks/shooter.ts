import type { Node } from "@loom/runtime";
import type { Probe } from "../probe.ts";
import type { BenchTask } from "../types.ts";
import { need } from "../types.ts";
import { CONTRACT_NOTE, fmt, playClean } from "./common.ts";

/** Steps until an enemy exists (at most `frames`), returns it. */
function waitForEnemy(p: Probe, frames = 180): Node {
  let enemy: Node | undefined;
  p.run(frames, () => {
    enemy = p.group("enemies")[0];
    return enemy !== undefined;
  });
  need(enemy, `no node in group "enemies" after ${frames / 60} s`);
  return enemy;
}

export const shooter: BenchTask = {
  id: "shooter",
  title: "Top-down arena shooter",
  genre: "top-down shooter",
  prompt: `Build a top-down arena shooter (no gravity): the player moves in 8 directions inside a walled arena, enemies keep spawning at the edges and chase the player, and the player shoots them. Use plain colored shapes.

Acceptance contract:
- The arena is the project's main scene. Save everything before you finish.
- Add an input action "shoot" to the project (bound to Space and/or J).
- The player is a CharacterBody2D named "Player" in the group "player". move_left/move_right/move_up/move_down move it; no gravity, it stays still without input.
- Enemies are nodes in the group "enemies". A new one spawns at least every 2 seconds, starting within the first 2 seconds, and each moves toward the player.
- Holding "shoot" fires bullets (nodes in the group "bullets") in the direction the player last moved (right before the first move).
- A bullet that hits an enemy removes both and adds 1 to the number field \`score\` on the scene root's script.
- An enemy touching the player sets the boolean field \`gameOver\` on the scene root's script to true.
- A Label on screen shows the score.

${CONTRACT_NOTE}`,

  async check(p, r) {
    await r.run("plays without errors", () => playClean(p, 30));
    await r.run('project has a "shoot" action', () => {
      need(p.actions.includes("shoot"), `actions: ${p.actions.join(", ")}`);
    });
    await r.run("Player is a CharacterBody2D in group player", () => {
      const pl = p.get("Player");
      need(pl.is("CharacterBody2D"), `Player is a ${pl.typeName}`);
      need(pl.isInGroup("player"), `Player's groups: ${pl.getGroups().join(", ") || "none"}`);
    });
    await r.run("no gravity: Player stays still without input", async () => {
      await p.play();
      const pl = p.get("Player");
      p.step(2);
      const a = p.pos(pl);
      p.step(45);
      const b = p.pos(pl);
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      need(d < 3, `drifted ${fmt(d)} px in 0.75 s`);
    });
    await r.run("moves up and right", async () => {
      await p.play();
      const pl = p.get("Player");
      p.step(2);
      const a = p.pos(pl);
      p.press("move_up");
      p.step(20);
      p.release("move_up");
      const b = p.pos(pl);
      p.press("move_right");
      p.step(20);
      p.release("move_right");
      const c = p.pos(pl);
      need(a.y - b.y > 30, `move_up moved y by ${fmt(b.y - a.y)}`);
      need(c.x - b.x > 30, `move_right moved x by ${fmt(c.x - b.x)}`);
    });
    await r.run("enemies spawn within 2 s and chase the player", async () => {
      await p.play();
      const enemy = waitForEnemy(p, 130);
      const pl = p.get("Player");
      const d0 = p.dist(enemy, pl);
      p.step(30);
      need(p.isAlive(enemy), "the enemy disappeared");
      const d1 = p.dist(enemy, pl);
      need(d1 < d0 - 10, `distance ${fmt(d0)} -> ${fmt(d1)} over 0.5 s`);
      return `closed ${fmt(d0 - d1)} px in 0.5 s`;
    });
    await r.run("enemies keep spawning", async () => {
      await p.play();
      let max = 0;
      p.run(300, () => {
        max = Math.max(max, p.group("enemies").length);
      });
      need(max >= 2, `at most ${max} enemies at once in 5 s`);
    });
    await r.run("holding shoot fires bullets that travel", async () => {
      await p.play();
      const pl = p.get("Player");
      p.step(2);
      p.press("shoot");
      let bullet: Node | undefined;
      p.run(20, () => {
        bullet = p.group("bullets")[0];
        return bullet !== undefined;
      });
      p.release("shoot");
      need(bullet, 'no node in group "bullets" after holding shoot for 1/3 s');
      const d0 = p.dist(bullet, pl);
      p.step(10);
      need(p.isAlive(bullet), "the bullet vanished within 10 frames");
      const d1 = p.dist(bullet, pl);
      need(d1 - d0 > 30, `bullet distance from player ${fmt(d0)} -> ${fmt(d1)} over 10 frames`);
    });
    await r.run("a bullet kills an enemy and scores", async () => {
      await p.play();
      const pl = p.get("Player");
      const enemy = waitForEnemy(p);
      for (const e of p.group("enemies")) if (e !== enemy) e.queueFree();
      p.tap("move_right", 2);
      const at = p.pos(pl);
      p.setPos(enemy, at.x + 220, at.y);
      const before = p.num(p.root, "score");
      p.press("shoot");
      p.run(90, () => p.num(p.root, "score") > before);
      p.release("shoot");
      need(p.num(p.root, "score") === before + 1, `score ${before} -> ${p.num(p.root, "score")}`);
      need(!p.isAlive(enemy), "the enemy is still alive");
      need(p.field(p.root, "gameOver") === false, "gameOver became true");
    });
    await r.run("a Label shows the score", () => {
      const score = p.num(p.root, "score");
      const texts = p.labelTexts();
      need(
        score > 0 && texts.some((t) => t.includes(String(score))),
        `score=${score}, labels: ${JSON.stringify(texts)}`,
      );
    });
    await r.run("an enemy touching the player ends the game", async () => {
      await p.play();
      const enemy = waitForEnemy(p);
      need(p.field(p.root, "gameOver") === false, "gameOver is already true");
      const at = p.pos(p.get("Player"));
      p.setPos(enemy, at.x, at.y);
      p.step(10);
      need(
        p.field(p.root, "gameOver") === true,
        `gameOver is ${JSON.stringify(p.field(p.root, "gameOver"))}`,
      );
    });
  },

  async reference(t) {
    const project = JSON.parse(await t("read_file", { path: "res://loom.project.json" })) as {
      input: Record<string, string[]>;
    };
    project.input.shoot = ["Space", "KeyJ"];
    await t("write_file", {
      path: "res://loom.project.json",
      content: JSON.stringify(project, null, 2) + "\n",
    });
    await t("write_script", {
      path: "res://scripts/Player.ts",
      source: `import { CharacterBody2D, Input, Vector2, prop } from "@loom/runtime";

export class Player extends CharacterBody2D {
  @prop speed = 260;
  facing = new Vector2(1, 0);

  override physicsProcess(_delta: number) {
    const dir = Input.getVector("move_left", "move_right", "move_up", "move_down");
    if (dir.length() > 0) this.facing = dir.normalized();
    this.velocity = dir.mul(this.speed);
    this.moveAndSlide();
  }
}
`,
    });
    await t("write_script", {
      path: "res://scripts/Arena.ts",
      source: `import { Area2D, CollisionShape2D, Color, ColorRect, Input, Label, Node2D, Vector2, prop } from "@loom/runtime";
import type { Player } from "./Player";

export class Arena extends Node2D {
  @prop spawnInterval = 1.2;
  @prop enemySpeed = 90;
  @prop bulletSpeed = 700;
  score = 0;
  gameOver = false;
  private spawnTimer = 1;
  private cooldown = 0;
  private bullets = new Map<Area2D, Vector2>();

  override physicsProcess(delta: number) {
    if (this.gameOver) return;
    const player = this.$<Player>("Player");
    this.spawnTimer += delta;
    if (this.spawnTimer >= this.spawnInterval) {
      this.spawnTimer = 0;
      this.spawnEnemy();
    }
    for (const e of this.getTree().getNodesInGroup<Area2D>("enemies")) {
      e.position = e.position.add(e.position.directionTo(player.position).mul(this.enemySpeed * delta));
    }
    this.cooldown -= delta;
    if (Input.isActionPressed("shoot") && this.cooldown <= 0) {
      this.cooldown = 0.15;
      const b = this.makeArea(10, "#ebcb8b", "bullets");
      b.position = player.position.add(player.facing.mul(24));
      this.bullets.set(b, player.facing.mul(this.bulletSpeed));
      b.areaEntered.connect((other) => {
        if (!other.isInGroup("enemies") || other.isQueuedForDeletion() || b.isQueuedForDeletion()) return;
        other.queueFree();
        this.removeBullet(b);
        this.score++;
        this.$<Label>("Hud/Score").text = "Score: " + this.score;
      });
    }
    for (const [b, v] of this.bullets) {
      b.position = b.position.add(v.mul(delta));
      if (Math.abs(b.position.x - 576) > 700 || Math.abs(b.position.y - 324) > 450) this.removeBullet(b);
    }
  }

  private removeBullet(b: Area2D) {
    this.bullets.delete(b);
    b.queueFree();
  }

  private spawnEnemy() {
    const rng = this.getTree().rng;
    const side = rng.randiRange(0, 3);
    const x = side === 0 ? 40 : side === 1 ? 1112 : rng.randfRange(40, 1112);
    const y = side === 2 ? 40 : side === 3 ? 608 : rng.randfRange(40, 608);
    const e = this.makeArea(28, "#bf616a", "enemies");
    e.position = new Vector2(x, y);
    e.bodyEntered.connect((body) => {
      if (body.isInGroup("player")) this.gameOver = true;
    });
  }

  private makeArea(size: number, color: string, group: string): Area2D {
    const a = new Area2D();
    const shape = new CollisionShape2D();
    shape.shape = "circle";
    shape.radius = size / 2;
    a.addChild(shape);
    const look = new ColorRect();
    look.size = new Vector2(size, size);
    look.color = Color.fromHex(color);
    a.addChild(look);
    a.addToGroup(group);
    this.addChild(a);
    return a;
  }
}
`,
    });
    await t("new_scene", { path: "res://scenes/Arena.scene.json", rootName: "Arena", main: true });
    await t("attach_script", { path: ".", script: "res://scripts/Arena.ts" });
    await t("add_node", {
      parent: ".",
      type: "CharacterBody2D",
      name: "Player",
      script: "res://scripts/Player.ts",
      props: { position: [576, 324] },
      children: [
        { type: "CollisionShape2D", props: { shape: "circle", radius: 14 } },
        { type: "ColorRect", props: { size: [28, 28], color: "#88c0d0" } },
      ],
    });
    await t("add_to_group", { path: "Player", group: "player" });
    for (const [name, x, y, w, h] of [
      ["Top", 576, 0, 1152, 16],
      ["Bottom", 576, 648, 1152, 16],
      ["Left", 0, 324, 16, 648],
      ["Right", 1152, 324, 16, 648],
    ] as const) {
      await t("add_node", {
        parent: ".",
        type: "StaticBody2D",
        name,
        props: { position: [x, y] },
        children: [
          { type: "CollisionShape2D", props: { size: [w, h] } },
          { type: "ColorRect", props: { size: [w, h], color: "#4c566a" } },
        ],
      });
    }
    await t("add_node", {
      parent: ".",
      type: "CanvasLayer",
      name: "Hud",
      children: [
        { type: "Label", name: "Score", props: { text: "Score: 0", position: [20, 16], fontSize: 22 } },
      ],
    });
    await t("save_scene");
  },
};
