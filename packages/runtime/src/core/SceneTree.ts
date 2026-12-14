import { ResourceLibrary } from "../resources/ResourceLibrary";
import { NullAudioBackend, type AudioBackend } from "../audio/AudioBackend";
import { describeScriptError } from "./scriptErrors";
import { RandomNumberGenerator } from "../math/RandomNumberGenerator";
import { Vector2 } from "../math/Vector2";
import { InputState, _setActiveInput } from "../input/Input";
import { InputEvent } from "../input/InputEvent";
import type { PhysicsServer2D } from "../physics/PhysicsServer2D";
import { UserStorage } from "../storage/UserStorage";
import type { Renderer } from "../render/Renderer";
import { LoomError } from "./errors";
import { formatValue, Logger } from "./Logger";
import { Node } from "./Node";
import { signalContext } from "./Signal";
import { Tween } from "../animation/Tween";
import type { NodeRegistry } from "./NodeRegistry";
import type { SceneFile } from "../scene/SceneFile";
import type { SceneContext } from "../scene/sceneIO";
import { PackedScene } from "../scene/PackedScene";

/** Where a running tree finds scene files for `load()`, `changeSceneToFile()` and instancing. */
export interface SceneSource {
  registry: NodeRegistry;
  /** Returns the parsed scene file at a res:// path, or throws an error that lists what exists. */
  loadScene: (resPath: string) => SceneFile;
}

export interface SceneTreeOptions {
  /** Edit mode: lifecycle hooks and processing don't run (the editor's scene). */
  editMode?: boolean;
  physics?: PhysicsServer2D | null;
  renderer?: Renderer | null;
  input?: InputState;
  logger?: Logger;
  seed?: number;
  physicsTicksPerSecond?: number;
  maxPhysicsStepsPerFrame?: number;
  /** Viewport size in pixels (used by cameras and the renderer). */
  viewportSize?: Vector2;
  /** user:// files (saveData/loadData). Defaults to an in-memory store. */
  storage?: UserStorage;
  /** Loaded resource files (SpriteFrames). Shared between the edited scene and the game. */
  resources?: ResourceLibrary;
  /** Plays sounds (default: NullAudioBackend, which plays nothing). */
  audio?: AudioBackend;
  /** Scene files for runtime loading. Without it, `load()` and `changeSceneToFile()` throw. */
  scenes?: SceneSource | null;
}

let currentTree: SceneTree | null = null;

/** The tree whose hooks are running right now (used by print() and Input). */
export function getCurrentTree(): SceneTree | null {
  return currentTree;
}

/** Owns the node hierarchy and runs the frame loop. */
export class SceneTree {
  readonly root: Node;
  readonly editMode: boolean;
  physics: PhysicsServer2D | null;
  renderer: Renderer | null;
  readonly input: InputState;
  readonly logger: Logger;
  readonly rng: RandomNumberGenerator;
  /** The game's user:// files. Scripts use saveData/loadData; this is the raw text store. */
  readonly storage: UserStorage;
  readonly viewportSize: Vector2;
  /** Resource files (SpriteFrames) nodes can read synchronously. */
  readonly resources: ResourceLibrary;
  /** Sound output (Web Audio in the browser, NullAudioBackend headless). */
  readonly audio: AudioBackend;
  /** The last 100 sounds started (by any host), so tools can report what played. */
  readonly soundsPlayed: { seq: number; frame: number; node: string; stream: string }[] = [];
  private soundSeq = 0;

  /** @internal Called by AudioStreamPlayer.play(). */
  _recordSound(node: string, stream: string): void {
    this.soundsPlayed.push({ seq: ++this.soundSeq, frame: this.physicsFrames, node, stream });
    if (this.soundsPlayed.length > 100) this.soundsPlayed.shift();
  }

  physicsTicksPerSecond: number;
  maxPhysicsStepsPerFrame: number;
  paused = false;
  /** Draw collision shapes (renderer debug overlay). */
  debugCollisions = false;

  /** Physics steps run so far. */
  physicsFrames = 0;
  /** Process frames run so far. */
  processFrames = 0;
  /** Simulated seconds elapsed. */
  time = 0;

