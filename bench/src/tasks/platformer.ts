import type { BenchTask } from "../types.ts";
import { need } from "../types.ts";
import { callMethod, CONTRACT_NOTE, fmt, playClean, solid } from "./common.ts";

export const platformer: BenchTask = {
  id: "platformer",
  title: "Coin platformer",
  genre: "platformer",
  prompt: `Build a small side-scrolling platformer: a level with ground and a few ledges to jump between, coins to collect, and a goal flag at the end. Use plain colored rectangles for art.

Acceptance contract:
- The level is the project's main scene. Save everything before you finish.
- The player is a CharacterBody2D named "Player" in the group "player", with gravity. move_left/move_right walk, jump jumps (only from the floor).
- At least 5 coins: Area2D nodes in the group "coins". When the player touches one, it disappears and the Player script's number field \`coins\` goes up by 1.
- An Area2D named "Goal". Touching it after collecting every coin sets the boolean field \`won\` on the scene root's script to true. Before all coins are collected, touching it does nothing (\`won\` stays false).
- A Label on screen shows the current coin count.

${CONTRACT_NOTE}`,

  async check(p, r) {
    await r.run("plays without errors", () => playClean(p, 30));
    await r.run("Player is a CharacterBody2D in group player", () => {
      const pl = p.get("Player");
      need(pl.is("CharacterBody2D"), `Player is a ${pl.typeName}`);
      need(pl.isInGroup("player"), `Player's groups: ${pl.getGroups().join(", ") || "none"}`);
    });
    await r.run("Player lands on the floor", async () => {
      await p.play();
      p.step(120);
      need(
        callMethod(p.get("Player"), "isOnFloor") === true,
        `not on floor after 2 s at y=${fmt(p.pos(p.get("Player")).y)}`,
      );
    });
    await r.run("move_right walks right", () => {
      const pl = p.get("Player");
      const x0 = p.pos(pl).x;
      p.press("move_right");
      p.step(30);
      p.release("move_right");
      const dx = p.pos(pl).x - x0;
      need(dx > 40, `moved ${fmt(dx)} px in 0.5 s`);
      return `moved ${fmt(dx)} px`;
    });
    await r.run("jump rises from the floor", () => {
      const pl = p.get("Player");
      p.step(30);
      const y0 = p.pos(pl).y;
      let minY = y0;
      p.press("jump");
      p.run(40, () => {
        minY = Math.min(minY, p.pos(pl).y);
      });
      p.release("jump");
      need(y0 - minY > 40, `rose ${fmt(y0 - minY)} px`);
      return `rose ${fmt(y0 - minY)} px`;
    });
    await r.run("at least 5 coins (Area2D in group coins)", () => {
      const coins = p.group("coins");
      need(coins.length >= 5, `found ${coins.length}`);
      need(
        coins.every((c) => c.is("Area2D")),
        `types: ${coins.map((c) => c.typeName).join(", ")}`,
      );
      return `${coins.length} coins`;
    });
    await r.run("touching a coin collects it", async () => {
      await p.play();
      p.step(2);
      const pl = p.get("Player");
      const coin = p.group("coins")[0];
      need(coin, "no coins");
      const before = p.num(pl, "coins");
      const c = p.pos(coin);
      p.setPos(pl, c.x, c.y);
      p.step(6);
      need(p.num(pl, "coins") === before + 1, `coins went ${before} -> ${p.num(pl, "coins")}`);
      need(!p.isAlive(coin), "the coin is still in the tree");
    });
    await r.run("a Label shows the coin count", () => {
      const coins = p.num(p.get("Player"), "coins");
      const texts = p.labelTexts();
      need(
        texts.some((t) => t.includes(String(coins))),
        `coins=${coins}, labels: ${JSON.stringify(texts)}`,
      );
    });
    await r.run("Goal before all coins does not win", async () => {
      await p.play();
      p.step(2);
      const goal = p.get("Goal");
      need(goal.is("Area2D"), `Goal is a ${goal.typeName}`);
      const g = p.pos(goal);
      p.setPos(p.get("Player"), g.x, g.y);
      p.step(6);
      need(p.field(p.root, "won") === false, `won is ${JSON.stringify(p.field(p.root, "won"))}`);
    });
    await r.run("all coins then Goal wins", async () => {
      await p.play();
      p.step(2);
      const pl = p.get("Player");
      for (const coin of p.group("coins")) {
        const c = p.pos(coin);
        p.setPos(pl, c.x, c.y);
        p.step(4);
      }
      need(p.group("coins").length === 0, `${p.group("coins").length} coins left after touching each`);
      const g = p.pos(p.get("Goal"));
      p.setPos(pl, g.x, g.y);
      p.step(6);
      need(p.field(p.root, "won") === true, `won is ${JSON.stringify(p.field(p.root, "won"))}`);
    });
  },

  async reference(t) {
    await t("write_script", {
      path: "res://scripts/Player.ts",
      source: `import { CharacterBody2D, Input, prop } from "@loom/runtime";

export class Player extends CharacterBody2D {
  @prop speed = 240;
  @prop jumpVelocity = 620;
  @prop gravity = 1500;
  coins = 0;

  override physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }
}
`,
    });
    await t("write_script", {
      path: "res://scripts/Level.ts",
      source: `import { Area2D, Label, Node2D } from "@loom/runtime";
import type { Player } from "./Player";

export class Level extends Node2D {
  won = false;

  override ready() {
    for (const coin of this.getTree().getNodesInGroup<Area2D>("coins")) {
      coin.bodyEntered.connect((body) => {
        if (!body.isInGroup("player") || coin.isQueuedForDeletion()) return;
        (body as Player).coins++;
        coin.queueFree();
        this.$<Label>("Hud/Coins").text = "Coins: " + (body as Player).coins;
      });
    }
    this.$<Area2D>("Goal").bodyEntered.connect((body) => {
      if (body.isInGroup("player") && this.getTree().getNodesInGroup("coins").every((c) => c.isQueuedForDeletion())) this.won = true;
    });
  }
}
`,
    });
    await t("new_scene", { path: "res://scenes/Main.scene.json", rootName: "Level", main: true });
    await t("attach_script", { path: ".", script: "res://scripts/Level.ts" });
    await solid(t, ".", "Ground", 1000, 640, 2000, 64);
    await solid(t, ".", "Ledge1", 500, 500, 200, 24, "#5e81ac");
    await solid(t, ".", "Ledge2", 850, 400, 180, 24, "#5e81ac");
    await t("add_node", {
      parent: ".",
      type: "CharacterBody2D",
      name: "Player",
      script: "res://scripts/Player.ts",
      props: { position: [120, 560] },
      children: [
        { type: "CollisionShape2D", props: { size: [28, 48] } },
        { type: "ColorRect", props: { size: [28, 48], color: "#ebcb8b" } },
        { type: "Camera2D" },
      ],
    });
    await t("add_to_group", { path: "Player", group: "player" });
    const coins = [
      [350, 580],
      [500, 460],
      [850, 360],
      [1200, 580],
      [1500, 580],
    ];
    for (const [i, [x, y]] of coins.entries()) {
      await t("add_node", {
        parent: ".",
        type: "Area2D",
        name: `Coin${i + 1}`,
        props: { position: [x, y] },
        children: [
          { type: "CollisionShape2D", props: { shape: "circle", radius: 12 } },
          { type: "ColorRect", props: { size: [16, 16], color: "#f1c40f" } },
        ],
      });
      await t("add_to_group", { path: `Coin${i + 1}`, group: "coins" });
    }
    await t("add_node", {
      parent: ".",
      type: "Area2D",
      name: "Goal",
      props: { position: [1850, 560] },
      children: [
        { type: "CollisionShape2D", props: { size: [32, 96] } },
        { type: "ColorRect", props: { size: [32, 96], color: "#a3be8c" } },
      ],
    });
    await t("add_node", {
      parent: ".",
      type: "CanvasLayer",
      name: "Hud",
      children: [
        { type: "Label", name: "Coins", props: { text: "Coins: 0", position: [20, 16], fontSize: 22 } },
      ],
    });
    await t("save_scene");
  },
};
