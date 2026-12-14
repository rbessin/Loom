import type { Node } from "@loom/runtime";
import type { Probe } from "../probe.ts";
import type { BenchTask } from "../types.ts";
import { need } from "../types.ts";
import { CONTRACT_NOTE, playClean } from "./common.ts";

const LEVEL = ["########", "#      #", "# @$ . #", "#  $ . #", "#      #", "########"];
const TILE = 64;
const center = (c: number, r: number) => ({ x: c * TILE + TILE / 2, y: r * TILE + TILE / 2 });

/** Grid cell of a node, or null when it isn't centered on a cell (still animating, or misplaced). */
function cell(p: Probe, n: Node): [number, number] | null {
  const { x, y } = p.pos(n);
  const c = (x - TILE / 2) / TILE;
  const r = (y - TILE / 2) / TILE;
  return Math.abs(c - Math.round(c)) < 0.05 && Math.abs(r - Math.round(r)) < 0.05
    ? [Math.round(c), Math.round(r)]
    : null;
}

const MOVE_FRAMES = 15;
function move(p: Probe, action: string): void {
  p.tap(action, 1, MOVE_FRAMES);
}

const SOLUTION = [
  "move_right",
  "move_right",
  "move_up",
  "move_left",
  "move_left",
  "move_left",
  "move_down",
  "move_down",
  "move_right",
  "move_right",
  "move_right",
];