  private _currentScene: Node | null = null;
  private _currentPacked: PackedScene | null = null;
  private _pendingScene: PackedScene | null = null;
  private readonly scenes: SceneSource | null;
  private accumulator = 0;
  private deferred: (() => void)[] = [];
  private freeQueue: Node[] = [];
  /** Paths of nodes removed with queueFree, and the physics frame it happened (for agent-facing errors). */
  readonly freedLog = new Map<string, number>();
  private groups = new Map<string, Set<Node>>();
  private tweens: Tween[] = [];
  private byId = new Map<string, Node>();
  private listeners = new Set<(e: TreeChangeEvent) => void>();

  constructor(options: SceneTreeOptions = {}) {
    this.editMode = options.editMode ?? false;
    this.physics = options.physics ?? null;
    this.renderer = options.renderer ?? null;
    this.input = options.input ?? new InputState();
    this.logger = options.logger ?? new Logger();
    this.rng = new RandomNumberGenerator(options.seed ?? 0x10c0);
    this.storage = options.storage ?? new UserStorage();
    this.physicsTicksPerSecond = options.physicsTicksPerSecond ?? 60;
    this.maxPhysicsStepsPerFrame = options.maxPhysicsStepsPerFrame ?? 8;
    this.viewportSize = options.viewportSize?.clone() ?? new Vector2(1152, 648);
    this.resources = options.resources ?? new ResourceLibrary();
    this.audio = options.audio ?? new NullAudioBackend();
    this.scenes = options.scenes ?? null;
    this.root = new Node("root");
    this.root._tree = this;
    this.byId.set(this.root.id, this.root);
    this.physics?.attach(this);
  }

  get currentScene(): Node | null {
    return this._currentScene;
  }

  /** Replaces the current scene with `scene` right away (the old one is freed). */
  changeSceneToNode(scene: Node): void {
    const old = this._currentScene;
    if (old) old.free();
    this._currentScene = scene;
    this._currentPacked = null;
    this.root.addChild(scene);
  }

  /**
   * Switches to the scene file at `resPath` at the end of the current frame: the current scene is
   * freed and the new one is instanced and added. Throws now if the file doesn't exist.
   */
  changeSceneToFile(resPath: string): void {
    this._loadSceneFile(resPath);
    this.changeSceneToPacked(new PackedScene(resPath));
  }

  /** Switches to `packed` at the end of the current frame (see changeSceneToFile). */
  changeSceneToPacked(packed: PackedScene): void {
    if (!(packed instanceof PackedScene)) {
      throw new LoomError(`changeSceneToPacked() expects a PackedScene (from load("res://...")), got ${formatValue(packed)}.`);
    }
    if (this.editMode) throw new LoomError("Can't change scenes in edit mode. Use open_scene to edit another scene.");
    const first = this._pendingScene === null;
    this._pendingScene = packed;
    if (first) this.callDeferred(() => this.applyPendingScene());
  }

  /**
   * Restarts the current scene from its file at the end of the frame: every node is freed and built
   * again, so all runtime state resets. While playing an unsaved scene, it restarts from the state it was played with.
   */
  reloadCurrentScene(): void {
    if (!this._currentPacked) {
      throw new LoomError(
        "reloadCurrentScene(): the current scene wasn't loaded from a scene file, so there's nothing to reload. Use changeSceneToFile(path) instead.",
      );
    }
    this.changeSceneToPacked(this._currentPacked);
  }

  /** The PackedScene the current scene was built from, if any (used by reloadCurrentScene). */
  get currentScenePacked(): PackedScene | null {
    return this._currentPacked;
  }

  /** @internal Builds `packed` and makes it the current scene now (play start and deferred changes). */
  _setCurrentScenePacked(packed: PackedScene): Node {
    const root = packed._build(this, true);
    this.changeSceneToNode(root);
    this._currentPacked = packed;
    return root;
  }

  private applyPendingScene(): void {
    const packed = this._pendingScene;
    this._pendingScene = null;
    if (!packed) return;
    const from = this._currentScene?.getPath() ?? "(none)";
    try {
      const root = this._setCurrentScenePacked(packed);
      this.logger.info(`Scene changed: ${from} -> ${packed.resPath} (${root.getPath()}).`, "SceneTree");
    } catch (e) {
      this.logger.error(`Couldn't change scene to ${packed.resPath}: ${(e as Error).message}`, "SceneTree");
    }
  }

