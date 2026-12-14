import type { Probe } from "../probe.ts";
import type { BenchTask } from "../types.ts";
import { need } from "../types.ts";
import { CONTRACT_NOTE, playClean } from "./common.ts";

const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["S", "H", "D", "C"];
const CANONICAL = SUITS.flatMap((s) => RANKS.map((r) => r + s));
const CARD = /^(A|[2-9]|10|J|Q|K)[SHDC]$/;

function total(hand: string[]): number {
  let sum = 0;
  let aces = 0;
  for (const c of hand) {
    const r = c.slice(0, -1);
    if (r === "A") {
      aces++;
      sum += 11;
    } else sum += r === "J" || r === "Q" || r === "K" ? 10 : Number(r);
  }
  while (sum > 21 && aces-- > 0) sum -= 10;
  return sum;
}

interface Table {
  deck: string[];
  player: string[];
  dealer: string[];
  state: unknown;
}

function table(p: Probe): Table {
  const arr = (k: string) => {
    const v = p.field(p.root, k);
    need(Array.isArray(v), `root.${k} is ${JSON.stringify(v)}, expected an array of card strings`);
    return [...(v as unknown[])].map(String);
  };
  return {
    deck: arr("deck"),
    player: arr("playerHand"),
    dealer: arr("dealerHand"),
    state: p.field(p.root, "state"),
  };
}

function expectedOutcome(t: Table): string {
  const pl = total(t.player);
  const dl = total(t.dealer);
  if (pl > 21) return "lost";
  if (dl > 21 || pl > dl) return "won";
  return pl === dl ? "push" : "lost";
}

