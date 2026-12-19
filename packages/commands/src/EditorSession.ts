import {
  Camera2D,
  closestMatch,
  decodePropValue,
  defaultProjectConfig,
  didYouMean,
  encodePropValue,
  InputMap,
  InputState,
  instantiateScene,
  listOrNone,
  loadScriptModule,
  Logger,
  LoomError,
  newId,
  Node,
  Node2D,
  NodeRegistry,
  PackedScene,
  normalizeProjectConfig,
  registerBuiltins,
  replaceNode,
  ResourceLibrary,
  AnimatedSprite2D,
  isSpriteFramesPath,
  splitFrameRef,
  hotSwapLiveNode,
  SCENE_FORMAT,
  SCENE_VERSION,
  SceneTree,
  serializeScene,
  Transform2D,
  validateName,
  UserStorage,
  Vector2,
  worldToScreen,
  walk,
  type AudioBackend,
  type ConnectionData,
  type PhysicsServer2D,
  type ProjectConfig,
  type Renderer,
  type SceneContext,
  type SceneFile,
  type SceneNodeData,
  type LogLevel,
} from "@loom/runtime";
import { CommandStack, opFromEvent, type Command, type EditOp } from "./Command";
import {
  commandFromData,
  AddNodeCommand,
  BatchCommand,
  ConnectSignalCommand,
  DeleteNodeCommand,
  GroupCommand,
  RenameNodeCommand,
  ReparentNodeCommand,
  SetPropCommand,
  SetScriptCommand,
  encodeCurrent,
} from "./commands";
import { describeType, formatTree } from "./format";

export interface EditorSessionOptions {
  /** Modules scripts may import, e.g. { "@loom/runtime": await import("@loom/runtime") }. */
  modules: Record<string, unknown>;
  /** Creates a physics server for play mode. */
  createPhysics: (gravity: Vector2) => Promise<PhysicsServer2D>;
  /** Sound output for the running game (default: plays nothing). */
  audio?: AudioBackend;
  /** Renderer shared by the edited scene and the running game (null when headless). */
  renderer?: Renderer | null;
  project?: ProjectConfig;
  logger?: Logger;
  /** user:// files the game saves (saveData). Kept across plays; hosts persist it. Default: in memory. */
  userStorage?: UserStorage;
}

export type Source = "scene" | "game";

export const POINTER_KINDS = ["click", "press", "release", "move", "drag"] as const;
export type PointerKind = (typeof POINTER_KINDS)[number];
export const POINTER_BUTTONS = ["left", "middle", "right"] as const;
export type PointerButton = (typeof POINTER_BUTTONS)[number];
/** A node path (aims at its center) or an [x, y] position. */
export type PointerTarget = string | [number, number];

/**
 * The editing state of one open scene plus the running game, independent of any UI.
 * The browser player, the headless MCP host and the React editor all wrap one of these.
 * Every mutation goes through `stack.execute(command)`.
 */
/** A node to create: used by add_node's children for building small subtrees in one undo step. */
export interface NodeSpec {
  type: string;
  name?: string;
  props?: Record<string, unknown>;
  script?: string;
  groups?: string[];
  children?: NodeSpec[];
}

const NODE_SPEC_KEYS = ["type", "name", "props", "script", "groups", "children"];

/** Checks a list of group names from an agent or the editor; returns it sorted and deduplicated. */
export function checkGroups(groups: unknown, where: string): string[] {
  if (groups === undefined) return [];
  if (!Array.isArray(groups) || groups.some((g) => typeof g !== "string" || g.trim() === "")) {
    throw new LoomError(`"groups" of ${where} must be a list of group names, e.g. ["enemies"], got ${JSON.stringify(groups)}.`);
  }
  return [...new Set(groups as string[])].sort();
}

export class EditorSession {
  readonly registry: NodeRegistry;
  readonly logger: Logger;
  readonly stack: CommandStack;
  project: ProjectConfig;
  editTree: SceneTree;
  /** Path of the open scene file, or null for an unsaved scene. */
  scenePath: string | null = null;
  /** Editor-made signal connections of the open scene. */
  connections: ConnectionData[] = [];
  /** Known scene files (for instancing), by res:// path. */
  readonly scenes = new Map<string, SceneFile>();
  /** Loaded resource files (SpriteFrames), shared by the edited scene and the game. */
  readonly resources = new ResourceLibrary();
  /** Script load errors, by res:// path. */
  readonly scriptErrors = new Map<string, string>();
  private savedVersion = 0;
  /** Exports of loaded scripts by res:// path, so scripts can import each other. */
  private scriptModules: Record<string, unknown> = {};
  /** Compiled code and the project scripts each loaded script imports, to reload importers after an edit. */
  private scriptSources = new Map<string, { code: string; deps: string[] }>();
  private game: { tree: SceneTree; manual: boolean; startedFrom: string } | null = null;
  private renderer: Renderer | null;
  /** The game's user:// files (saves). Survives stop/play. */
  readonly userStorage: UserStorage;

  constructor(private readonly options: EditorSessionOptions) {
    this.registry = registerBuiltins(new NodeRegistry());
    this.logger = options.logger ?? new Logger();
    this.project = options.project ?? defaultProjectConfig();
    this.renderer = options.renderer ?? null;
    this.userStorage = options.userStorage ?? new UserStorage();
    this.stack = new CommandStack(this);
    this.editTree = this.makeEditTree();
  }

  private makeEditTree(): SceneTree {
    return new SceneTree({
      editMode: true,
      renderer: this.renderer,
      logger: this.logger,
      resources: this.resources,
      viewportSize: new Vector2(this.project.display.width, this.project.display.height),
    });
  }

  setProject(config: unknown): void {
    this.project = normalizeProjectConfig(config);
    this.editTree.viewportSize.set(this.project.display.width, this.project.display.height);
  }

  // ------------------------------------------------------------------ scene

  get sceneRoot(): Node {
    const r = this.editTree.currentScene;
    if (!r) throw new LoomError("No scene is open. Use open_scene or new_scene first.");
    return r;
  }

  get hasScene(): boolean {
    return this.editTree.currentScene !== null;
  }

  get isDirty(): boolean {
    return this.stack.stateId !== this.savedVersion;
  }

  sceneContext(editMode: boolean): SceneContext {
    return {
      registry: this.registry,
      editMode,
      loadScene: (p) => {
        const s = this.scenes.get(p);
        if (!s) {
          throw new LoomError(
            `Scene "${p}" not found.${didYouMean(p, this.scenes.keys())} Known scenes: ${listOrNone([...this.scenes.keys()])}.`,
          );
        }
        return s;
      },
    };
  }