  /** @internal Parsed scene file at a res:// path; throws an agent-readable error if it's missing. */
  _loadSceneFile(resPath: string): SceneFile {
    if (!this.scenes) {
      throw new LoomError(`Can't load ${resPath}: this scene tree has no scene source. Scenes load at runtime only in a game started with play.`);
    }
    return this.scenes.loadScene(resPath);
  }

  /** @internal */
  _hasSceneFile(resPath: string): boolean {
    try {
      this._loadSceneFile(resPath);
      return true;
    } catch {
      return false;
    }
  }

  /** @internal Context for building runtime instances (live connections). */
  _sceneContext(): SceneContext {
    if (!this.scenes) this._loadSceneFile("(scene)");
    return { registry: this.scenes!.registry, loadScene: this.scenes!.loadScene, editMode: false };
  }

  get physicsDelta(): number {
    return 1 / this.physicsTicksPerSecond;
  }

  // ------------------------------------------------------------ lookup

  getNodeById(id: string): Node | null {
    return this.byId.get(id) ?? null;
  }

  /** Node at an absolute path like "/Level/Player". */
  getNode<T extends Node = Node>(path: string): T {
    const p = path.startsWith("/") ? path : `/${path}`;
    return this.root.getNode<T>(p);
  }
  getNodeOrNull<T extends Node = Node>(path: string): T | null {
    const p = path.startsWith("/") ? path : `/${path}`;
    return this.root.getNodeOrNull<T>(p);
  }

  /** Nodes in a group, in tree order. */
  getNodesInGroup<T extends Node = Node>(group: string): T[] {
    const set = this.groups.get(group);
    if (!set || set.size === 0) return [];
    const out: T[] = [];
    walk(this.root, (n) => {
      if (set.has(n)) out.push(n as T);
    });
    return out;
  }
  getFirstNodeInGroup<T extends Node = Node>(group: string): T | null {
    return this.getNodesInGroup<T>(group)[0] ?? null;
  }
  hasGroup(group: string): boolean {
    return (this.groups.get(group)?.size ?? 0) > 0;
  }
  /** Calls `method(...args)` on every node in the group that has it. */
  callGroup(group: string, method: string, ...args: unknown[]): void {
    for (const n of this.getNodesInGroup(group)) {
      const fn = (n as unknown as Record<string, unknown>)[method];
      if (typeof fn === "function") this.runGuarded(n, method, () => (fn as (...a: unknown[]) => unknown).apply(n, args));
    }
  }
  getNodeCount(): number {
    return this.byId.size - 1;
  }

  // ------------------------------------------------------------ frame loop

  /**
   * Advance by real elapsed time (seconds). Runs as many fixed physics steps as fit
   * (capped at maxPhysicsStepsPerFrame), then one process frame, then renders.
   */
  advance(elapsed: number): void {
    if (this.editMode) {
      this.renderer?.render(this);
      return;
    }
    const dt = this.physicsDelta;
    this.enter();
    try {
      this.beginFrame();
      this.accumulator += Math.min(Math.max(0, elapsed), dt * this.maxPhysicsStepsPerFrame);
      let steps = 0;
      while (this.accumulator >= dt && steps < this.maxPhysicsStepsPerFrame) {
        this.accumulator -= dt;
        this.physicsStep(dt);
        steps++;
      }
      if (steps >= this.maxPhysicsStepsPerFrame) this.accumulator = 0;
      this.processFrame(elapsed);
    } finally {
      this.leave();
    }
    this.renderer?.render(this);
  }

  /**
   * Deterministic stepping: runs exactly `frames` physics steps, each followed by a process
   * frame with the same fixed delta. Same seed + same inputs => same result.
   */
  step(frames = 1): void {
    if (this.editMode) throw new LoomError("Can't step a scene tree in edit mode. Start play mode first.");
    if (!Number.isInteger(frames) || frames < 0) throw new LoomError(`step() expects a non-negative integer, got ${frames}.`);
    const dt = this.physicsDelta;
    this.enter();
    try {
      for (let i = 0; i < frames; i++) {
        this.beginFrame();
        this.physicsStep(dt);
        this.processFrame(dt);
      }
    } finally {
      this.leave();
    }
    this.renderer?.render(this);
  }