export const blackjack: BenchTask = {
  id: "blackjack",
  title: "Blackjack",
  genre: "card game",
  prompt: `Build a simple single-player blackjack table against a dealer, played with the keyboard. Show the cards as colored rectangles with Labels (rank and suit), plus totals and the round's result.

Acceptance contract:
- The table is the project's main scene. Save everything before you finish.
- Add input actions "hit" (bound to KeyH) and "stand" (bound to KeyS). ui_accept starts the next round.
- The scene root's script has these fields: \`deck\`, \`playerHand\`, \`dealerHand\` (arrays of card strings) and \`state\` ("playing", "won", "lost" or "push").
- Cards are strings of rank + suit: ranks A 2 3 4 5 6 7 8 9 10 J Q K, suits S H D C (e.g. "AS", "10H", "QD").
- When the scene starts: build a 52-card deck, shuffle it with the scene tree's seeded random number generator (this.getTree().rng) so runs are reproducible, and deal two cards each to the player and the dealer, taken from \`deck\`. \`state\` is "playing".
- Card values: 2-10 face value, J/Q/K 10, A 11 or 1 (whichever is best).
- hit: the player takes a card from the deck. Over 21 ends the round as "lost" right away.
- stand: the dealer takes cards until their total is 17 or more, then: dealer over 21 or player higher is "won", equal is "push", otherwise "lost".
- hit and stand do nothing when the round is over. ui_accept after a round deals a new round from the remaining deck (rebuild and reshuffle the full deck first if fewer than 15 cards remain).
- Labels show the player's total and, once the round is over, the result (won / lost / push).

${CONTRACT_NOTE}`,

  async check(p, r) {
    await r.run("plays without errors", () => playClean(p, 5));
    await r.run('project has "hit" and "stand" actions', () => {
      need(p.actions.includes("hit") && p.actions.includes("stand"), `actions: ${p.actions.join(", ")}`);
    });
    let first: Table | null = null;
    await r.run("deals 2 + 2 from a full 52-card deck", async () => {
      await p.play();
      p.step(2);
      const t = table(p);
      first = t;
      need(
        t.player.length === 2 && t.dealer.length === 2,
        `player has ${t.player.length}, dealer ${t.dealer.length} cards`,
      );
      need(t.deck.length === 48, `deck has ${t.deck.length} cards`);
      const all = [...t.deck, ...t.player, ...t.dealer];
      const bad = all.filter((c) => !CARD.test(c));
      need(bad.length === 0, `invalid cards: ${bad.slice(0, 5).join(", ")}`);
      need(new Set(all).size === 52, `${new Set(all).size} distinct cards`);
      need(t.state === "playing", `state is ${JSON.stringify(t.state)}`);
    });
    await r.run("the deck is shuffled", () => {
      need(first, "no deal");
      const order = [...first.deck].reverse();
      need(
        JSON.stringify(order) !== JSON.stringify(CANONICAL.filter((c) => order.includes(c))) &&
          JSON.stringify(first.deck) !== JSON.stringify(CANONICAL.filter((c) => first!.deck.includes(c))),
        "the deck is in sorted order",
      );
    });
    await r.run("same seed, same deal", async () => {
      need(first, "no deal");
      await p.play();
      p.step(2);
      const t = table(p);
      need(
        JSON.stringify([t.player, t.dealer]) === JSON.stringify([first.player, first.dealer]),
        `first play dealt ${JSON.stringify([first.player, first.dealer])}, second ${JSON.stringify([t.player, t.dealer])}`,
      );
    });
    await r.run("a Label shows the player's total", () => {
      const t = table(p);
      const texts = p.labelTexts();
      need(
        texts.some((s) => new RegExp(`(^|\\D)${total(t.player)}(\\D|$)`).test(s)),
        `player total ${total(t.player)}, labels: ${JSON.stringify(texts)}`,
      );
    });
    await r.run("hit takes one card from the deck", async () => {
      await p.play();
      p.step(2);
      const a = table(p);
      p.tap("hit", 1, 2);
      const b = table(p);
      need(b.player.length === 3, `player has ${b.player.length} cards after hit`);
      need(b.deck.length === a.deck.length - 1, `deck ${a.deck.length} -> ${b.deck.length}`);
      need(b.player[2] !== undefined && !b.deck.includes(b.player[2]), "the drawn card is still in the deck");
      const expected = total(b.player) > 21 ? "lost" : "playing";
      need(b.state === expected, `player total ${total(b.player)}, state ${JSON.stringify(b.state)}`);
    });
    await r.run("stand plays the dealer and scores the round", async () => {
      await p.play();
      p.step(2);
      p.tap("stand", 1, 2);
      const t = table(p);
      need(total(t.dealer) >= 17, `dealer stopped at ${total(t.dealer)} with ${t.dealer.join(" ")}`);
      need(
        t.state === expectedOutcome(t),
        `player ${total(t.player)} vs dealer ${total(t.dealer)}: state ${JSON.stringify(t.state)}, expected "${expectedOutcome(t)}"`,
      );
    });
    await r.run("a Label shows the result", () => {
      const texts = p.labelTexts();
      need(
        texts.some((s) => /won|win|lost|lose|push/i.test(s)),
        `labels: ${JSON.stringify(texts)}`,
      );
    });
    await r.run("hit and stand are ignored after the round", () => {
      const a = table(p);
      p.tap("hit", 1, 2);
      p.tap("stand", 1, 2);
      const b = table(p);
      need(
        JSON.stringify(a) === JSON.stringify(b),
        `the table changed: ${JSON.stringify(a.player)} -> ${JSON.stringify(b.player)}, state ${JSON.stringify(a.state)} -> ${JSON.stringify(b.state)}`,
      );
    });
    await r.run("30 rounds follow the rules", async () => {
      await p.play();
      p.step(2);
      const seen = new Set<string>();
      for (let round = 0; round < 30; round++) {
        let t = table(p);
        need(
          t.state === "playing" && t.player.length === 2 && t.dealer.length === 2,
          `round ${round + 1} starts with state ${JSON.stringify(t.state)}, ${t.player.length}+${t.dealer.length} cards`,
        );
        // Simple strategy: hit below 15.
        while (total(t.player) < 15 && t.state === "playing") {
          p.tap("hit", 1, 2);
          t = table(p);
        }
        if (t.state === "playing") {
          p.tap("stand", 1, 2);
          t = table(p);
          need(total(t.dealer) >= 17, `round ${round + 1}: dealer stopped at ${total(t.dealer)}`);
        }
        need(
          t.state === expectedOutcome(t),
          `round ${round + 1}: player ${t.player.join(" ")} (${total(t.player)}) vs dealer ${t.dealer.join(" ")} (${total(t.dealer)}): state ${JSON.stringify(t.state)}, expected "${expectedOutcome(t)}"`,
        );
        need(
          new Set([...t.deck, ...t.player, ...t.dealer]).size ===
            t.deck.length + t.player.length + t.dealer.length,
          `round ${round + 1}: a card appears twice`,
        );
        seen.add(String(t.state));
        p.tap("ui_accept", 1, 2);
      }
      return `outcomes seen: ${[...seen].join(", ")}`;
    });
  },

  async reference(t) {
    const project = JSON.parse(await t("read_file", { path: "res://loom.project.json" })) as {
      input: Record<string, string[]>;
    };
    project.input.hit = ["KeyH"];
    project.input.stand = ["KeyS"];
    await t("write_file", {
      path: "res://loom.project.json",
      content: JSON.stringify(project, null, 2) + "\n",
    });
    await t("write_script", {
      path: "res://scripts/Table.ts",
      source: `import { Input, Label, Node2D } from "@loom/runtime";

const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["S", "H", "D", "C"];

export class Table extends Node2D {
  deck: string[] = [];
  playerHand: string[] = [];
  dealerHand: string[] = [];
  state: "playing" | "won" | "lost" | "push" = "playing";

  override ready() {
    this.newDeck();
    this.deal();
  }

  private newDeck() {
    const rng = this.getTree().rng;
    this.deck = SUITS.flatMap((s) => RANKS.map((r) => r + s));
    for (let i = this.deck.length - 1; i > 0; i--) {
      const j = rng.randiRange(0, i);
      [this.deck[i], this.deck[j]] = [this.deck[j]!, this.deck[i]!];
    }
  }

  private draw(): string {
    return this.deck.pop()!;
  }

  private deal() {
    if (this.deck.length < 15) this.newDeck();
    this.playerHand = [this.draw()];
    this.dealerHand = [this.draw()];
    this.playerHand.push(this.draw());
    this.dealerHand.push(this.draw());
    this.state = "playing";
    this.refresh();
  }

  static total(hand: string[]): number {
    let sum = 0, aces = 0;
    for (const c of hand) {
      const r = c.slice(0, -1);
      if (r === "A") { aces++; sum += 11; } else sum += r === "J" || r === "Q" || r === "K" ? 10 : Number(r);
    }
    while (sum > 21 && aces-- > 0) sum -= 10;
    return sum;
  }

  override process(_delta: number) {
    if (this.state !== "playing") {
      if (Input.isActionJustPressed("ui_accept")) this.deal();
      return;
    }
    if (Input.isActionJustPressed("hit")) {
      this.playerHand.push(this.draw());
      if (Table.total(this.playerHand) > 21) this.state = "lost";
    } else if (Input.isActionJustPressed("stand")) {
      while (Table.total(this.dealerHand) < 17) this.dealerHand.push(this.draw());
      const p = Table.total(this.playerHand), d = Table.total(this.dealerHand);
      this.state = d > 21 || p > d ? "won" : p === d ? "push" : "lost";
    } else return;
    this.refresh();
  }

  private refresh() {
    const over = this.state !== "playing";
    this.$<Label>("Player").text = "You: " + this.playerHand.join(" ") + "  (" + Table.total(this.playerHand) + ")";
    this.$<Label>("Dealer").text = "Dealer: " + (over ? this.dealerHand.join(" ") + "  (" + Table.total(this.dealerHand) + ")" : this.dealerHand[0] + " ??");
    this.$<Label>("Result").text = over ? (this.state === "push" ? "Push" : "You " + this.state) + " - Enter for the next round" : "H: hit   S: stand";
  }
}
`,
    });
    await t("new_scene", { path: "res://scenes/Table.scene.json", rootName: "Table", main: true });
    await t("attach_script", { path: ".", script: "res://scripts/Table.ts" });
    await t("add_node", {
      parent: ".",
      type: "ColorRect",
      name: "Felt",
      props: { position: [576, 324], size: [1100, 600], color: "#2e6b3f" },
    });
    await t("add_node", {
      parent: ".",
      type: "Label",
      name: "Dealer",
      props: { position: [80, 120], fontSize: 28 },
    });
    await t("add_node", {
      parent: ".",
      type: "Label",
      name: "Player",
      props: { position: [80, 420], fontSize: 28 },
    });
    await t("add_node", {
      parent: ".",
      type: "Label",
      name: "Result",
      props: { position: [80, 560], fontSize: 22 },
    });
    await t("save_scene");
  },
};
