import type { BenchTask } from "../../types.ts";
import { need } from "../../types.ts";
import { CONTRACT_NOTE } from "../common.ts";
import { noReference } from "./util.ts";

export const pinball: BenchTask = {
  id: "pinball",
  title: "Bumper pinball",
  genre: "physics contacts",
  prompt: `Build a simple vertical pinball-style table: a ball falls under gravity, bounces off bumpers that score points, and is lost when it falls into the drain.

Acceptance contract:
- The table is the project's main scene. Save everything before you finish. Gravity points down (+y).
- The scene root's script has fields \`score\` (starts 0) and \`balls\` (starts 3).
- The ball is a RigidBody2D named "Ball" (only one ball exists at a time). The action "launch" (bound to Space) launches it upward from its start position when it's resting there.
- At least 3 bumpers: StaticBody2D nodes in group "bumper", each with a script field \`hits\` (starts 0). Every time the Ball starts touching a bumper: that bumper's \`hits\` goes up by 1, \`score\` goes up by 100 and the ball bounces off (it must not stick or come to rest on a bumper).
- Walls keep the ball on the table (1152x648).
- An Area2D named "Drain" spans the bottom. When the Ball enters it, \`balls\` goes down by 1 and the Ball is placed back at its start position at rest. At 0 balls the game is over: a Label says "Game Over" and "launch" does nothing.
- A Label shows the score.

${CONTRACT_NOTE}`,

  async check(p, r) {
    await r.run("plays without errors", async () => {
      need(p.scriptErrors.length === 0, `script errors: ${p.scriptErrors.join("; ")}`);
      await p.play();
      p.step(5);
      need(
        p.num(p.root, "score") === 0 && p.num(p.root, "balls") === 3,
        `score ${String(p.field(p.root, "score"))}, balls ${String(p.field(p.root, "balls"))}`,
      );
      need(p.get("Ball").is("RigidBody2D"), `Ball is a ${p.get("Ball").typeName}`);
      need(p.group("bumper").length >= 3, `${p.group("bumper").length} bumpers`);
      need(p.get("Drain").is("Area2D"), `Drain is a ${p.get("Drain").typeName}`);
    });
    await r.run("project has a launch action", () => {
      need(p.actions.includes("launch"), `actions: ${p.actions.join(", ")}`);
    });
    await r.run("dropping the ball on a bumper scores 100 per contact", async () => {
      await p.play();
      p.step(3);
      const ball = p.get("Ball");
      const bumper = p.group("bumper")[0]!;
      const b = p.pos(bumper);
      p.setPos(ball, b.x, b.y - 90);
      p.step(60);
      const hits = p.num(bumper, "hits");
      const score = p.num(p.root, "score");
      need(hits >= 1, `bumper hits is ${hits} after dropping the ball on it`);
      need(
        score === 100 * p.group("bumper").reduce((s, n) => s + p.num(n, "hits"), 0),
        `score ${score} isn't 100 x total bumper hits`,
      );
      return `hits ${hits}, score ${score}`;
    });
    await r.run("the ball doesn't rest on a bumper", () => {
      const ball = p.get("Ball");
      const bumper = p.group("bumper")[0]!;
      p.step(30);
      const bp = p.pos(bumper);
      const q = p.pos(ball);
      const v = p.field(ball, "linearVelocity") as { x: number; y: number };
      need(
        !(Math.abs(q.x - bp.x) < 60 && q.y < bp.y && q.y > bp.y - 80 && Math.hypot(v.x, v.y) < 5),
        `ball resting at (${q.x.toFixed(0)}, ${q.y.toFixed(0)}) above the bumper at (${bp.x.toFixed(0)}, ${bp.y.toFixed(0)})`,
      );
    });
    let start = { x: 0, y: 0 };
    await r.run("the drain costs a ball and resets the Ball", async () => {
      await p.play();
      p.step(3);
      const ball = p.get("Ball");
      start = p.pos(ball);
      const d = p.pos(p.get("Drain"));
      p.setPos(ball, d.x, d.y - 5);
      p.step(20);
      need(p.num(p.root, "balls") === 2, `balls is ${String(p.field(p.root, "balls"))}`);
      const now = p.pos(p.get("Ball"));
      need(
        Math.hypot(now.x - start.x, now.y - start.y) < 40,
        `the Ball is at (${now.x.toFixed(0)}, ${now.y.toFixed(0)}), start was (${start.x.toFixed(0)}, ${start.y.toFixed(0)})`,
      );
    });
    await r.run("launch sends the ball up", () => {
      p.step(30);
      const ball = p.get("Ball");
      const a = p.pos(ball);
      p.tap("launch", 1, 5);
      const b = p.pos(ball);
      need(b.y < a.y - 5, `y ${a.y.toFixed(0)} -> ${b.y.toFixed(0)} after launch`);
    });
    await r.run("three drains end the game", () => {
      for (let i = 0; i < 4; i++) {
        const d = p.pos(p.get("Drain"));
        p.setPos(p.get("Ball"), d.x, d.y - 5);
        p.step(20);
      }
      need(p.num(p.root, "balls") === 0, `balls is ${String(p.field(p.root, "balls"))}`);
      need(
        p.labelTexts().some((s) => /game over/i.test(s)),
        `labels ${JSON.stringify(p.labelTexts())}`,
      );
      const a = p.pos(p.get("Ball"));
      p.tap("launch", 1, 10);
      const b = p.pos(p.get("Ball"));
      need(b.y >= a.y - 2, `launch still works after game over (y ${a.y.toFixed(0)} -> ${b.y.toFixed(0)})`);
      need(p.errors().length === 0, `runtime errors: ${p.errors().slice(0, 3).join(" | ")}`);
    });
  },
  reference: noReference,
};