  /** Opens a scene file for editing. Returns load warnings. */
  openScene(path: string | null, file: SceneFile): string[] {
    if (path) this.scenes.set(path, file);
    const { root, connections, warnings } = instantiateScene(file, this.sceneContext(true), path ?? "(scene)");
    this.stopGame();
    this.editTree.dispose();
    this.editTree = this.makeEditTree();
    this.editTree.changeSceneToNode(root);
    this.scenePath = path;
    this.connections = connections.map((c) => ({ ...c }));
    this.stack.clear();
    this.savedVersion = this.stack.stateId;
    for (const w of warnings) this.logger.warn(w, path ?? "scene");
    this.editTree.emitChange({ type: "reset" });
    return warnings;
  }

  /** Starts a new unsaved scene with a root of `rootType`. */
  newScene(rootType: string, name: string, path: string | null = null): void {
    validateName(name);
    const file: SceneFile = {
      format: SCENE_FORMAT,
      version: SCENE_VERSION,
      nodes: [{ id: newId(), name, type: this.checkType(rootType) }],
      connections: [],
    };
    this.openScene(null, file);
    this.scenePath = path;
    this.savedVersion = -1;
  }

  /** Serializes the open scene. */
  serialize(): SceneFile {
    return serializeScene(this.sceneRoot, this.sceneContext(true), this.connections);
  }

  /** Records that the scene was saved (to `path`). */
  markSaved(path: string, file: SceneFile): void {
    this.scenePath = path;
    this.scenes.set(path, file);
    this.savedVersion = this.stack.stateId;
  }

  /** Flags the open scene as having unsaved changes. */
  markDirty(): void {
    this.savedVersion = -1;
  }

  // ------------------------------------------------------------------ scripts

  /**
   * Loads compiled script code and hot-swaps nodes in the edited scene that use it. Scripts that
   * import it (directly or not) are reloaded too, so they don't keep the old class; `reloaded`
   * lists them, and `failed` lists any that no longer load.
   */
  loadScript(
    path: string,
    compiledCjs: string,
  ): { className: string; base: string; replaced: number; live: number; reloaded: string[]; failed: string[] } {
    const r = this.loadOneScript(path, compiledCjs);
    const reloaded: string[] = [];
    const failed: string[] = [];
    for (const dep of this.importersOf(path)) {
      const src = this.scriptSources.get(dep)!;
      try {
        const d = this.loadOneScript(dep, src.code);
        reloaded.push(dep);
        r.replaced += d.replaced;
        r.live += d.live;
      } catch (e) {
        failed.push(`${dep}: ${(e as Error).message}`);
      }
    }
    return { ...r, reloaded, failed };
  }

  /** Loaded scripts that import `path`, directly or through other scripts, ordered so each loads after its imports. */
  private importersOf(path: string): string[] {
    const affected = new Set<string>();
    let grew = true;
    while (grew) {
      grew = false;
      for (const [p, s] of this.scriptSources) {
        if (p === path || affected.has(p)) continue;
        if (s.deps.some((d) => d === path || affected.has(d))) {
          affected.add(p);
          grew = true;
        }
      }
    }
    // Depth-first over imports, so a script that imports two reloaded scripts (A -> B -> C and A -> C)
    // loads after both of them, whatever order the scripts were first loaded in.
    const out: string[] = [];
    const done = new Set<string>();
    const visit = (p: string): void => {
      if (done.has(p)) return;
      done.add(p);
      for (const d of this.scriptSources.get(p)!.deps) if (affected.has(d)) visit(d);
      out.push(p);
    };
    for (const p of affected) visit(p);
    return out;
  }

  private loadOneScript(path: string, compiledCjs: string): { className: string; base: string; replaced: number; live: number } {
    try {
      let oldCtor: (new () => Node) | null = null;
      try {
        oldCtor = this.registry.getScript(path) as unknown as new () => Node;
      } catch {
        // First load of this script.
      }
      const { ctor, exports, deps } = loadScriptModule(this.registry, path, compiledCjs, { ...this.scriptModules, ...this.options.modules });
      this.scriptModules[path] = exports;
      this.scriptSources.set(path, { code: compiledCjs, deps });
      this.scriptErrors.delete(path);
      let replaced = 0;
      if (this.hasScene) {
        const targets: Node[] = [];
        walk(this.sceneRoot, (n) => {
          if (n._scriptPath === path) targets.push(n);
        });
        for (const n of targets) {
          replaceNode(n, this.registry.createScripted(path), this.registry);
          replaced++;
        }
        if (replaced) this.editTree.emitChange({ type: "reset" });
      }
      // The running game keeps its state: swap the class of live nodes in place.
      let live = 0;
      if (this.game && oldCtor) {
        const liveTargets: Node[] = [];
        const root = this.game.tree.currentScene;
        if (root) walk(root, (n) => {
          if (n._scriptPath === path) liveTargets.push(n);
        });
        if (liveTargets.length) {
          const oldFresh = new oldCtor();
          const newFresh = this.registry.createScripted(path);
          for (const n of liveTargets) hotSwapLiveNode(n, oldFresh, newFresh, this.registry);
          oldFresh.free();
          newFresh.free();
          live = liveTargets.length;
        }
      }
      const info = this.registry.infoForClass(ctor);
      return { className: info.name, base: info.base ?? "Node", replaced, live };
    } catch (e) {
      this.scriptErrors.set(path, (e as Error).message);
      throw e;
    }
  }

  /** The script file was deleted: forget it. Nodes keep running their current code until replaced. Returns paths of nodes still using it. */
  unloadScript(path: string): string[] {
    this.registry.unregisterScript(path);
    delete this.scriptModules[path];
    this.scriptSources.delete(path);
    this.scriptErrors.delete(path);
    const users: string[] = [];
    if (this.hasScene) walk(this.sceneRoot, (n) => {
      if (n._scriptPath === path) users.push(n.getPath());
    });
    return users;
  }

  /** The open scene's file was deleted on disk: keep it open but unsaved, so save_scene recreates it. */
  markSceneFileDeleted(path: string): boolean {
    this.scenes.delete(path);
    if (this.hasScene && this.scenePath === path) {
      this.savedVersion = -1;
      return true;
    }
    return false;
  }

  setScriptError(path: string, message: string): void {
    this.scriptErrors.set(path, message);
  }

  // ------------------------------------------------------------------ lookup

