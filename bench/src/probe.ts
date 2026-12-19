import type { Node, SceneTree } from "@loom/runtime";
import type { EditorSession } from "@loom/commands";
import { Bridge } from "@loom/mcp/dist";

type Vec = { x: number; y: number };

/**
 * Loads a saved Loom project into a headless engine (the same bridge an agent uses, without the MCP layer)
 * and lets a check play the main scene, drive input and inspect the live game tree.
 * Checks see only what was saved to disk: unsaved edits don't count, as for a human opening the project.
 */
export class Probe {
  private logSince = 0;

  private readonly bridge: Bridge;
  readonly session: EditorSession;

  private constructor(bridge: Bridge, session: EditorSession) {
    this.bridge = bridge;
    this.session = session;
  }

  static async open(projectDir: string): Promise<Probe> {
    const bridge = new Bridge({ projectDir, serve: false, watch: false, engine: "inProcess" });
    await bridge.whenReady();
    const host = bridge.host as unknown as { session?: EditorSession };
    if (!host.session) throw new Error("Probe expected the headless host.");
    return new Probe(bridge, host.session);
  }

  get mainScene(): string | null {
    return this.bridge.project.config.mainScene ?? null;
  }

  /** Input action names from loom.project.json. */
  get actions(): string[] {
    return Object.keys(this.bridge.project.config.input ?? {});
  }

  /** Scripts that failed to compile or load. */
  get scriptErrors(): string[] {
    return [...this.session.scriptErrors].map(([p, m]) => `${p}: ${m.split("\n")[0]}`);
  }

  /** Starts (or restarts) the main scene in manual stepping mode. */
  async play(): Promise<SceneTree> {
    const main = this.mainScene;
    if (!main) throw new Error("The project has no main scene (loom.project.json mainScene).");
    this.logSince = this.session.logger.lastSeq;
    return this.session.play({ manual: true, scene: main });
  }

  get tree(): SceneTree {
    const t = this.session.gameTree;
    if (!t) throw new Error("The game isn't running.");
    return t;
  }

  get root(): Node {
    const r = this.tree.currentScene;
    if (!r) throw new Error("The game has no current scene.");
    return r;
  }

  step(frames = 1): void {
    this.session.step(frames);
  }

  press(action: string): void {
    this.session.sendInput(action, true);
  }

  release(action: string): void {
    this.session.sendInput(action, false);
  }

  /** Press for `holdFrames`, release, then wait `afterFrames`. */
  tap(action: string, holdFrames = 1, afterFrames = 0): void {
    this.press(action);
    this.step(holdFrames);
    this.release(action);
    if (afterFrames) this.step(afterFrames);
  }

  /** Steps one frame at a time, calling `each` before every frame; stops early when it returns true. */
  run(frames: number, each: (frame: number) => boolean | void): number {
    for (let i = 0; i < frames; i++) {
      if (each(i) === true) return i;
      this.step(1);
    }
    return frames;
  }

  /** First node with this name anywhere in the running scene (the scene root included). */
  find(name: string): Node | null {
    const root = this.root;
    if (root.name === name) return root;
    return root.findChild(name, true);
  }

  get(name: string): Node {
    const n = this.find(name);
    if (!n) throw new Error(`No node named "${name}" in the running scene.`);
    return n;
  }

  group(name: string): Node[] {
    return this.tree.getNodesInGroup(name).filter((n) => !n.isQueuedForDeletion());
  }

  /** All nodes of a type (by registered type name, e.g. "Label"). */
  ofType(type: string): Node[] {
    return [this.root, ...this.root.findChildren("*", undefined, true)].filter((n) => n.is(type));
  }

  /** A field, prop or getter on a node (script fields included). */
  field(node: Node, key: string): unknown {
    const rec = node as unknown as Record<string, unknown>;
    if (!(key in rec))
      throw new Error(`${node.getPath()} has no "${key}" (script: ${node.scriptPath ?? "none"}).`);
    return rec[key];
  }

  num(node: Node, key: string): number {
    const v = this.field(node, key);
    if (typeof v !== "number")
      throw new Error(`${node.getPath()}.${key} is ${JSON.stringify(v)}, expected a number.`);
    return v;
  }

  setField(node: Node, key: string, value: unknown): void {
    (node as unknown as Record<string, unknown>)[key] = value;
  }

  /** Global position of a Node2D. */
  pos(node: Node): Vec {
    const p = this.field(node, "globalPosition") as Vec;
    return { x: p.x, y: p.y };
  }

  /** Teleports a Node2D (and zeroes a body's velocity, so it doesn't carry momentum). */
  setPos(node: Node, x: number, y: number): void {
    const rec = node as unknown as { globalPosition: Vec; velocity?: Vec; linearVelocity?: Vec };
    const p = rec.globalPosition;
    p.x = x;
    p.y = y;
    rec.globalPosition = p;
    if (rec.velocity) {
      rec.velocity.x = 0;
      rec.velocity.y = 0;
    }
    if (rec.linearVelocity) {
      const v = rec.linearVelocity;
      v.x = 0;
      v.y = 0;
      rec.linearVelocity = v;
    }
  }

  dist(a: Node, b: Node): number {
    const p = this.pos(a);
    const q = this.pos(b);
    return Math.hypot(p.x - q.x, p.y - q.y);
  }

  isAlive(node: Node): boolean {
    return node.isInsideTree() && !node.isQueuedForDeletion();
  }

  /** Texts of all Label nodes in the running scene. */
  labelTexts(): string[] {
    return this.ofType("Label").map((l) => String(this.field(l, "text")));
  }

  /** Error log lines (script exceptions, engine errors) since play. */
  errors(): string[] {
    return this.session.logger
      .getEntries(this.logSince, "error")
      .map((e) => (e.source ? `[${e.source}] ${e.message}` : e.message));
  }

  async close(): Promise<void> {
    this.session.stopGame();
    await this.bridge.close();
  }
}