  /** Applies queued input so presses land on the next physics step and process frame. */
  private beginFrame(): void {
    this.input._physicsFrame = this.physicsFrames + 1;
    this.input._processFrame = this.processFrames + 1;
    this.dispatchInput(this.input._flush());
  }

  private physicsStep(dt: number): void {
    this.input._inPhysics = true;
    try {
      this.physicsFrames++;
      this.input._physicsFrame = this.physicsFrames;
      this.logger.frame = this.physicsFrames;
      for (const n of this.collect("physics")) {
        if (n._freed) continue;
        if (n._internalPhysicsProcess) this._invoke(n, "_internalPhysicsProcess", dt);
        if (n.physicsProcess) this._invoke(n, "physicsProcess", dt);
      }
      this.processTweens(dt, "physics");
      if (this.physics) {
        try {
          this.physics.step(dt);
        } catch (e) {
          this.logger.error(`Physics step failed: ${formatValue(e)}`, "PhysicsServer2D");
        }
      }
      this.time += dt;
    } finally {
      this.input._inPhysics = false;
    }
  }

  private processFrame(dt: number): void {
    this.processFrames++;
    this.input._processFrame = this.processFrames;
    for (const n of this.collect("process")) {
      if (n._freed) continue;
      if (n._internalProcess) this._invoke(n, "_internalProcess", dt);
      if (n.process) this._invoke(n, "process", dt);
    }
    this.processTweens(dt, "idle");
    this.flushDeferred();
  }

  private prevTree: SceneTree | null = null;
  private enter(): void {
    this.prevTree = currentTree;
    currentTree = this;
    _setActiveInput(this.input);
    signalContext.defer = (fn) => this.deferred.push(fn);
    signalContext.reportError = (e, where) => this.logger.error(describeScriptError(e, signalContext.currentNode, this), where);
  }
  private leave(): void {
    currentTree = this.prevTree;
    _setActiveInput(this.prevTree?.input ?? null);
    signalContext.defer = null;
    signalContext.reportError = null;
  }

  private collect(kind: "process" | "physics"): Node[] {
    const out: Node[] = [];
    let needsSort = false;
    const visit = (n: Node) => {
      const has =
        kind === "process" ? n.process || n._internalProcess : n.physicsProcess || n._internalPhysicsProcess;
      if (has && this.canProcess(n)) {
        out.push(n);
        if ((kind === "process" ? n.processPriority : n.processPhysicsPriority) !== 0) needsSort = true;
      }
      for (const c of n.getChildren()) visit(c);
    };
    visit(this.root);
    if (needsSort) {
      const order = new Map(out.map((n, i) => [n, i]));
      out.sort((a, b) => {
        const pa = kind === "process" ? a.processPriority : a.processPhysicsPriority;
        const pb = kind === "process" ? b.processPriority : b.processPhysicsPriority;
        return pa - pb || order.get(a)! - order.get(b)!;
      });
    }
    return out;
  }

  canProcess(n: Node): boolean {
    switch (n._effectiveProcessMode()) {
      case "disabled":
        return false;
      case "always":
        return true;
      case "pausable":
        return !this.paused;
      case "whenPaused":
        return this.paused;
    }
  }