  nodeById(id: string): Node {
    const n = this.editTree.getNodeById(id);
    if (!n) throw new LoomError(`Node #${id} no longer exists in the edited scene.`);
    return n;
  }

  private treeFor(source: Source): SceneTree {
    if (source === "game") {
      if (!this.game) throw new LoomError(`The game isn't running. Call play first, or use source "scene" to inspect the edited scene.`);
      return this.game.tree;
    }
    return this.editTree;
  }

  /**
   * Resolves a path in the edited scene (or the running game). Accepts "/Level/Player",
   * "Player" (relative to the scene root) or "." (the root).
   */
  resolve(path: string, source: Source = "scene"): Node {
    if (source === "game") {
      try {
        return this.resolveIn(path, source);
      } catch (e) {
        const tree = this.treeFor(source);
        const root = tree.currentScene;
        const p = path.trim();
        const abs = root && !p.startsWith("/") ? `${root.getPath()}/${p}` : p;
        const frame = tree.freedLog.get(abs);
        if (frame !== undefined) throw new LoomError(`${abs} was freed (queueFree) at frame ${frame}; it no longer exists in the running game.`);
        throw e;
      }
    }
    return this.resolveIn(path, source);
  }

  private resolveIn(path: string, source: Source): Node {
    const tree = this.treeFor(source);
    const root = tree.currentScene;
    if (!root) throw new LoomError("No scene is open. Use open_scene or new_scene first.");
    const p = path.trim();
    if (p === "" || p === "." || p === "/") return root;
    // Agents naturally name the root: "Main" or "Main/Player" for a root called Main.
    const first = p.split("/")[0]!;
    if (first === root.name && !root.getNodeOrNull(first)) {
      return p === first ? root : root.getNode(p.slice(first.length + 1));
    }
    if (p.startsWith("/")) {
      const first = p.split("/")[1] ?? "";
      if (first !== root.name) {
        const hint = closestMatch(first, [root.name]) ? ` Did you mean "/${root.name}${p.slice(first.length + 1)}"?` : "";
        throw new LoomError(`No node at "${p}": the scene root is "/${root.name}", so absolute paths start with "/${root.name}/".${hint}`);
      }
      return tree.root.getNode(p);
    }
    return root.getNode(p);
  }

  // ------------------------------------------------------------------ queries

  getTreeText(path = ".", depth?: number, source: Source = "scene"): string {
    const node = this.resolve(path, source);
    const live = source === "game";
    const conns = source === "scene" ? this.connections : [];
    const header =
      source === "game"
        ? `Running game (frame ${this.game!.tree.physicsFrames}, ${this.game!.tree.time.toFixed(2)}s${this.game!.tree.paused ? ", paused" : ""}):`
        : `Scene ${this.scenePath ?? "(unsaved)"}${this.isDirty ? " (unsaved changes)" : ""}${this.game ? " — game is running; pass source \"game\" for live state" : ""}:`;
    return `${header}\n${formatTree(node, this.registry, { connections: conns, live, ...(depth === undefined ? {} : { depth }) })}`;
  }

  getNodeInfo(path: string, source: Source = "scene"): Record<string, unknown> {
    const node = this.resolve(path, source);
    const info = this.registry.infoForNode(node);
    const props: Record<string, unknown> = {};
    for (const def of info.props) props[def.name] = encodePropValue(def, (node as unknown as Record<string, unknown>)[def.name]);
    const signals: Record<string, string[]> = {};
    for (const s of info.signals) {
      const out: string[] = [];
      if (source === "scene") {
        for (const c of this.connections.filter((c) => c.from === node.id && c.signal === s)) {
          const to = this.editTree.getNodeById(c.to);
          out.push(`${to ? to.getPath() : "#" + c.to}.${c.method}`);
        }
      } else {
        for (const c of node.getSignal(s).getConnections()) {
          out.push(c.target ? `${c.target.node.getPath()}.${c.target.method}` : c.owner ? `(code in ${c.owner.getPath()})` : "(code)");
        }
      }
      signals[s] = out;
    }
    const result: Record<string, unknown> = {
      path: node.getPath(),
      type: node.nativeTypeName,
      ...(node.scriptPath ? { script: node.scriptPath, scriptClass: info.name } : {}),
      ...(node._instanceOf ? { instance: node._instanceOf } : {}),
      groups: node.getGroups(),
      children: node.getChildren().map((c) => c.name),
      props,
      signals,
    };
    if (node instanceof Node2D) {
      const g = node.globalPosition;
      result.globalPosition = [round(g.x), round(g.y)];
    }
    if (source === "game") {
      const live: Record<string, unknown> = {};
      const n = node as unknown as Record<string, unknown>;
      for (const k of ["isOnFloor", "isOnWall", "isOnCeiling", "isStopped", "hasOverlappingBodies"]) {
        if (typeof n[k] === "function") live[k] = (n[k] as () => unknown).call(node);
      }
      if ("linearVelocity" in node) {
        const v = (node as unknown as { linearVelocity: Vector2 }).linearVelocity;
        live.linearVelocity = [round(v.x), round(v.y)];
      }
      if (typeof n.getFloorCollider === "function" && live.isOnFloor) {
        const f = (n.getFloorCollider as () => Node | null).call(node);
        if (f) live.floor = f.getPath();
      }
      if (Object.keys(live).length) result.live = live;
    }
    return result;
  }

  listNodeTypes(filter?: string): string {
    if (filter) {
      const exact = this.registry.typeNames(true).find((t) => t.toLowerCase() === filter.toLowerCase());
      const script = this.registry.scriptPaths().find((p) => p === filter || p.endsWith(`/${filter}.ts`));
      if (exact) return describeType(this.registry.info(exact), this.registry);
      if (script) return describeType(this.registry.infoForClass(this.registry.getScript(script)), this.registry);
    }
    const types = this.registry.typeNames().filter((t) => !filter || t.toLowerCase().includes(filter.toLowerCase()));
    if (filter && types.length === 0) {
      throw new LoomError(`No node type matches "${filter}".${didYouMean(filter, this.registry.typeNames())}`);
    }
    const lines = types.map((t) => {
      const info = this.registry.info(t);
      return `${t}${info.base ? ` (extends ${info.base})` : ""}: ${info.description}`;
    });
    const scripts = this.registry.scriptPaths().map((p) => {
      const info = this.registry.infoForClass(this.registry.getScript(p));
      return `${info.name} (script ${p}, extends ${info.base})`;
    });
    return [
      ...lines,
      ...(scripts.length ? ["", "Script classes:", ...scripts] : []),
      "",
      `Pass a type name (e.g. "CharacterBody2D") to see its props and signals.`,
    ].join("\n");
  }

