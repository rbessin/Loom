import type { BenchTask } from "../../types.ts";
import { need } from "../../types.ts";
import { Probe } from "../../probe.ts";
import { CONTRACT_NOTE } from "../common.ts";
import { noReference } from "./util.ts";

export const idle: BenchTask = {
  id: "idle",
  title: "Idle clicker with save state",
  genre: "persistence",
  prompt: `Build a small idle/clicker game whose progress is saved and restored across sessions (the player closes the game and opens it again later).

Acceptance contract:
- The game is the project's main scene. Save everything before you finish.
- The scene root's script has fields \`coins\` (number), \`workers\` (number) and \`totalPlayTime\` (seconds, number).
- Action "collect" (bound to KeyC) adds 1 coin. Action "hire" (bound to KeyH) costs 10 coins and adds 1 worker (nothing happens without 10 coins). Each worker produces 1 coin per second of game time.
- \`totalPlayTime\` counts game seconds played, across all sessions.
- Action "save" (bound to KeyS) saves coins, workers and totalPlayTime. They must survive the game being stopped and the project being reopened in a new process. When the scene starts, it restores the saved values if a save exists, otherwise starts at 0 coins, 0 workers.
- Action "wipe" (bound to KeyW) deletes the save and resets everything to 0.
- Labels show coins and workers.

${CONTRACT_NOTE}`,

  async check(p, r) {
    await r.run("plays without errors", async () => {
      need(p.scriptErrors.length === 0, `script errors: ${p.scriptErrors.join("; ")}`);
      await p.play();
      p.step(3);
      p.tap("wipe", 1, 3);
      need(
        p.num(p.root, "coins") === 0 && p.num(p.root, "workers") === 0,
        `coins ${String(p.field(p.root, "coins"))}, workers ${String(p.field(p.root, "workers"))} after wipe`,
      );
    });
    await r.run("collect and hire work", () => {
      for (let i = 0; i < 12; i++) p.tap("collect", 1, 1);
      need(p.num(p.root, "coins") === 12, `coins is ${String(p.field(p.root, "coins"))} after 12 collects`);
      p.tap("hire", 1, 1);
      p.tap("hire", 1, 1);
      need(p.num(p.root, "workers") === 1, `workers is ${String(p.field(p.root, "workers"))}`);
      need(
        Math.round(p.num(p.root, "coins")) === 2,
        `coins is ${String(p.field(p.root, "coins"))} after hiring`,
      );
    });
    await r.run("workers produce coins over time", () => {
      const a = p.num(p.root, "coins");
      p.step(120); // 2 s at 60 fps
      const b = p.num(p.root, "coins");
      need(b - a >= 1.5 && b - a <= 2.5, `coins ${a} -> ${b} over 2 seconds with 1 worker`);
      need(
        p.num(p.root, "totalPlayTime") >= 2,
        `totalPlayTime is ${String(p.field(p.root, "totalPlayTime"))}`,
      );
    });
    let saved = { coins: 0, workers: 0 };
    await r.run("progress survives a restart of the scene", async () => {
      p.tap("save", 1, 1);
      saved = { coins: Math.floor(p.num(p.root, "coins")), workers: p.num(p.root, "workers") };
      await p.play();
      p.step(2);
      need(
        p.num(p.root, "workers") === saved.workers && Math.floor(p.num(p.root, "coins")) >= saved.coins,
        `after replay: coins ${String(p.field(p.root, "coins"))}, workers ${String(p.field(p.root, "workers"))}; saved ${JSON.stringify(saved)}`,
      );
    });
    await r.run("progress survives reopening the project", async () => {
      const dir = (p as unknown as { bridge: { project: { root?: string } } }).bridge.project;
      const projectDir = dir.root;
      need(typeof projectDir === "string", "can't find the project folder");
      const q = await Probe.open(projectDir);
      try {
        await q.play();
        q.step(2);
        need(
          q.num(q.root, "workers") === saved.workers && Math.floor(q.num(q.root, "coins")) >= saved.coins,
          `in a fresh engine: coins ${String(q.field(q.root, "coins"))}, workers ${String(q.field(q.root, "workers"))}; saved ${JSON.stringify(saved)}`,
        );
      } finally {
        await q.close();
      }
    });
    await r.run("wipe clears the save", async () => {
      await p.play();
      p.step(2);
      p.tap("wipe", 1, 2);
      await p.play();
      p.step(2);
      need(
        p.num(p.root, "coins") === 0 && p.num(p.root, "workers") === 0,
        `after wipe + replay: coins ${String(p.field(p.root, "coins"))}, workers ${String(p.field(p.root, "workers"))}`,
      );
      need(p.errors().length === 0, `runtime errors: ${p.errors().slice(0, 3).join(" | ")}`);
    });
  },
  reference: noReference,
};