export const sokoban: BenchTask = {
  id: "sokoban",
  title: "Box-pushing puzzle",
  genre: "grid puzzle",
  prompt: `Build a box-pushing puzzle on a grid. This exact level, where # is a wall, @ the player, $ a box and . a goal tile (spaces are floor):

${LEVEL.map((l) => "    " + l).join("\n")}

Tiles are ${TILE}x${TILE} px and the grid's top-left corner is at (0, 0), so the tile in column c, row r is centered at (c*${TILE}+${TILE / 2}, r*${TILE}+${TILE / 2}). Use plain colored squares.

Acceptance contract:
- The level is the project's main scene. Save everything before you finish.
- The player is a node named "Player"; boxes are nodes in the group "boxes"; goals are nodes in the group "goals". Their positions are tile centers as above.
- Each press of move_left/move_right/move_up/move_down moves the player one tile (holding doesn't repeat). Walking into a wall does nothing. Walking into a box pushes it one tile, unless a wall or another box is behind it, in which case nothing moves. A move may animate, but must end exactly on the tile center within ${MOVE_FRAMES} frames.
- The scene root's script has a number field \`moves\` (successful moves so far) and a boolean field \`solved\`, true once every box is on a goal.
- A Label on screen shows the move count, and says "Solved" once solved.

${CONTRACT_NOTE}`,

  async check(p, r) {
    await r.run("plays without errors", () => playClean(p, 10));
    await r.run("layout matches the level", async () => {
      await p.play();
      p.step(2);
      need(
        String(cell(p, p.get("Player"))) === "2,2",
        `Player at ${JSON.stringify(p.pos(p.get("Player")))}, expected ${JSON.stringify(center(2, 2))}`,
      );
      const boxes = p
        .group("boxes")
        .map((b) => String(cell(p, b)))
        .sort();
      need(
        JSON.stringify(boxes) === '["3,2","3,3"]',
        `boxes at cells ${JSON.stringify(boxes)}, expected 3,2 and 3,3`,
      );
      const goals = p
        .group("goals")
        .map((g) => String(cell(p, g)))
        .sort();
      need(
        JSON.stringify(goals) === '["5,2","5,3"]',
        `goals at cells ${JSON.stringify(goals)}, expected 5,2 and 5,3`,
      );
    });
    await r.run("one press moves one tile", async () => {
      await p.play();
      p.step(2);
      move(p, "move_down");
      need(
        String(cell(p, p.get("Player"))) === "2,3",
        `after move_down Player is at ${JSON.stringify(p.pos(p.get("Player")))}`,
      );
      need(p.num(p.root, "moves") === 1, `moves is ${p.num(p.root, "moves")}`);
    });
    await r.run("walls block", async () => {
      await p.play();
      p.step(2);
      move(p, "move_up");
      move(p, "move_up");
      need(
        String(cell(p, p.get("Player"))) === "2,1",
        `Player at ${JSON.stringify(p.pos(p.get("Player")))} after up, up (wall above row 1)`,
      );
      need(
        p.num(p.root, "moves") === 1,
        `moves is ${p.num(p.root, "moves")} (the blocked move must not count)`,
      );
    });
    await r.run("pushing a box into a box is blocked", async () => {
      await p.play();
      p.step(2);
      // Stand below the lower box and push up: the upper box blocks.
      move(p, "move_down");
      move(p, "move_down");
      move(p, "move_right");
      move(p, "move_up");
      need(
        String(cell(p, p.get("Player"))) === "3,4",
        `Player at ${JSON.stringify(p.pos(p.get("Player")))}, expected cell 3,4`,
      );
      const boxes = p
        .group("boxes")
        .map((b) => String(cell(p, b)))
        .sort();
      need(JSON.stringify(boxes) === '["3,2","3,3"]', `boxes moved to ${JSON.stringify(boxes)}`);
    });
    await r.run("pushes a box and is not solved early", async () => {
      await p.play();
      p.step(2);
      move(p, "move_right");
      const boxes = p
        .group("boxes")
        .map((b) => String(cell(p, b)))
        .sort();
      need(
        JSON.stringify(boxes) === '["3,3","4,2"]',
        `boxes at ${JSON.stringify(boxes)} after one push right`,
      );
      need(p.field(p.root, "solved") === false, `solved is ${JSON.stringify(p.field(p.root, "solved"))}`);
    });
    await r.run("the solution solves it", async () => {
      await p.play();
      p.step(2);
      for (const a of SOLUTION) move(p, a);
      need(
        p.field(p.root, "solved") === true,
        `solved is ${JSON.stringify(p.field(p.root, "solved"))}; boxes at ${JSON.stringify(p.group("boxes").map((b) => p.pos(b)))}`,
      );
      need(
        p.num(p.root, "moves") === SOLUTION.length,
        `moves is ${p.num(p.root, "moves")}, expected ${SOLUTION.length}`,
      );
    });
    await r.run('a Label shows moves and "Solved"', () => {
      const texts = p.labelTexts();
      need(
        texts.some((t) => t.includes(String(SOLUTION.length))),
        `labels: ${JSON.stringify(texts)}`,
      );
      need(
        texts.some((t) => /solved/i.test(t)),
        `labels: ${JSON.stringify(texts)}`,
      );
    });
  },

  async reference(t) {
    await t("write_script", {
      path: "res://scripts/Puzzle.ts",
      source: `import { Input, Label, Node2D, Vector2 } from "@loom/runtime";

const TILE = 64;
const DIRS: [string, number, number][] = [["move_left", -1, 0], ["move_right", 1, 0], ["move_up", 0, -1], ["move_down", 0, 1]];

export class Puzzle extends Node2D {
  moves = 0;
  solved = false;
  private walls = new Set<string>();

  override ready() {
    for (const w of this.getTree().getNodesInGroup<Node2D>("walls")) this.walls.add(this.key(w));
  }

  private cellOf(n: Node2D): [number, number] {
    return [Math.round((n.position.x - TILE / 2) / TILE), Math.round((n.position.y - TILE / 2) / TILE)];
  }
  private key(n: Node2D): string {
    return this.cellOf(n).join(",");
  }
  private boxAt(c: number, r: number): Node2D | undefined {
    return this.getTree().getNodesInGroup<Node2D>("boxes").find((b) => this.key(b) === c + "," + r);
  }
  private place(n: Node2D, c: number, r: number) {
    n.position = new Vector2(c * TILE + TILE / 2, r * TILE + TILE / 2);
  }

  override process(_delta: number) {
    if (this.solved) return;
    const player = this.$<Node2D>("Player");
    for (const [action, dc, dr] of DIRS) {
      if (!Input.isActionJustPressed(action)) continue;
      const [c, r] = this.cellOf(player);
      const tc = c + dc, tr = r + dr;
      if (this.walls.has(tc + "," + tr)) return;
      const box = this.boxAt(tc, tr);
      if (box) {
        const bc = tc + dc, br = tr + dr;
        if (this.walls.has(bc + "," + br) || this.boxAt(bc, br)) return;
        this.place(box, bc, br);
      }
      this.place(player, tc, tr);
      this.moves++;
      const goals = new Set(this.getTree().getNodesInGroup<Node2D>("goals").map((g) => this.key(g)));
      this.solved = this.getTree().getNodesInGroup<Node2D>("boxes").every((b) => goals.has(this.key(b)));
      this.$<Label>("Hud/Moves").text = "Moves: " + this.moves + (this.solved ? "  Solved!" : "");
      return;
    }
  }
}
`,
    });
    await t("new_scene", { path: "res://scenes/Puzzle.scene.json", rootName: "Puzzle", main: true });
    await t("attach_script", { path: ".", script: "res://scripts/Puzzle.ts" });
    const rect = (name: string, c: number, r: number, color: string, size = TILE) => ({
      type: "ColorRect",
      name,
      props: { position: [center(c, r).x, center(c, r).y], size: [size, size], color },
    });
    const walls: object[] = [];
    const goals: object[] = [];
    LEVEL.forEach((row, r) =>
      [...row].forEach((ch, c) => {
        if (ch === "#") walls.push(rect(`Wall_${c}_${r}`, c, r, "#4c566a"));
        if (ch === ".") goals.push(rect(`Goal_${c}_${r}`, c, r, "#a3be8c", 40));
      }),
    );
    await t("add_node", { parent: ".", type: "Node2D", name: "Walls", children: walls });
    await t("add_node", { parent: ".", type: "Node2D", name: "Goals", children: goals });
    for (const w of walls)
      await t("add_to_group", { path: `Walls/${(w as { name: string }).name}`, group: "walls" });
    for (const g of goals)
      await t("add_to_group", { path: `Goals/${(g as { name: string }).name}`, group: "goals" });
    await t("add_node", { parent: ".", ...rect("Box1", 3, 2, "#d08770", 52) });
    await t("add_node", { parent: ".", ...rect("Box2", 3, 3, "#d08770", 52) });
    await t("add_to_group", { path: "Box1", group: "boxes" });
    await t("add_to_group", { path: "Box2", group: "boxes" });
    await t("add_node", { parent: ".", ...rect("Player", 2, 2, "#88c0d0", 44) });
    await t("add_node", {
      parent: ".",
      type: "CanvasLayer",
      name: "Hud",
      children: [
        { type: "Label", name: "Moves", props: { text: "Moves: 0", position: [20, 400], fontSize: 22 } },
      ],
    });
    await t("save_scene");
  },
};