  // ------------------------------------------------------------------ edits

  private checkType(type: string): string {
    if (!this.registry.has(type)) throw new LoomError(this.registry.unknownTypeMessage(type));
    if (this.registry.info(type).abstract) {
      throw new LoomError(`"${type}" is abstract and can't be created. Use list_node_types to see concrete types.`);
    }
    return type;
  }

  private assertEditable(node: Node, action: string): void {
    if (node._instanceOwner) {
      throw new LoomError(
        `Can't ${action} ${node.getPath()}: it's inside an instance of ${node._instanceOwner._instanceOf} (at ${node._instanceOwner.getPath()}). ` +
          `Edit ${node._instanceOwner._instanceOf} instead, or set props on it with set_prop (overrides are allowed).`,
      );
    }
  }

  /** Runs a command on the edited scene (never the running game). */
  execute(cmd: Command): void {
    this.stack.execute(cmd);
  }

  /** Calls `fn` with an EditOp for every change to the undo history (executed, merged, undone, redone, cleared). */
  onEditOp(fn: (op: EditOp) => void): () => void {
    return this.stack.onChange((e) => fn(opFromEvent(e)));
  }

  /** Mirrors an edit made in another session that has the same scene open (see `onEditOp`). */
  applyEditOp(op: EditOp): void {
    this.stack.applyOp(op, commandFromData);
  }

  /** Adds a node. `props` are JSON values validated against the type's schema. */
  addNode(
    parentPath: string,
    type: string,
    name: string | undefined,
    props: Record<string, unknown> = {},
    options: { index?: number; script?: string; groups?: string[]; children?: NodeSpec[] } = {},
  ): Node {
    const parent = this.resolve(parentPath);
    this.assertEditable(parent, "add children to");
    if (parent._instanceOf && parent !== this.sceneRoot) {
      throw new LoomError(`Can't add children to instance ${parent.getPath()} (${parent._instanceOf}). Add them in ${parent._instanceOf} instead.`);
    }
    const nodes: SceneNodeData[] = [];
    const rootSpec: NodeSpec = { type, props, ...(name === undefined ? {} : { name }), ...(options.script ? { script: options.script } : {}), ...(options.groups ? { groups: options.groups } : {}), ...(options.children ? { children: options.children } : {}) };
    const id = this.buildNodeData(rootSpec, null, parent.getPath(), nodes);
    const snapshot: SceneFile = { format: SCENE_FORMAT, version: SCENE_VERSION, nodes, connections: [] };
    const label = nodes.length > 1 ? `Add ${nodes[0]!.name} (${type}) with ${nodes.length - 1} child node(s)` : `Add ${nodes[0]!.name} (${type})`;
    this.execute(new AddNodeCommand(parent.id, snapshot, options.index, label));
    return this.nodeById(id);
  }

  /** Validates a node spec (and its children) into flat scene-file entries. Returns the new node's id. */
  private buildNodeData(spec: NodeSpec, parentId: string | null, parentPath: string, out: SceneNodeData[], siblingNames?: Set<string>): string {
    if (!spec || typeof spec !== "object" || typeof spec.type !== "string") {
      throw new LoomError(`Each child needs a "type" (e.g. {"type": "CollisionShape2D", "props": {"size": [32, 32]}}) under ${parentPath}.`);
    }
    for (const key of Object.keys(spec)) {
      if (NODE_SPEC_KEYS.includes(key)) continue;
      const where = `the node spec for ${spec.name ?? spec.type} under ${parentPath}`;
      const isProp = this.registry.has(spec.type) && this.registry.info(spec.type).props.some((d) => d.name === key);
      const hint = isProp
        ? ` "${key}" is a prop of ${spec.type}: put it inside "props", e.g. "props": {"${key}": ...}.`
        : didYouMean(key, NODE_SPEC_KEYS);
      throw new LoomError(`Unknown key "${key}" in ${where}.${hint} A node spec takes: ${NODE_SPEC_KEYS.join(", ")}.`);
    }
    const native = this.checkType(spec.type);
    const probe = spec.script ? this.registry.createScripted(spec.script) : this.registry.create(native);
    const nativeCtor = this.registry.getClass(native);
    if (spec.script && !Object.prototype.isPrototypeOf.call(nativeCtor.prototype, probe)) {
      const actual = probe.nativeTypeName;
      probe.free();
      throw new LoomError(`Script ${spec.script} extends ${actual}, so it can't run on a ${native}. Use type "${actual}".`);
    }
    let nodeName = spec.name ?? (spec.script ? this.registry.infoForNode(probe).name : native);
    validateName(nodeName);
    if (siblingNames) {
      if (siblingNames.has(nodeName)) {
        if (spec.name) throw new LoomError(`Two children of ${parentPath} are named "${nodeName}". Sibling names must be unique.`);
        let i = 2;
        while (siblingNames.has(`${nodeName}${i}`)) i++;
        nodeName = `${nodeName}${i}`;
      }
      siblingNames.add(nodeName);
    }
    const path = `${parentPath}/${nodeName}`;
    const groups = checkGroups(spec.groups, path);
    let encoded: Record<string, unknown>;
    try {
      encoded = this.validateProps(probe, spec.props ?? {}, path);
    } finally {
      probe.free();
    }
    const id = newId();
    out.push({
      id,
      name: nodeName,
      type: native,
      ...(parentId ? { parent: parentId } : {}),
      ...(spec.script ? { script: spec.script } : {}),
      ...(groups.length ? { groups } : {}),
      ...(Object.keys(encoded).length ? { props: encoded } : {}),
    });
    if (spec.children !== undefined && !Array.isArray(spec.children)) throw new LoomError(`"children" of ${path} must be a list of node specs.`);
    const names = new Set<string>();
    for (const c of spec.children ?? []) this.buildNodeData(c, id, path, out, names);
    return id;
  }

