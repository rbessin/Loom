import {
  hotSwapLiveNode,
  InputMap,
  InputState,
  instantiateScene,
  LoomError,
  SceneTree,
  Vector2,
  walk,
  type Node,
  type PhysicsServer2D,
  type Renderer,
  type SceneFile,
} from "@loom/runtime";
import type { ScriptHost } from "./ScriptHost";

export interface GameRunnerOptions {
  /** Creates a physics server for each run. */
  createPhysics: (gravity: Vector2) => Promise<PhysicsServer2D>;
  /** Renderer for the running game (null when headless). */
  renderer?: Renderer | null;
}

/**
 * Runs a game: a fresh SceneTree, physics world and input state instantiated from a scene file,
 * advanced by `step` (manual, deterministic) or `tick` (wall clock). Godot's equivalent is the
 * game process the editor launches. The editor's play mode and the exported player both use one.
 */
export class GameRunner {
  private game: { tree: SceneTree; manual: boolean; startedFrom: string } | null = null;

  constructor(
    private readonly host: ScriptHost,
    private readonly options: GameRunnerOptions,
  ) {}

  get isPlaying(): boolean {
    return this.game !== null;
  }
  get tree(): SceneTree | null {
    return this.game?.tree ?? null;
  }
  get isManual(): boolean {
    return this.game?.manual ?? false;
  }
  setManual(manual: boolean): void {
    if (this.game) this.game.manual = manual;
  }
  get startedFrom(): string | null {
    return this.game?.startedFrom ?? null;
  }

  /** Starts a run of `file` (stopping any current one). `startedFrom` names it in logs and status. */
  async play(file: SceneFile, startedFrom: string, manual: boolean): Promise<SceneTree> {
    this.stop();
    const project = this.host.project;
    const g = project.physics.gravity;
    const physics = await this.options.createPhysics(new Vector2(g[0], g[1]));
    const tree = new SceneTree({
      physics,
      renderer: this.options.renderer ?? null,
      input: new InputState(InputMap.fromJSON(project.input)),
      logger: this.host.logger,
      seed: project.seed,
      physicsTicksPerSecond: project.physics.ticksPerSecond,
      viewportSize: new Vector2(project.display.width, project.display.height),
    });
    const { root, warnings } = instantiateScene(file, this.host.sceneContext(false), startedFrom);
    for (const w of warnings) this.host.logger.warn(w, "play");
    this.game = { tree, manual, startedFrom };
    this.host.logger.info(`Game started from ${startedFrom}${manual ? " (manual stepping)" : ""}.`, "play");
    tree.changeSceneToNode(root);
    return tree;
  }

  /** Ends the run. Returns false if nothing was running. */
  stop(): boolean {
    if (!this.game) return false;
    const t = this.game.tree;
    this.game = null;
    t.dispose();
    this.host.logger.info("Game stopped.", "play");
    return true;
  }

  /** Advances exactly `frames` physics frames (and switches to manual stepping). */
  step(frames: number): SceneTree {
    if (!this.game) throw new LoomError("The game isn't running. Call play first.");
    this.game.manual = true;
    this.game.tree.step(frames);
    return this.game.tree;
  }

  /** Advances by wall-clock time unless stepping manually. Returns whether it advanced. */
  tick(elapsed: number): boolean {
    if (!this.game || this.game.manual) return false;
    this.game.tree.advance(elapsed);
    return true;
  }

  sendInput(action: string, pressed: boolean): void {
    if (!this.game) throw new LoomError("The game isn't running. Call play first.");
    this.game.tree.input.pushAction(action, pressed);
  }

  /** A script was reloaded: running nodes using it switch to the new class and keep their state. Returns how many. */
  hotSwap(path: string, oldCtor: new () => Node): number {
    const root = this.game?.tree.currentScene;
    if (!root) return 0;
    const targets: Node[] = [];
    walk(root, (n) => {
      if (n._scriptPath === path) targets.push(n);
    });
    if (!targets.length) return 0;
    const oldFresh = new oldCtor();
    const newFresh = this.host.registry.createScripted(path);
    for (const n of targets) hotSwapLiveNode(n, oldFresh, newFresh, this.host.registry);
    oldFresh.free();
    newFresh.free();
    return targets.length;
  }
}