  private dispatchInput(events: InputEvent[]): void {
    if (events.length === 0) return;
    const nodes: Node[] = [];
    const gui: Node[] = [];
    walk(this.root, (n) => {
      if (!this.canProcess(n)) return;
      if (n.input || n.unhandledInput) nodes.push(n);
      if (n._internalGuiInput) gui.push(n);
    });
    nodes.reverse();
    // UI on top gets the pointer first: higher CanvasLayers, then the world, each in reverse tree order.
    gui.reverse();
    if (gui.length > 1) {
      const order = new Map(gui.map((n, i) => [n, i]));
      gui.sort((a, b) => guiLayer(b) - guiLayer(a) || order.get(a)! - order.get(b)!);
    }
    for (const ev of events) {
      for (const n of nodes) {
        if (ev._handled) break;
        if (n.input && !n._freed) this._invoke(n, "input", ev);
      }
      // Motion and releases reach every UI node (hover state, a held button must see its release);
      // presses stop at the first node that handles them.
      const toAll = ev.kind === "mouseMotion" || (ev.kind === "mouseButton" && !ev.pressed);
      for (const n of gui) {
        if (ev._handled && !toAll) break;
        if (!n._freed) this._invoke(n, "_internalGuiInput", ev);
      }
      for (const n of nodes) {
        if (ev._handled) break;
        if (n.unhandledInput && !n._freed) this._invoke(n, "unhandledInput", ev);
      }
    }
  }

  /** Stops the current input event from reaching other nodes. */
  setInputAsHandled(event: InputEvent): void {
    event._handled = true;
  }

  // ------------------------------------------------------------ tweens

  /**
   * Creates a tween that isn't bound to a node (it runs until it finishes, and stops while the tree
   * is paused). Usually you want `node.createTween()` instead. It starts on the next frame.
   */
  createTween(): Tween {
    if (this.editMode) throw new LoomError("Tweens only run in a playing game, not in the edited scene.");
    const t = new Tween(this, null);
    this.tweens.push(t);
    return t;
  }

  /** Tweens that are still valid (running or paused). */
  getProcessedTweens(): Tween[] {
    return this.tweens.filter((t) => t.isValid());
  }

  private processTweens(dt: number, mode: "idle" | "physics"): void {
    if (this.tweens.length === 0) return;
    let removed = false;
    // Index loop: tweens created by callbacks this frame are appended and start next frame.
    const count = this.tweens.length;
    for (let i = 0; i < count; i++) {
      const t = this.tweens[i]!;
      if (!t.isValid()) {
        removed = true;
        continue;
      }
      const bound = t._bound;
      if (bound?._freed) {
        t.kill();
        removed = true;
        continue;
      }
      if (t._processMode !== mode || !t.isRunning()) continue;
      // Like Godot: a bound node that's out of the tree (removed, not freed) pauses its tweens.
      if (bound && !bound.isInsideTree()) continue;
      if (bound ? !this.canProcess(bound) : this.paused) continue;
      try {
        if (!t.customStep(dt)) removed = true;
      } catch (e) {
        t.kill();
        removed = true;
        this.logger.error((e as Error).message, bound ? `${bound.getPath()} tween` : "tween");
      }
    }
    if (removed) this.tweens = this.tweens.filter((t) => t.isValid());
  }

  /** @internal Runs a tween callback with error isolation, attributed to the bound node. */
  _runTweenCallback(node: Node | null, fn: () => void): void {
    this.runGuarded(node ?? this.root, "tween callback", fn);
  }

  // ------------------------------------------------------------ deferred work

  callDeferred(fn: () => void): void {
    this.deferred.push(fn);
  }

  /** @internal */
  _queueFree(node: Node): void {
    this.freeQueue.push(node);
    if (this.editMode) this.flushDeferred();
  }

  /** Runs deferred calls and deletions. Called at the end of each process frame. */
  flushDeferred(): void {
    for (let guard = 0; guard < 16 && (this.deferred.length || this.freeQueue.length); guard++) {
      const calls = this.deferred;
      this.deferred = [];
      for (const fn of calls) {
        try {
          fn();
        } catch (e) {
          this.logger.error(formatValue(e), "callDeferred");
        }
      }
      const frees = this.freeQueue;
      this.freeQueue = [];
      for (const n of frees) {
        if (n === this._currentScene) this._currentScene = null;
        if (!n._freed && n.isInsideTree()) this.freedLog.set(n.getPath(), this.physicsFrames);
        n.free();
      }
    }
  }

  // ------------------------------------------------------------ hooks

  /** @internal Calls a lifecycle hook with error isolation: errors are logged, not thrown. */
  _invoke(node: Node, method: string, ...args: unknown[]): void {
    const fn = (node as unknown as Record<string, unknown>)[method];
    if (typeof fn !== "function") return;
    this.runGuarded(node, method, () => (fn as (...a: unknown[]) => unknown).apply(node, args));
  }