  instanceScene(parentPath: string, scenePath: string, name?: string, overrides: Record<string, unknown> = {}, index?: number, groups?: string[]): Node {
    const parent = this.resolve(parentPath);
    this.assertEditable(parent, "add children to");
    const file = this.sceneContext(true).loadScene(scenePath);
    if (scenePath === this.scenePath) throw new LoomError(`Can't instance ${scenePath} inside itself.`);
    const id = newId();
    const nodeName = name ?? file.nodes[0]!.name;
    validateName(nodeName);
    const extraGroups = checkGroups(groups, `${parent.getPath()}/${nodeName}`);
    const probe = instantiateScene(file, this.sceneContext(true), scenePath).root;
    const encoded = this.validateProps(probe, overrides, `${parent.getPath()}/${nodeName}`);
    probe.free();
    const snapshot: SceneFile = {
      format: SCENE_FORMAT,
      version: SCENE_VERSION,
      nodes: [
        {
          id,
          name: nodeName,
          instance: scenePath,
          ...(extraGroups.length ? { groups: extraGroups } : {}),
          ...(Object.keys(encoded).length ? { overrides: { ".": encoded } } : {}),
        },
      ],
      connections: [],
    };
    this.execute(new AddNodeCommand(parent.id, snapshot, index, `Instance ${scenePath}`));
    return this.nodeById(id);
  }

