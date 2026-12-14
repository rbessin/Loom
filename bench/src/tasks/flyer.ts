import type { Node } from "@loom/runtime";
import type { Probe } from "../probe.ts";
import type { BenchTask } from "../types.ts";
import { need } from "../types.ts";
import { CONTRACT_NOTE, fmt, playClean } from "./common.ts";

/** Holds the bird in the gap of the next obstacle (a perfect player). */
function autopilot(p: Probe): void {
  const bird = p.get("Bird");
  const bx = p.pos(bird).x;
  let next: Node | undefined;
  for (const o of p.group("obstacles"))
    if (p.pos(o).x > bx - 70 && (!next || p.pos(o).x < p.pos(next).x)) next = o;
  p.setPos(bird, bx, next ? p.pos(next).y : 324);
}

function waitForObstacle(p: Probe, frames: number, each?: () => void): Node {
  let o: Node | undefined;
  p.run(frames, () => {
    each?.();
    o = p.group("obstacles")[0];
    return o !== undefined;
  });
  need(o, `no node in group "obstacles" after ${fmt(frames / 60)} s`);
  return o;
}

export const flyer: BenchTask = {
  id: "flyer",
  title: "Endless flyer",
  genre: "endless runner",
  prompt: `Build an endless "flap through the gaps" game on a 1152x648 screen: a bird falls under gravity and flaps up when the player presses jump; pipe pairs with a gap scroll in from the right; passing a pair scores a point; touching a pipe or leaving the screen ends the game. Use plain colored rectangles.

Acceptance contract:
- The game is the project's main scene. Save everything before you finish.
- A node named "Bird" that falls with gravity. jump makes it flap upward.
- Each pipe pair is ONE node in the group "obstacles", positioned at the center of its gap, with the top and bottom pipes as its children. The first spawns within 2 seconds, then at least every 2.5 seconds, just off the right edge; they move left at a steady speed and are removed once off the left edge.
- The scene root's script has a number field \`score\` (+1 per pair passed) and a boolean field \`gameOver\`, set when the bird touches a pipe or leaves the screen. On game over, everything stops moving. ui_accept then restarts: score 0, gameOver false, bird back at its start, pipes cleared.
- A Label on screen shows the score.

${CONTRACT_NOTE}`,

  async check(p, r) {
    await r.run("plays without errors", () => playClean(p, 10));
    await r.run("Bird falls", async () => {
      await p.play();
      p.step(2);
      const y0 = p.pos(p.get("Bird")).y;
      p.step(30);
      const dy = p.pos(p.get("Bird")).y - y0;
      need(dy > 20, `Bird moved ${fmt(dy)} px down in 0.5 s`);
    });
    await r.run("jump flaps up", () => {
      const bird = p.get("Bird");
      const y0 = p.pos(bird).y;
      let minY = y0;
      p.press("jump");
      p.run(15, () => {
        minY = Math.min(minY, p.pos(bird).y);
      });
      p.release("jump");
      need(y0 - minY > 15, `rose ${fmt(y0 - minY)} px after jump`);
    });
    await r.run("pipe pairs spawn within 2 s and move left", async () => {
      await p.play();
      const o = waitForObstacle(p, 125, () => autopilot(p));
      const x0 = p.pos(o).x;
      need(x0 > 1000, `first obstacle appeared at x=${fmt(x0)}, expected near the right edge`);
      p.run(20, () => autopilot(p));
      const dx = x0 - p.pos(o).x;
      need(dx > 20, `obstacle moved ${fmt(dx)} px left in 1/3 s`);
    });
    await r.run("a perfect player scores and old pipes are removed", async () => {
      await p.play();
      let most = 0;
      p.run(1200, () => {
        autopilot(p);
        most = Math.max(most, p.group("obstacles").length);
      });
      need(
        p.field(p.root, "gameOver") === false,
        `gameOver became true while the bird stayed in the gaps (score ${p.num(p.root, "score")})`,
      );
      const score = p.num(p.root, "score");
      need(score >= 3, `score ${score} after 20 s`);
      need(most <= 8, `${most} obstacles alive at once: old ones aren't removed`);
      return `score ${score} in 20 s`;
    });
    await r.run("a Label shows the score", () => {
      const score = p.num(p.root, "score");
      const texts = p.labelTexts();
      need(
        score > 0 && texts.some((t) => t.includes(String(score))),
        `score=${score}, labels: ${JSON.stringify(texts)}`,
      );
    });
    await r.run("touching a pipe ends the game", async () => {
      await p.play();
      const o = waitForObstacle(p, 160, () => autopilot(p));
      p.run(30, () => autopilot(p));
      const bird = p.get("Bird");
      // Into the bottom pipe: 120 px below the gap center, at the pair's x.
      const at = p.pos(o);
      p.setPos(bird, at.x, at.y + 160);
      p.step(5);
      need(
        p.field(p.root, "gameOver") === true,
        `gameOver is ${JSON.stringify(p.field(p.root, "gameOver"))} with the bird at ${fmt(at.x)},${fmt(at.y + 160)}`,
      );
    });
    await r.run("everything stops on game over", () => {
      const o = p.group("obstacles")[0];
      need(o, "no obstacles left after game over");
      const a = p.pos(o);
      const b0 = p.pos(p.get("Bird"));
      p.step(30);
      const b = p.pos(o);
      const b1 = p.pos(p.get("Bird"));
      need(Math.abs(b.x - a.x) < 1, `obstacle moved ${fmt(b.x - a.x)} px after game over`);
      need(Math.abs(b1.y - b0.y) < 300, "bird kept moving");
    });
    await r.run("no input ends the game within 6 s", async () => {
      await p.play();
      p.run(360, () => p.field(p.root, "gameOver") === true);
      need(
        p.field(p.root, "gameOver") === true,
        `gameOver still false; Bird at y=${fmt(p.pos(p.get("Bird")).y)}`,
      );
    });
    await r.run("ui_accept restarts after game over", () => {
      p.tap("ui_accept", 1, 3);
      need(p.field(p.root, "gameOver") === false, "gameOver still true");
      need(p.num(p.root, "score") === 0, `score is ${p.num(p.root, "score")}`);
      need(p.group("obstacles").length <= 1, `${p.group("obstacles").length} obstacles after restart`);
      const y = p.pos(p.get("Bird")).y;
      need(y > 0 && y < 648, `Bird at y=${fmt(y)} after restart`);
    });
  },

  async reference(t) {
    await t("write_script", {
      path: "res://scripts/Bird.ts",
      source: `import { CharacterBody2D, Input, prop } from "@loom/runtime";

export class Bird extends CharacterBody2D {
  @prop gravity = 1400;
  @prop flap = 460;
  frozen = false;

  override physicsProcess(delta: number) {
    if (this.frozen) return;
    this.velocity.y += this.gravity * delta;
    if (Input.isActionJustPressed("jump")) this.velocity.y = -this.flap;
    this.position.y += this.velocity.y * delta;
  }
}
`,
    });
    await t("write_script", {
      path: "res://scripts/Flyer.ts",
      source: `import { Area2D, CollisionShape2D, Color, ColorRect, Input, Label, Node2D, Vector2, prop } from "@loom/runtime";
import type { Bird } from "./Bird";

export class Flyer extends Node2D {
  @prop speed = 220;
  @prop interval = 1.8;
  @prop gap = 180;
  score = 0;
  gameOver = false;
  private timer = 1.2;
  private passed = new Set<Node2D>();

  override physicsProcess(delta: number) {
    const bird = this.$<Bird>("Bird");
    if (this.gameOver) {
      if (Input.isActionJustPressed("ui_accept")) this.restart(bird);
      return;
    }
    this.timer += delta;
    if (this.timer >= this.interval) {
      this.timer = 0;
      this.spawn();
    }
    for (const o of this.getTree().getNodesInGroup<Node2D>("obstacles")) {
      o.position.x -= this.speed * delta;
      if (!this.passed.has(o) && o.position.x < bird.position.x) {
        this.passed.add(o);
        this.score++;
        this.$<Label>("Hud/Score").text = String(this.score);
      }
      if (o.position.x < -60) {
        this.passed.delete(o);
        o.queueFree();
      }
    }
    if (bird.position.y < 0 || bird.position.y > 648) this.end(bird);
  }

  private end(bird: Bird) {
    this.gameOver = true;
    bird.frozen = true;
  }

  private restart(bird: Bird) {
    for (const o of this.getTree().getNodesInGroup("obstacles")) o.queueFree();
    this.passed.clear();
    this.score = 0;
    this.gameOver = false;
    this.timer = 1.2;
    bird.position = new Vector2(240, 300);
    bird.velocity = new Vector2(0, 0);
    bird.frozen = false;
    this.$<Label>("Hud/Score").text = "0";
  }

  private spawn() {
    const rng = this.getTree().rng;
    const pair = new Node2D();
    pair.position = new Vector2(1200, rng.randfRange(160, 488));
    pair.addToGroup("obstacles");
    for (const dir of [-1, 1]) {
      const pipe = new Area2D();
      pipe.position = new Vector2(0, dir * (this.gap / 2 + 300));
      const shape = new CollisionShape2D();
      shape.size = new Vector2(70, 600);
      pipe.addChild(shape);
      const look = new ColorRect();
      look.size = new Vector2(70, 600);
      look.color = Color.fromHex("#a3be8c");
      pipe.addChild(look);
      pipe.bodyEntered.connect((body) => {
        if (body.name === "Bird") this.end(body as Bird);
      });
      pair.addChild(pipe);
    }
    this.addChild(pair);
  }
}
`,
    });
    await t("new_scene", { path: "res://scenes/Flyer.scene.json", rootName: "Flyer", main: true });
    await t("attach_script", { path: ".", script: "res://scripts/Flyer.ts" });
    await t("add_node", {
      parent: ".",
      type: "CharacterBody2D",
      name: "Bird",
      script: "res://scripts/Bird.ts",
      props: { position: [240, 300] },
      children: [
        { type: "CollisionShape2D", props: { shape: "circle", radius: 14 } },
        { type: "ColorRect", props: { size: [28, 28], color: "#ebcb8b", cornerRadius: 8 } },
      ],
    });
    await t("add_node", {
      parent: ".",
      type: "CanvasLayer",
      name: "Hud",
      children: [{ type: "Label", name: "Score", props: { text: "0", position: [560, 20], fontSize: 36 } }],
    });
    await t("save_scene");
  },
};
