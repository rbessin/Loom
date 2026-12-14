import type { BenchTask } from "../../types.ts";
import { need } from "../../types.ts";
import { CONTRACT_NOTE } from "../common.ts";
import { click, noReference } from "./util.ts";

const ITEMS = [
  ["BuySword", "sword", 50],
  ["BuyShield", "shield", 30],
  ["BuyPotion", "potion", 10],
] as const;

export const shop: BenchTask = {
  id: "shop",
  title: "Mouse-driven shop",
  genre: "mouse UI",
  prompt: `Build a small item shop screen operated only with the mouse.

Acceptance contract:
- The shop is the project's main scene. Save everything before you finish. No camera (screen coordinates equal world coordinates).
- The scene root's script has fields \`gold\` (starts 100) and \`inventory\` (an array of item name strings, starts empty).
- Three clickable buttons, each a ColorRect (size at least 80x40) somewhere fully on screen (1152x648): "BuySword" (item "sword", costs 50), "BuyShield" ("shield", 30), "BuyPotion" ("potion", 10). Give each a Label with its name and price.
- A left mouse click (mouse button 0: Loom numbers buttons like the browser, 0 = left) inside a button's rectangle buys the item: if \`gold\` is enough, subtract the cost and append the item name to \`inventory\`; otherwise nothing changes. A click outside every button does nothing. One click buys once, even if the button is held down for several frames.
- A ColorRect named "SellLast" (also a button) sells the last item in \`inventory\` back for half its price (removes it, adds the gold).
- A Label shows the current gold amount (the number).
- While the mouse hovers over a buy button the player cannot afford, that button's \`color\` is different from its color when affordable (a "disabled" look).

${CONTRACT_NOTE}`,

  async check(p, r) {
    await r.run("plays without errors", async () => {
      need(p.scriptErrors.length === 0, `script errors: ${p.scriptErrors.join("; ")}`);
      await p.play();
      p.step(3);
      need(p.num(p.root, "gold") === 100, `gold is ${String(p.field(p.root, "gold"))}`);
      const inv = p.field(p.root, "inventory");
      need(Array.isArray(inv) && inv.length === 0, `inventory is ${JSON.stringify(inv)}`);
    });
    const at = (name: string) => p.pos(p.get(name));
    await r.run("buttons exist on screen", () => {
      for (const n of [...ITEMS.map((i) => i[0]), "SellLast"]) {
        const b = p.get(n);
        need(b.is("ColorRect"), `${n} is a ${b.typeName}`);
        const c = at(n);
        need(c.x > 0 && c.x < 1152 && c.y > 0 && c.y < 648, `${n} is at (${c.x}, ${c.y})`);
      }
    });
    await r.run("clicking outside buys nothing", () => {
      click(p, 2, 2);
      need(p.num(p.root, "gold") === 100, `gold is ${String(p.field(p.root, "gold"))}`);
    });
    await r.run("clicking a button buys the item", () => {
      const c = at("BuyShield");
      click(p, c.x, c.y);
      need(p.num(p.root, "gold") === 70, `gold is ${String(p.field(p.root, "gold"))} after buying a shield`);
      need(
        JSON.stringify(p.field(p.root, "inventory")) === '["shield"]',
        `inventory ${JSON.stringify(p.field(p.root, "inventory"))}`,
      );
    });
    await r.run("holding the button buys once", () => {
      const c = at("BuyPotion");
      p.tree.input.pushMouseMotion(c.x, c.y);
      p.tree.input.pushMouseButton(0, true, c.x, c.y);
      p.step(10);
      p.tree.input.pushMouseButton(0, false, c.x, c.y);
      p.step(2);
      need(p.num(p.root, "gold") === 60, `gold is ${String(p.field(p.root, "gold"))}, expected 60`);
    });
    await r.run("can't buy without enough gold", () => {
      const c = at("BuySword");
      click(p, c.x, c.y); // 60 -> 10
      need(p.num(p.root, "gold") === 10, `gold is ${String(p.field(p.root, "gold"))} after the sword`);
      click(p, c.x, c.y);
      need(p.num(p.root, "gold") === 10, `gold is ${String(p.field(p.root, "gold"))} after a second sword`);
      need(
        (p.field(p.root, "inventory") as unknown[]).length === 3,
        `inventory ${JSON.stringify(p.field(p.root, "inventory"))}`,
      );
    });
    await r.run("the gold Label updates", () => {
      need(
        p.labelTexts().some((s) => /(^|\D)10(\D|$)/.test(s)),
        `labels ${JSON.stringify(p.labelTexts())}`,
      );
    });
    await r.run("unaffordable buttons look disabled on hover", () => {
      const sword = p.get("BuySword");
      const c = at("BuySword");
      p.tree.input.pushMouseMotion(c.x, c.y);
      p.step(2);
      const poor = JSON.stringify(p.field(sword, "color"));
      const s = at("SellLast");
      click(p, s.x, s.y); // sell sword: 10 + 25 = 35
      need(
        p.num(p.root, "gold") === 35,
        `gold is ${String(p.field(p.root, "gold"))} after selling the sword`,
      );
      click(p, s.x, s.y); // sell potion: +5 = 40
      click(p, s.x, s.y); // sell shield: +15 = 55
      need(p.num(p.root, "gold") === 55, `gold is ${String(p.field(p.root, "gold"))} after selling all`);
      p.tree.input.pushMouseMotion(c.x, c.y);
      p.step(2);
      const rich = JSON.stringify(p.field(sword, "color"));
      need(poor !== rich, `BuySword color is ${rich} whether affordable or not`);
    });
    await r.run("selling with an empty inventory does nothing", () => {
      const s = at("SellLast");
      click(p, s.x, s.y);
      need(p.num(p.root, "gold") === 55, `gold is ${String(p.field(p.root, "gold"))}`);
      need(p.errors().length === 0, `runtime errors: ${p.errors().slice(0, 3).join(" | ")}`);
    });
  },
  reference: noReference,
};