  /** Validates JSON props for a node; returns them re-encoded in canonical form. */
  private validateProps(node: Node, props: Record<string, unknown>, where: string): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props ?? {})) {
      const def = this.registry.getPropDef(node, k);
      out[k] = encodePropValue(def, decodePropValue(def, v, `${where}.${k}`));
    }
    return out;
  }

  setProp(path: string, prop: string, value: unknown): void {
    const node = this.resolve(path);
    const def = this.registry.getPropDef(node, prop);
    const json = encodePropValue(def, decodePropValue(def, value, `${node.getPath()}.${prop}`));
    const old = encodeCurrent(this, node, prop);
    this.execute(new SetPropCommand(node.id, prop, old, json));
  }

  /**
   * Problems with a node's SpriteFrames references (missing file, frame or animation), for tool
   * output. Scenes still load with them; the renderer just draws nothing.
   */
  resourceWarnings(path: string): string[] {
    const node = this.resolve(path);
    const out: string[] = [];
    const where = node.getPath();
    const check = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        out.push(`${where}: ${(e as Error).message}`);
      }
    };
    for (const def of this.registry.infoForNode(node).props) {
      if (def.type !== "resource") continue;
      const v = (node as unknown as Record<string, unknown>)[def.name];
      if (typeof v !== "string") continue;
      const { path: file, frame } = splitFrameRef(v);
      if (def.hints.resource === "SpriteFrames" || (def.hints.resource === "Texture" && frame !== null)) {
        if (def.hints.resource === "SpriteFrames" && frame !== null) {
          out.push(`${where}.${def.name}: "${v}" names a frame; spriteFrames takes the file alone ("${file}").`);
          continue;
        }
        if (!isSpriteFramesPath(file)) {
          out.push(`${where}.${def.name}: "${file}" isn't a SpriteFrames file (they end in .frames.json).`);
          continue;
        }
        check(() => {
          const sf = this.resources.getSpriteFrames(file);
          if (frame !== null) sf.getFrameRect(frame);
          if (node instanceof AnimatedSprite2D && def.name === "spriteFrames") {
            sf.getAnimation(node.animation);
            if (node.autoplay) sf.getAnimation(node.autoplay);
          }
        });
      }
    }
    return out;
  }

  /** Sets several props on one node as a single undo step. */
  setProps(path: string, props: Record<string, unknown>): void {
    const node = this.resolve(path);
    const cmds = Object.entries(props).map(([prop, value]) => {
      const def = this.registry.getPropDef(node, prop);
      const json = encodePropValue(def, decodePropValue(def, value, `${node.getPath()}.${prop}`));
      return new SetPropCommand(node.id, prop, encodeCurrent(this, node, prop), json);
    });
    this.execute(new BatchCommand(`Set ${Object.keys(props).join(", ")}`, cmds));
  }

  /**
   * Changes the running game directly (no undo, not saved; gone on stop). Accepts props and script
   * fields: numbers, strings, booleans, [x, y] for vectors, and JSON arrays/objects for fields that
   * hold plain arrays or objects (a deck of cards, a hand). For setting up test situations.
   */
  setGameValues(path: string, values: Record<string, unknown>): string[] {
    if (!this.game) throw new LoomError(`The game isn't running. Call play first, or leave out source "game" to edit the scene.`);
    const node = this.resolve(path, "game");
    const target = node as unknown as Record<string, unknown>;
    const out: string[] = [];
    for (const [key, value] of Object.entries(values)) {
      const def = this.registry.infoForNode(node).props.find((d) => d.name === key);
      if (def) {
        target[key] = decodePropValue(def, value, `${node.getPath()}.${key}`);
      } else if (key === "globalPosition" && node instanceof Node2D && Array.isArray(value)) {
        node.globalPosition = new Vector2(Number(value[0]), Number(value[1]));
      } else if (key in target && typeof target[key] !== "function" && !key.startsWith("_")) {
        target[key] = gameFieldValue(target[key], value, `${node.getPath()}.${key}`);
      } else if ("linearVelocity" in node && key === "linearVelocity" && Array.isArray(value)) {
        (node as unknown as { linearVelocity: Vector2 }).linearVelocity = new Vector2(Number(value[0]), Number(value[1]));
      } else {
        const names = [...this.registry.infoForNode(node).props.map((d) => d.name), ...Object.keys(target).filter((k) => !k.startsWith("_") && typeof target[k] !== "function")];
        throw new LoomError(`${node.getPath()} has no prop or field "${key}".${didYouMean(key, names)}`);
      }
      out.push(`${key}=${JSON.stringify(value)}`);
    }
    return out;
  }

  /**
   * Reads "Path.member" from the running game. Members chain ("Main.deck.length", "Hud/Score.text");
   * no-argument is/get/has methods are called. The scene root's own name works as a path.
   */
  readGameValue(spec: string): unknown {
    const slash = spec.lastIndexOf("/");
    const dot = spec.indexOf(".", slash + 1);
    if (dot < 0) throw new LoomError(`"${spec}" names no member. Use "Path.member", e.g. "Player.velocity" or ".score" for the scene root.`);
    const path = spec.slice(0, dot);
    const keys = spec.slice(dot + 1).split(".");
    const node = this.resolve(path, "game");
    let v: unknown = node;
    let where = node.getPath();
    for (const key of keys) {
      if (v === null || v === undefined || (typeof v !== "object" && typeof v !== "string")) {
        throw new LoomError(`${where} is ${v === null ? "null" : typeof v}, so it has no "${key}".`);
      }
      const o = v as Record<string, unknown>;
      if (!(key in Object(o))) {
        if (Array.isArray(v)) {
          throw new LoomError(`${where} is an array of ${v.length}; read "length" or an index 0..${Math.max(0, v.length - 1)}, not "${key}".`);
        }
        const names = v === node ? Object.keys(o).concat(this.registry.infoForNode(node).props.map((d) => d.name)) : Object.keys(o);
        throw new LoomError(`${where} has no "${key}".${didYouMean(key, names.filter((k) => !k.startsWith("_")))}`);
      }
      let next = o[key];
      if (typeof next === "function") {
        if ((next as (...a: unknown[]) => unknown).length > 0 || !/^(is|get|has)[A-Z]/.test(key)) {
          throw new LoomError(`${where}.${key} is a method; watch only reads values and is*/get*/has* methods without arguments.`);
        }
        next = (next as () => unknown).call(v);
      }
      v = next;
      where = `${where}.${key}`;
    }
    if (v instanceof Node) return v.getPath();
    if (v instanceof Vector2) return [round(v.x), round(v.y)];
    if (v && typeof v === "object" && "toHtml" in v) return (v as { toHtml(): string }).toHtml();
    return v;
  }

  deleteNode(path: string): void {
    const node = this.resolve(path);
    this.assertEditable(node, "delete");
    if (node === this.sceneRoot) throw new LoomError("Can't delete the scene root. Use new_scene to start over.");
    this.execute(new DeleteNodeCommand(node.id, node.name));
  }

  /** Copies a node (and its subtree, scripts, groups and internal connections) next to itself. Returns the copy. */
  duplicateNode(path: string): Node {
    const node = this.resolve(path);
    this.assertEditable(node, "duplicate");
    const parent = node.getParent();
    if (!parent || node === this.sceneRoot) throw new LoomError("Can't duplicate the scene root.");
    // Serialize from the parent so an instance root stays an instance (with its overrides).
    const whole = serializeScene(parent, this.sceneContext(true), this.connections);
    const keep = new Set([node.id]);
    for (const n of whole.nodes) if (n.parent && keep.has(n.parent)) keep.add(n.id);
    const file = { ...whole, nodes: whole.nodes.filter((n) => keep.has(n.id)) };
    delete file.nodes[0]!.parent;
    const ids = new Map(file.nodes.map((n) => [n.id, newId()] as const));
    for (const n of file.nodes) {
      n.id = ids.get(n.id)!;
      if (n.parent) n.parent = ids.get(n.parent)!;
    }
    file.connections = file.connections
      .filter((c) => ids.has(c.from) && ids.has(c.to))
      .map((c) => ({ ...c, from: ids.get(c.from)!, to: ids.get(c.to)! }));
    const cmd = new AddNodeCommand(parent.id, file, node.getIndex() + 1, `Duplicate ${node.name}`);
    this.execute(cmd);
    return this.nodeById(cmd.nodeId);
  }

  renameNode(path: string, newName: string): void {
    const node = this.resolve(path);
    this.assertEditable(node, "rename");
    validateName(newName);
    const sib = node.getParent()?.getChildren().find((c) => c !== node && c.name === newName);
    if (sib) throw new LoomError(`Can't rename ${node.getPath()} to "${newName}": ${sib.getPath()} already exists.`);
    this.execute(new RenameNodeCommand(node.id, node.name, newName));
  }

  reparentNode(path: string, newParentPath: string, index?: number, keepGlobalTransform = true): void {
    const node = this.resolve(path);
    const newParent = this.resolve(newParentPath);
    this.assertEditable(node, "move");
    this.assertEditable(newParent, "add children to");
    if (node === this.sceneRoot) throw new LoomError("Can't move the scene root.");
    if (node === newParent || node.isAncestorOf(newParent)) {
      throw new LoomError(`Can't move ${node.getPath()} under ${newParent.getPath()}: that's the node itself or one of its descendants.`);
    }
    if (newParent._instanceOf && newParent !== this.sceneRoot) throw new LoomError(`Can't add children to instance ${newParent.getPath()}.`);
    this.execute(new ReparentNodeCommand(node.id, newParent.id, index, keepGlobalTransform));
  }

  attachScript(path: string, script: string | null): void {
    const node = this.resolve(path);
    this.assertEditable(node, "change the script of");
    if (node._instanceOf && node !== this.sceneRoot) throw new LoomError(`Can't change the script of instance ${node.getPath()}; edit ${node._instanceOf} instead.`);
    if (script) {
      const err = this.scriptErrors.get(script);
      if (err && !this.registry.hasScript(script)) throw new LoomError(`Script ${script} failed to load: ${err}`);
      const ctor = this.registry.getScript(script);
      const base = this.registry.infoForClass(ctor).nativeType;
      if (base !== node.nativeTypeName) {
        // A script class *is* the node's class, so its built-in base must match the node's type exactly.
        throw new LoomError(
          `Can't attach ${script} to ${node.getPath()}: the script extends ${base}, but the node is a ${node.nativeTypeName}. ` +
            `Change the script's base class to ${node.nativeTypeName}, or add a ${base} node and attach it there.`,
        );
      }
    }
    this.execute(new SetScriptCommand(node.id, node._scriptPath, script));
  }

  connectSignal(fromPath: string, signal: string, toPath: string, method: string, flags?: ConnectionData["flags"]): void {
    const from = this.resolve(fromPath);
    const to = this.resolve(toPath);
    from.getSignal(signal);
    const fn = (to as unknown as Record<string, unknown>)[method];
    if (typeof fn !== "function") {
      const methods = listMethods(to);
      throw new LoomError(
        `${to.getPath()} (${this.registry.infoForNode(to).name}) has no method "${method}".${didYouMean(method, methods)} ` +
          (to.scriptPath
            ? `Add "${method}(...) { }" to ${to.scriptPath}, or pick one of: ${listOrNone(methods)}.`
            : `It has no script; attach one that defines ${method}().`),
      );
    }
    if (this.connections.some((c) => c.from === from.id && c.signal === signal && c.to === to.id && c.method === method)) {
      throw new LoomError(`${from.getPath()}.${signal} is already connected to ${to.getPath()}.${method}.`);
    }
    const conn: ConnectionData = { from: from.id, signal, to: to.id, method, ...(flags ? { flags } : {}) };
    this.execute(new ConnectSignalCommand(conn, true));
  }

  disconnectSignal(fromPath: string, signal: string, toPath: string, method: string): void {
    const from = this.resolve(fromPath);
    const to = this.resolve(toPath);
    const conn = this.connections.find((c) => c.from === from.id && c.signal === signal && c.to === to.id && c.method === method);
    if (!conn) {
      const existing = this.connections.filter((c) => c.from === from.id).map((c) => `${c.signal} -> ${this.editTree.getNodeById(c.to)?.getPath()}.${c.method}`);
      throw new LoomError(`${from.getPath()}.${signal} is not connected to ${to.getPath()}.${method}. Connections from ${from.getPath()}: ${listOrNone(existing)}.`);
    }
    this.execute(new ConnectSignalCommand(conn, false));
  }

  addToGroup(path: string, group: string): void {
    const node = this.resolve(path);
    if (node.isInGroup(group)) return;
    this.execute(new GroupCommand(node.id, group, true));
  }

  removeFromGroup(path: string, group: string): void {
    const node = this.resolve(path);
    if (!node.isInGroup(group)) throw new LoomError(`${node.getPath()} is not in group "${group}". Its groups: ${listOrNone(node.getGroups())}.`);
    this.execute(new GroupCommand(node.id, group, false));
  }

  undo(): string {
    const c = this.stack.undo();
    if (!c) throw new LoomError("Nothing to undo.");
    return c.label;
  }
  redo(): string {
    const c = this.stack.redo();
    if (!c) throw new LoomError("Nothing to redo.");
    return c.label;
  }

  // ------------------------------------------------------------------ transforms (for reparent)

  transformSnapshot(node: Node): Record<string, unknown> | null {
    if (!(node instanceof Node2D)) return null;
    return { position: node.position.toArray(), rotation: node.rotation, scale: node.scale.toArray() };
  }
  restoreTransform(node: Node, snap: Record<string, unknown>): void {
    if (!(node instanceof Node2D)) return;
    const [px, py] = snap.position as [number, number];
    const [sx, sy] = snap.scale as [number, number];
    node.position.set(px, py);
    node.rotation = snap.rotation as number;
    node.scale.set(sx, sy);
  }
  globalTransformOf(node: Node): Transform2D | null {
    return node instanceof Node2D ? node.getGlobalTransform() : null;
  }
  setGlobalTransform(node: Node, t: Transform2D): void {
    if (node instanceof Node2D) node.setGlobalTransform(t);
  }

  // ------------------------------------------------------------------ play mode

  get isPlaying(): boolean {
    return this.game !== null;
  }
  get gameTree(): SceneTree | null {
    return this.game?.tree ?? null;
  }
  /** The tree the renderer should draw: the game while playing, else the edited scene. */
  get activeTree(): SceneTree {
    return this.game?.tree ?? this.editTree;
  }

  /**
   * Starts the game from a snapshot of the edited scene (or `scenePath`). In manual mode the game
   * only advances via `step()`, which makes runs deterministic for agents and tests.
   */
  async play(options: { manual?: boolean; scene?: string } = {}): Promise<SceneTree> {
    this.stopGame();
    const file = options.scene ? this.sceneContext(false).loadScene(options.scene) : this.serialize();
    const g = this.project.physics.gravity;
    const physics = await this.options.createPhysics(new Vector2(g[0], g[1]));
    const input = new InputState(InputMap.fromJSON(this.project.input));
    const tree = new SceneTree({
      physics,
      renderer: this.renderer,
      input,
      logger: this.logger,
      resources: this.resources,
      ...(this.options.audio ? { audio: this.options.audio } : {}),
      seed: this.project.seed,
      storage: this.userStorage,
      physicsTicksPerSecond: this.project.physics.ticksPerSecond,
      viewportSize: new Vector2(this.project.display.width, this.project.display.height),
      scenes: this.sceneContext(false),
    });
    const startedFrom = options.scene ?? this.scenePath ?? "(unsaved scene)";
    // The file is passed along so reloadCurrentScene() restarts from what was played, saved or not.
    try {
      tree._setCurrentScenePacked(new PackedScene(startedFrom, file));
    } catch (e) {
      tree.dispose();
      throw e;
    }
    this.game = { tree, manual: options.manual ?? false, startedFrom };
    this.logger.info(`Game started from ${startedFrom}${this.game.manual ? " (manual stepping)" : ""}.`, "play");
    return tree;
  }

  stopGame(): boolean {
    if (!this.game) return false;
    const t = this.game.tree;
    this.game = null;
    t.dispose();
    this.logger.info("Game stopped.", "play");
    this.editTree.emitChange({ type: "reset" });
    return true;
  }

  get isManual(): boolean {
    return this.game?.manual ?? false;
  }
  setManual(manual: boolean): void {
    if (this.game) this.game.manual = manual;
  }

  step(frames: number): SceneTree {
    if (!this.game) throw new LoomError("The game isn't running. Call play first.");
    this.game.manual = true;
    this.game.tree.step(frames);
    return this.game.tree;
  }

  /** Advances the game by wall-clock time (the browser's animation loop calls this). */
  tick(elapsed: number): void {
    if (this.game && !this.game.manual) this.game.tree.advance(elapsed);
    else this.activeTree.renderer?.render(this.activeTree);
  }

  sendInput(action: string, pressed: boolean): void {
    if (!this.game) throw new LoomError("The game isn't running. Call play first.");
    this.game.tree.input.pushAction(action, pressed);
  }

  /**
   * Sends pointer (mouse) input to the running game. `at` and `to` are a node path (its center) or an
   * [x, y] position in `space` ("world": through the current camera; "screen": viewport pixels).
   * Returns a description of what was queued, with the screen positions and frames it takes.
   */
  sendPointer(kind: PointerKind, at: PointerTarget, options: { to?: PointerTarget; space?: "world" | "screen"; button?: PointerButton; frames?: number } = {}): string {
    if (!this.game) throw new LoomError("The game isn't running. Call play first.");
    if (!POINTER_KINDS.includes(kind)) throw new LoomError(`Unknown pointer kind "${String(kind)}".${didYouMean(String(kind), POINTER_KINDS)} Use one of: ${POINTER_KINDS.join(", ")}.`);
    const button = options.button ?? "left";
    const b = POINTER_BUTTONS.indexOf(button);
    if (b < 0) throw new LoomError(`Unknown mouse button "${String(button)}". Use one of: ${POINTER_BUTTONS.join(", ")}.`);
    const space = options.space ?? "world";
    if (space !== "world" && space !== "screen") throw new LoomError(`space must be "world" or "screen", got ${JSON.stringify(space)}.`);
    const tree = this.game.tree;
    const input = tree.input;
    const from = this.pointerScreen(at, space, "at");
    const notes: string[] = [];
    const describe = (p: Vector2, target: PointerTarget) =>
      `${typeof target === "string" ? `${this.resolve(target, "game").getPath()} ` : ""}screen (${round(p.x)}, ${round(p.y)})`;
    const offscreen = (p: Vector2) => {
      if (p.x < 0 || p.y < 0 || p.x > tree.viewportSize.x || p.y > tree.viewportSize.y) {
        notes.push(`(${round(p.x)}, ${round(p.y)}) is outside the ${tree.viewportSize.x}x${tree.viewportSize.y} viewport; the game still receives it.`);
      }
    };
    offscreen(from);
    let frames = 1;
    let what: string;
    switch (kind) {
      case "move":
        input.pushMouseMotion(from.x, from.y);
        what = `Moved the pointer to ${describe(from, at)}`;
        break;
      case "press":
        input.pushMouseMotion(from.x, from.y);
        input.pushMouseButton(b, true, from.x, from.y);
        what = `Pressed ${button} at ${describe(from, at)} (held until a release)`;
        break;
      case "release":
        input.pushMouseMotion(from.x, from.y);
        input.pushMouseButton(b, false, from.x, from.y);
        what = `Released ${button} at ${describe(from, at)}`;
        break;
      case "click":
        input.pushMouseMotion(from.x, from.y);
        input.pushMouseButton(b, true, from.x, from.y);
        input.pushMouseButton(b, false, from.x, from.y, 1);
        frames = 2;
        what = `Clicked ${button} at ${describe(from, at)} (press on the next frame, release on the one after)`;
        break;
      case "drag": {
        if (options.to === undefined) throw new LoomError(`A drag needs "to": where to release, e.g. "to": [400, 300] or a node path.`);
        const to = this.pointerScreen(options.to, space, "to");
        offscreen(to);
        const n = options.frames ?? 10;
        if (!Number.isInteger(n) || n < 1) throw new LoomError(`frames must be a whole number of at least 1 (how many frames the drag takes), got ${n}.`);
        input.pushMouseMotion(from.x, from.y);
        input.pushMouseButton(b, true, from.x, from.y);
        for (let i = 1; i <= n; i++) input.pushMouseMotion(from.x + ((to.x - from.x) * i) / n, from.y + ((to.y - from.y) * i) / n, i);
        input.pushMouseButton(b, false, to.x, to.y, n);
        frames = n + 1;
        what = `Dragged ${button} from ${describe(from, at)} to ${describe(to, options.to)} over ${n} frames`;
        break;
      }
    }
    return [`${what}. Step at least ${frames} frame${frames > 1 ? "s" : ""} to apply it.`, ...notes].join(" ");
  }

  private pointerScreen(target: PointerTarget, space: "world" | "screen", arg: string): Vector2 {
    if (typeof target === "string") {
      const node = this.resolve(target, "game");
      if (!(node instanceof Node2D)) {
        throw new LoomError(`${node.getPath()} is a ${node.nativeTypeName}, which has no position. Point at a 2D node (Node2D, Button, ColorRect, a body...) or pass [x, y].`);
      }
      // Aim at the middle of things drawn from their top-left corner.
      const n = node as unknown as { size?: unknown; centered?: unknown };
      const center = n.size instanceof Vector2 && n.centered === false ? node.toGlobal(new Vector2(n.size.x / 2, n.size.y / 2)) : node.globalPosition;
      return node.canvasToScreen(center);
    }
    if (!Array.isArray(target) || target.length !== 2 || !target.every((v) => typeof v === "number" && Number.isFinite(v))) {
      throw new LoomError(`"${arg}" must be a node path (e.g. "Hud/Start") or a position [x, y], got ${JSON.stringify(target)}.`);
    }
    const p = new Vector2(target[0], target[1]);
    return space === "world" ? worldToScreen(this.game!.tree, p) : p;
  }

  getLogs(since = 0, level?: LogLevel): string {
    const entries = this.logger.getEntries(since, level);
    if (!entries.length) return `No log entries${since ? ` after #${since}` : ""}.`;
    return entries
      .map((e) => `#${e.seq} [${e.level}] f${e.frame}${e.source ? ` ${e.source}` : ""}: ${e.message}${e.count > 1 ? ` (x${e.count})` : ""}`)
      .join("\n");
  }

  /** Current camera info for screenshots/status. */
  cameraInfo(): string {
    const cam = Camera2D.getCurrent(this.activeTree);
    return cam ? `camera ${cam.getPath()} centered at ${cam.getScreenCenterPosition().toString()}` : "no camera (view origin at top-left)";
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}


