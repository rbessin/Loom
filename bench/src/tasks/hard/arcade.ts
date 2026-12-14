import type { BenchTask } from "../../types.ts";
import { need } from "../../types.ts";
import { CONTRACT_NOTE } from "../common.ts";
import { noReference, waitForRoot } from "./util.ts";

export const arcade: BenchTask = {
  id: "arcade",
  title: "Arcade flow (menu, game, game over)",
  genre: "multi-scene flow",
  prompt: `Build a tiny top-down dodge-and-collect game with a full screen flow: title menu, game, game-over screen, back to the menu.

Acceptance contract:
- Three separate scene files: res://scenes/Menu.scene.json (root named "Menu", the project's main scene), res://scenes/Game.scene.json (root named "Game") and res://scenes/GameOver.scene.json (root named "GameOver"). Save everything before you finish.
- Menu: a Label with the game's title. ui_accept switches the running game to the Game scene.
- Game: the root's script has fields \`score\` (starts 0) and \`lives\` (starts 3). A CharacterBody2D named "Player" moves with ui_left / ui_right / ui_up / ui_down (no gravity).
- Nodes in group "coin" are collectibles: when the Player touches one, \`score\` goes up by 1 and the coin is removed. Start with at least 3 coins.
- Nodes in group "hazard" hurt: when the Player touches one, \`lives\` goes down by 1 and the Player goes back to its start position. Start with at least 1 hazard.
- When \`lives\` reaches 0, the game switches to the GameOver scene, whose Label shows the final score (the number). The final score must survive the scene change.
- GameOver: ui_accept switches back to the Menu scene. Starting a new game from there starts again with score 0 and 3 lives.

${CONTRACT_NOTE}`,

  async check(p, r) {
    await r.run("main scene is the Menu", async () => {
      need(p.scriptErrors.length === 0, `script errors: ${p.scriptErrors.join("; ")}`);
      await p.play();
      p.step(3);
      need(p.root.name === "Menu", `running scene root is "${p.root.name}"`);
      need(
        p.labelTexts().some((s) => s.trim().length > 0),
        "the menu has no Label text",
      );
    });
    await r.run("ui_accept starts the Game", () => {
      p.tap("ui_accept", 1, 3);
      waitForRoot(p, "Game");
      need(
        p.num(p.root, "score") === 0 && p.num(p.root, "lives") === 3,
        `score ${String(p.field(p.root, "score"))}, lives ${String(p.field(p.root, "lives"))}`,
      );
      need(p.group("coin").length >= 3, `${p.group("coin").length} coins`);
      need(p.group("hazard").length >= 1, `${p.group("hazard").length} hazards`);
    });
    await r.run("the Player moves with the arrows", () => {
      const pl = p.get("Player");
      const a = p.pos(pl);
      p.press("ui_right");
      p.step(20);
      p.release("ui_right");
      p.step(1);
      const b = p.pos(pl);
      need(b.x > a.x + 5, `x ${a.x.toFixed(1)} -> ${b.x.toFixed(1)}`);
    });
    await r.run("touching a coin scores and removes it", () => {
      const pl = p.get("Player");
      const coin = p.group("coin")[0]!;
      const c = p.pos(coin);
      p.setPos(pl, c.x, c.y);
      p.step(6);
      need(p.num(p.root, "score") === 1, `score is ${String(p.field(p.root, "score"))}`);
      need(!p.isAlive(coin), "the coin is still in the tree");
    });
    let finalScore = 1;
    await r.run("touching a hazard costs a life and resets the Player", () => {
      const pl = p.get("Player");
      const start = p.pos(pl);
      p.step(10); // leave invulnerability windows, if any
      const hz = p.group("hazard")[0]!;
      const h = p.pos(hz);
      p.setPos(pl, h.x, h.y);
      p.step(6);
      need(p.num(p.root, "lives") === 2, `lives is ${String(p.field(p.root, "lives"))}`);
      const now = p.pos(pl);
      need(
        Math.hypot(now.x - h.x, now.y - h.y) > 20,
        `the Player is still on the hazard at (${now.x.toFixed(0)}, ${now.y.toFixed(0)}), start (${start.x.toFixed(0)}, ${start.y.toFixed(0)})`,
      );
      finalScore = p.num(p.root, "score");
    });
    await r.run("losing all lives shows GameOver with the score", () => {
      for (let i = 0; i < 6 && p.tree.currentScene?.name === "Game"; i++) {
        p.step(90); // outlast any invulnerability
        const pl = p.find("Player");
        const hz = p.group("hazard")[0];
        if (!pl || !hz) break;
        const h = p.pos(hz);
        p.setPos(pl, h.x, h.y);
        p.step(6);
      }
      waitForRoot(p, "GameOver");
      const texts = p.labelTexts();
      need(
        texts.some((s) => new RegExp(`(^|\\D)${finalScore}(\\D|$)`).test(s)),
        `final score ${finalScore}, labels ${JSON.stringify(texts)}`,
      );
    });
    await r.run("ui_accept returns to the Menu", () => {
      p.tap("ui_accept", 1, 3);
      waitForRoot(p, "Menu");
    });
    await r.run("a second game starts fresh", () => {
      p.tap("ui_accept", 1, 3);
      waitForRoot(p, "Game");
      need(
        p.num(p.root, "score") === 0 && p.num(p.root, "lives") === 3,
        `score ${String(p.field(p.root, "score"))}, lives ${String(p.field(p.root, "lives"))}`,
      );
      need(p.group("coin").length >= 3, `${p.group("coin").length} coins (was a coin freed for good?)`);
      const errs = p.errors();
      need(errs.length === 0, `runtime errors: ${errs.slice(0, 3).join(" | ")}`);
    });
  },
  reference: noReference,
};
