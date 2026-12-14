import type { Node } from "@loom/runtime";
import type { Probe } from "../probe.ts";
import type { BenchTask } from "../types.ts";
import { need } from "../types.ts";
import { CONTRACT_NOTE, fmt, playClean } from "./common.ts";

function displacement(p: Probe, nodes: Node[], start: Map<Node, { x: number; y: number }>): number[] {
  return nodes.map((n) => {
    const a = start.get(n)!;
    const b = p.pos(n);
    return Math.hypot(b.x - a.x, b.y - a.y);
  });
}

export const tower: BenchTask = {
  id: "tower",
  title: "Knock down the tower",
  genre: "physics toy",
  prompt: `Build a physics toy: a tower or pyramid of stacked boxes on the ground, and a heavy ball on the left that the player launches at it to knock it over. Use plain colored shapes.

Acceptance contract:
- The scene is the project's main scene. Save everything before you finish.
- At least 10 boxes: RigidBody2D nodes in the group "boxes", stacked on a static ground. Untouched, the stack must stay standing: no box moves more than 8 px during the first 3 seconds.
- A RigidBody2D named "Ball" that rests until launched. Pressing ui_accept launches it to the right, toward the stack.
- After the launch, at least 3 boxes end up more than 30 px from where they started within 4 seconds.
- A Label on screen tells the player to press Enter to launch.

${CONTRACT_NOTE}`,

  async check(p, r) {
    await r.run("plays without errors", () => playClean(p, 10));
    await r.run("at least 10 RigidBody2D boxes", () => {
      const boxes = p.group("boxes");
      need(boxes.length >= 10, `${boxes.length} boxes`);
      need(
        boxes.every((b) => b.is("RigidBody2D")),
        `types: ${[...new Set(boxes.map((b) => b.typeName))].join(", ")}`,
      );
      return `${boxes.length} boxes`;
    });
    await r.run("the stack stands for 3 s", async () => {
      await p.play();
      const boxes = p.group("boxes");
      const start = new Map(boxes.map((b) => [b, p.pos(b)]));
      p.step(180);
      const d = displacement(p, boxes, start);
      const worst = Math.max(...d);
      need(worst <= 8, `a box moved ${fmt(worst)} px without being touched`);
      return `max drift ${fmt(worst)} px`;
    });
    await r.run("Ball is a RigidBody2D at rest before launch", () => {
      const ball = p.get("Ball");
      need(ball.is("RigidBody2D"), `Ball is a ${ball.typeName}`);
      const a = p.pos(ball);
      p.step(30);
      const b = p.pos(ball);
      need(
        Math.hypot(b.x - a.x, b.y - a.y) < 3,
        `Ball moved ${fmt(Math.hypot(b.x - a.x, b.y - a.y))} px before launch`,
      );
    });
    await r.run("ui_accept launches the Ball to the right", async () => {
      await p.play();
      p.step(30);
      const ball = p.get("Ball");
      const x0 = p.pos(ball).x;
      p.tap("ui_accept", 1, 20);
      const dx = p.pos(ball).x - x0;
      need(dx > 40, `Ball moved ${fmt(dx)} px right in 1/3 s`);
    });
    await r.run("the launch knocks over at least 3 boxes", async () => {
      await p.play();
      p.step(30);
      const boxes = p.group("boxes");
      const start = new Map(boxes.map((b) => [b, p.pos(b)]));
      p.tap("ui_accept", 1, 240);
      const moved = displacement(p, boxes, start).filter((d) => d > 30).length;
      need(moved >= 3, `${moved} boxes moved more than 30 px`);
      return `${moved}/${boxes.length} boxes knocked`;
    });
    await r.run("a Label explains the control", () => {
      const texts = p.labelTexts();
      need(
        texts.some((t) => /enter|launch|press/i.test(t)),
        `labels: ${JSON.stringify(texts)}`,
      );
    });
  },

  async reference(t) {
    await t("write_script", {
      path: "res://scripts/Ball.ts",
      source: `import { Input, RigidBody2D, Vector2, prop } from "@loom/runtime";

export class Ball extends RigidBody2D {
  @prop launchSpeed = 900;
  private launched = false;

  override physicsProcess(_delta: number) {
    if (!this.launched && Input.isActionJustPressed("ui_accept")) {
      this.launched = true;
      this.linearVelocity = new Vector2(this.launchSpeed, -120);
    }
  }
}
`,
    });
    await t("new_scene", { path: "res://scenes/Toy.scene.json", rootName: "Toy", main: true });
    await t("add_node", {
      parent: ".",
      type: "StaticBody2D",
      name: "Ground",
      props: { position: [576, 620] },
      children: [
        { type: "CollisionShape2D", props: { size: [1400, 56] } },
        { type: "ColorRect", props: { size: [1400, 56], color: "#4c566a" } },
      ],
    });
    const size = 40;
    let i = 0;
    // Pyramid of 4-3-2-1 plus a column of 2 on the side: 12 boxes.
    const rows = [4, 3, 2, 1];
    for (let row = 0; row < rows.length; row++) {
      for (let k = 0; k < rows[row]!; k++) {
        const x = 800 + k * size + (row * size) / 2;
        const y = 592 - size / 2 - row * size;
        i++;
        await t("add_node", {
          parent: ".",
          type: "RigidBody2D",
          name: `Box${i}`,
          props: { position: [x, y], mass: 0.5 },
          children: [
            { type: "CollisionShape2D", props: { size: [size, size] } },
            { type: "ColorRect", props: { size: [size, size], color: "#d08770" } },
          ],
        });
        await t("add_to_group", { path: `Box${i}`, group: "boxes" });
      }
    }
    for (let k = 0; k < 2; k++) {
      i++;
      await t("add_node", {
        parent: ".",
        type: "RigidBody2D",
        name: `Box${i}`,
        props: { position: [1000, 572 - k * size], mass: 0.5 },
        children: [
          { type: "CollisionShape2D", props: { size: [size, size] } },
          { type: "ColorRect", props: { size: [size, size], color: "#ebcb8b" } },
        ],
      });
      await t("add_to_group", { path: `Box${i}`, group: "boxes" });
    }
    await t("add_node", {
      parent: ".",
      type: "RigidBody2D",
      name: "Ball",
      script: "res://scripts/Ball.ts",
      props: { position: [200, 562], mass: 5 },
      children: [
        { type: "CollisionShape2D", props: { shape: "circle", radius: 30 } },
        { type: "ColorRect", props: { size: [60, 60], color: "#bf616a", cornerRadius: 30 } },
      ],
    });
    await t("add_node", {
      parent: ".",
      type: "CanvasLayer",
      name: "Hud",
      children: [
        { type: "Label", props: { text: "Press Enter to launch", position: [20, 16], fontSize: 22 } },
      ],
    });
    await t("save_scene");
  },
};