function listMethods(node: Node): string[] {
  const out = new Set<string>();
  for (const k of Object.keys(node)) if (typeof (node as unknown as Record<string, unknown>)[k] === "function") out.add(k);
  for (let p = Object.getPrototypeOf(node); p && p !== Node.prototype; p = Object.getPrototypeOf(p)) {
    if (!Object.hasOwn(p.constructor, "_isScript")) break;
    for (const k of Object.getOwnPropertyNames(p)) if (k !== "constructor" && typeof p[k] === "function") out.add(k);
  }
  return [...out].filter((m) => !m.startsWith("_"));
}

/** Converts a JSON value for a script field in the running game, shaped like the field's current value. */
function gameFieldValue(cur: unknown, value: unknown, where: string): unknown {
  const vec = (v: unknown, at: string): Vector2 => {
    if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== "number" || typeof v[1] !== "number") {
      throw new LoomError(`${at} is a Vector2; pass [x, y] (got ${JSON.stringify(v)}).`);
    }
    return new Vector2(v[0], v[1]);
  };
  if (cur instanceof Vector2) return vec(value, where);
  if (cur === null || cur === undefined || ["number", "string", "boolean"].includes(typeof cur)) return value;
  const plain = (o: object) => Array.isArray(o) || Object.getPrototypeOf(o) === Object.prototype || Object.getPrototypeOf(o) === null;
  if (typeof cur === "object" && plain(cur)) {
    if (Array.isArray(cur) !== Array.isArray(value) || value === null || typeof value !== "object") {
      throw new LoomError(`${where} holds ${Array.isArray(cur) ? "an array" : "an object"}; pass JSON of the same kind (got ${JSON.stringify(value)}).`);
    }
    const copy = JSON.parse(JSON.stringify(value)) as unknown;
    // Arrays of vectors stay vectors: [[x, y], ...].
    if (Array.isArray(cur) && Array.isArray(copy) && cur[0] instanceof Vector2) return copy.map((v, i) => vec(v, `${where}[${i}]`));
    return copy;
  }
  const kind = (cur as object).constructor?.name ?? typeof cur;
  throw new LoomError(`${where} holds a ${kind}; only numbers, strings, booleans, vectors and plain arrays/objects can be set from outside. Set the plain fields it is made of instead.`);
}