  private runGuarded(node: Node, method: string, fn: () => unknown): void {
    const prevNode = signalContext.currentNode;
    const prevTree = currentTree;
    signalContext.currentNode = node;
    currentTree = this;
    try {
      fn();
    } catch (e) {
      const script = node.scriptPath ? ` [${node.scriptPath}]` : "";
      this.logger.error(describeScriptError(e, node, this), `${node.getPath()}.${method}${script}`);
    } finally {
      signalContext.currentNode = prevNode;
      currentTree = prevTree;
    }
  }

  // ------------------------------------------------------------ bookkeeping

  /** @internal */
  _onNodeAdded(node: Node): void {
    walk(node, (n) => {
      const existing = this.byId.get(n.id);
      if (existing && existing !== n) {
        throw new LoomError(
          `Duplicate node id "${n.id}" (${n.name}); ids must be unique in a tree. This usually means a node was copied without giving it a new id.`,
        );
      }
      this.byId.set(n.id, n);
    });
    this.emitChange({ type: "added", node });
  }
  /** @internal */
  _onNodeRemoved(node: Node): void {
    walk(node, (n) => this.byId.delete(n.id));
    this.emitChange({ type: "removed", node });
  }
  /** @internal */
  _groupAdd(group: string, node: Node): void {
    let s = this.groups.get(group);
    if (!s) this.groups.set(group, (s = new Set()));
    s.add(node);
  }
  /** @internal */
  _groupRemove(group: string, node: Node): void {
    this.groups.get(group)?.delete(node);
  }

  onChange(fn: (e: TreeChangeEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  /** Notify listeners (editor panels) that something changed. */
  emitChange(e: TreeChangeEvent): void {
    for (const l of this.listeners) l(e);
  }

  /** Frees everything and detaches the physics server and renderer. */
  dispose(): void {
    if (this._currentScene) this._currentScene.free();
    for (const c of [...this.root.getChildren()]) c.free();
    this.physics?.detach();
    this.renderer?.detach?.(this);
    this.audio.stopAll();
  }
}

export type TreeChangeEvent =
  | { type: "added"; node: Node }
  | { type: "removed"; node: Node }
  | { type: "renamed"; node: Node }
  | { type: "prop"; node: Node; prop: string }
  | { type: "script"; node: Node }
  | { type: "reset" };

/** Draw layer of a node: its CanvasLayer's layer, or 0 for the world. */
function guiLayer(n: Node): number {
  for (let p = n.getParent(); p; p = p.getParent()) {
    if ((p as { _isCanvasLayer?: boolean })._isCanvasLayer) return (p as unknown as { layer: number }).layer;
  }
  return 0;
}

export function walk(node: Node, fn: (n: Node) => void): void {
  fn(node);
  for (const c of node.getChildren()) walk(c, fn);
}

/** Print to the running scene's log (MCP `get_logs`) and the console. */
export function print(...args: unknown[]): void {
  const msg = args.map(formatValue).join(" ");
  const node = signalContext.currentNode;
  if (currentTree) currentTree.logger.info(msg, node ? node.getPath() : undefined);
  else console.log(msg);
}

export function pushWarning(...args: unknown[]): void {
  const msg = args.map(formatValue).join(" ");
  const node = signalContext.currentNode;
  if (currentTree) currentTree.logger.warn(msg, node ? node.getPath() : undefined);
  else console.warn(msg);
}

export function pushError(...args: unknown[]): void {
  const msg = args.map(formatValue).join(" ");
  const node = signalContext.currentNode;
  if (currentTree) currentTree.logger.error(msg, node ? node.getPath() : undefined);
  else console.error(msg);
}

/** Random helpers backed by the running tree's seeded RNG (deterministic). */
export function randf(): number {
  return (currentTree?.rng ?? fallbackRng).randf();
}
export function randfRange(min: number, max: number): number {
  return (currentTree?.rng ?? fallbackRng).randfRange(min, max);
}
export function randiRange(min: number, max: number): number {
  return (currentTree?.rng ?? fallbackRng).randiRange(min, max);
}
const fallbackRng = new RandomNumberGenerator(1);
