import type { Probe } from "../probe.ts";
import type { BenchTask } from "../types.ts";
import { need } from "../types.ts";
import { CONTRACT_NOTE, fmt, playClean } from "./common.ts";

const W = 1152;
const H = 648;

/** Keeps the paddle under the ball (a perfect player), or away from it. */
function steerPaddle(p: Probe, mode: "follow" | "avoid"): void {
  const paddle = p.get("Paddle");
  const ball = p.pos(p.get("Ball"));
  const y = p.pos(paddle).y;
  const x = mode === "follow" ? Math.min(Math.max(ball.x, 80), W - 80) : ball.x > W / 2 ? 80 : W - 80;
  const rec = paddle as unknown as { globalPosition: { x: number; y: number } };
  const g = rec.globalPosition;
  g.x = x;
  g.y = y;
  rec.globalPosition = g;
}

export const breakout: BenchTask = {
  id: "breakout",
  title: "Brick breaker",
  genre: "arcade",
  prompt: `Build a brick-breaker game: a paddle at the bottom, a ball, and rows of bricks at the top of a ${W}x${H} screen. Use plain colored rectangles.

Acceptance contract:
- The game is the project's main scene. Save everything before you finish.
- A node named "Paddle" near the bottom, moved left/right with move_left/move_right, never leaving the screen.
- A node named "Ball" that waits on the paddle until ui_accept launches it upward. It bounces off the left, right and top edges, the paddle and the bricks, at a steady speed.
- At least 24 bricks: nodes in the group "bricks". When the ball hits one it is removed and the number field \`score\` on the scene root's script goes up by 1.
- The scene root's script has a number field \`lives\` starting at 3. When the ball falls below the bottom edge, \`lives\` goes down by 1 and the ball waits on the paddle again. At 0 lives, the boolean field \`gameOver\` becomes true.
- A Label on screen shows the score and lives.

${CONTRACT_NOTE}`,

  async check(p, r) {
    await r.run("plays without errors", () => playClean(p, 10));
    await r.run("at least 24 bricks", () => {
      const n = p.group("bricks").length;
      need(n >= 24, `${n} bricks`);
      return `${n} bricks`;
    });
    await r.run("Paddle moves and stays on screen", async () => {
      await p.play();
      const paddle = p.get("Paddle");
      p.step(2);
      const x0 = p.pos(paddle).x;
      p.press("move_right");
      p.step(20);
      p.release("move_right");
      const x1 = p.pos(paddle).x;
      need(x1 - x0 > 30, `move_right moved the paddle ${fmt(x1 - x0)} px`);
      p.press("move_left");
      p.step(400);
      p.release("move_left");
      const x2 = p.pos(paddle).x;
      need(x2 < x1 - 30, `move_left moved the paddle ${fmt(x2 - x1)} px`);
      need(x2 >= 0 && x2 <= W, `paddle center at x=${fmt(x2)} after holding left for 6 s`);
    });
    await r.run("Ball waits on the paddle", async () => {
      await p.play();
      p.step(60);
      const ball = p.pos(p.get("Ball"));
      const pad = p.pos(p.get("Paddle"));
      need(
        Math.abs(ball.x - pad.x) < 80 && pad.y - ball.y > 0 && pad.y - ball.y < 80,
        `ball at ${fmt(ball.x)},${fmt(ball.y)}, paddle at ${fmt(pad.x)},${fmt(pad.y)}`,
      );
    });
    await r.run("ui_accept launches the Ball upward", () => {
      const y0 = p.pos(p.get("Ball")).y;
      p.tap("ui_accept", 1, 20);
      const dy = y0 - p.pos(p.get("Ball")).y;
      need(dy > 50, `ball rose ${fmt(dy)} px in 1/3 s`);
    });
    await r.run("a perfect player breaks bricks without losing lives", async () => {
      await p.play();
      p.step(5);
      const bricks0 = p.group("bricks").length;
      const lives0 = p.num(p.root, "lives");
      p.tap("ui_accept", 1);
      let escaped = "";
      p.run(1200, () => {
        steerPaddle(p, "follow");
        const b = p.pos(p.get("Ball"));
        if (!escaped && (b.x < -10 || b.x > W + 10 || b.y < -10))
          escaped = `ball left the screen at ${fmt(b.x)},${fmt(b.y)}`;
      });
      need(!escaped, escaped);
      const score = p.num(p.root, "score");
      need(score >= 3, `score ${score} after 20 s`);
      need(
        p.group("bricks").length === bricks0 - score,
        `${bricks0 - p.group("bricks").length} bricks gone but score is ${score}`,
      );
      need(
        p.num(p.root, "lives") === lives0,
        `lives ${lives0} -> ${p.num(p.root, "lives")} with the paddle under the ball`,
      );
      return `score ${score} in 20 s`;
    });
    await r.run("a Label shows the score", () => {
      const score = p.num(p.root, "score");
      const texts = p.labelTexts();
      need(
        texts.some((t) => t.includes(String(score))),
        `score=${score}, labels: ${JSON.stringify(texts)}`,
      );
    });
    await r.run("missing the ball costs a life and resets it", async () => {
      await p.play();
      p.step(5);
      p.tap("ui_accept", 1);
      const lives0 = p.num(p.root, "lives");
      let lostAt = -1;
      p.run(900, (f) => {
        steerPaddle(p, "avoid");
        if (p.num(p.root, "lives") < lives0) {
          lostAt = f;
          return true;
        }
      });
      need(
        lostAt >= 0,
        `lives still ${p.num(p.root, "lives")} after 15 s with the paddle away from the ball`,
      );
      p.step(30);
      const ball = p.pos(p.get("Ball"));
      const pad = p.pos(p.get("Paddle"));
      need(
        Math.abs(ball.x - pad.x) < 80 && pad.y - ball.y < 80 && pad.y - ball.y > 0,
        `after losing a life the ball is at ${fmt(ball.x)},${fmt(ball.y)}, paddle at ${fmt(pad.x)},${fmt(pad.y)}`,
      );
    });
    await r.run("0 lives is game over", async () => {
      await p.play();
      p.step(5);
      p.run(3600, () => {
        if (p.field(p.root, "gameOver") === true) return true;
        steerPaddle(p, "avoid");
        p.press("ui_accept");
        p.step(1);
        p.release("ui_accept");
      });
      need(
        p.field(p.root, "gameOver") === true,
        `gameOver is ${JSON.stringify(p.field(p.root, "gameOver"))}, lives ${p.num(p.root, "lives")}`,
      );
      need(p.num(p.root, "lives") === 0, `lives is ${p.num(p.root, "lives")}`);
    });
  },

  async reference(t) {
    await t("write_script", {
      path: "res://scripts/Paddle.ts",
      source: `import { CharacterBody2D, Input, prop } from "@loom/runtime";

export class Paddle extends CharacterBody2D {
  @prop speed = 600;
  override physicsProcess(_delta: number) {
    this.velocity.set(Input.getAxis("move_left", "move_right") * this.speed, 0);
    this.moveAndSlide();
  }
}
`,
    });
    await t("write_script", {
      path: "res://scripts/Ball.ts",
      source: `import { CharacterBody2D, Input, Label, Node2D, Vector2, prop } from "@loom/runtime";

export class Ball extends CharacterBody2D {
  @prop speed = 420;
  attached = true;

  override physicsProcess(_delta: number) {
    const game = this.getParent() as Node2D & { score: number; lives: number; gameOver: boolean };
    const paddle = game.$<Node2D>("Paddle");
    if (game.gameOver) return;
    if (this.attached) {
      this.position = paddle.position.add(new Vector2(0, -30));
      if (Input.isActionJustPressed("ui_accept")) {
        this.attached = false;
        this.velocity = new Vector2(0.6, -1).normalized().mul(this.speed);
      }
      return;
    }
    const v = this.velocity.clone();
    this.moveAndSlide();
    let bounced = false;
    for (let i = 0; i < this.getSlideCollisionCount(); i++) {
      const c = this.getSlideCollision(i);
      const other = c.getCollider();
      if (!bounced) {
        if (other === paddle) {
          // Angle depends on where the ball hits the paddle.
          const off = (this.position.x - paddle.position.x) / 60;
          v.set(off, -1);
        } else v.copyFrom(v.bounce(c.getNormal()));
        bounced = true;
      }
      if (other && other.isInGroup("bricks") && !other.isQueuedForDeletion()) {
        other.queueFree();
        game.score++;
      }
    }
    this.velocity = v.normalized().mul(this.speed);
    if (this.position.y > 680) {
      game.lives--;
      if (game.lives <= 0) game.gameOver = true;
      this.attached = true;
      this.velocity = new Vector2(0, 0);
    }
    game.$<Label>("Hud/Status").text = "Score: " + game.score + "   Lives: " + game.lives + (game.gameOver ? "   GAME OVER" : "");
  }
}
`,
    });
    await t("write_script", {
      path: "res://scripts/Game.ts",
      source: `import { Node2D } from "@loom/runtime";

export class Game extends Node2D {
  score = 0;
  lives = 3;
  gameOver = false;
}
`,
    });
    await t("new_scene", { path: "res://scenes/Game.scene.json", rootName: "Game", main: true });
    await t("attach_script", { path: ".", script: "res://scripts/Game.ts" });
    for (const [name, x, y, w, h] of [
      ["Top", W / 2, -8, W, 16],
      ["Left", -8, H / 2, 16, H],
      ["Right", W + 8, H / 2, 16, H],
    ] as const) {
      await t("add_node", {
        parent: ".",
        type: "StaticBody2D",
        name,
        props: { position: [x, y] },
        children: [{ type: "CollisionShape2D", props: { size: [w, h] } }],
      });
    }
    await t("add_node", {
      parent: ".",
      type: "CharacterBody2D",
      name: "Paddle",
      script: "res://scripts/Paddle.ts",
      props: { position: [W / 2, 610] },
      children: [
        { type: "CollisionShape2D", props: { size: [120, 16] } },
        { type: "ColorRect", props: { size: [120, 16], color: "#88c0d0" } },
      ],
    });
    await t("add_node", {
      parent: ".",
      type: "CharacterBody2D",
      name: "Ball",
      script: "res://scripts/Ball.ts",
      props: { position: [W / 2, 580] },
      children: [
        { type: "CollisionShape2D", props: { shape: "circle", radius: 8 } },
        { type: "ColorRect", props: { size: [16, 16], color: "#eceff4", cornerRadius: 8 } },
      ],
    });
    const bricks: object[] = [];
    const colors = ["#bf616a", "#d08770", "#ebcb8b", "#a3be8c"];
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 10; col++) {
        bricks.push({
          type: "StaticBody2D",
          name: `Brick_${row}_${col}`,
          props: { position: [126 + col * 100, 80 + row * 36] },
          children: [
            { type: "CollisionShape2D", props: { size: [92, 28] } },
            { type: "ColorRect", props: { size: [92, 28], color: colors[row] } },
          ],
        });
      }
    await t("add_node", { parent: ".", type: "Node2D", name: "Bricks", children: bricks });
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 10; col++)
        await t("add_to_group", { path: `Bricks/Brick_${row}_${col}`, group: "bricks" });
    await t("add_node", {
      parent: ".",
      type: "CanvasLayer",
      name: "Hud",
      children: [
        {
          type: "Label",
          name: "Status",
          props: { text: "Score: 0   Lives: 3", position: [20, 620], fontSize: 18 },
        },
      ],
    });
    await t("save_scene");
  },
};
