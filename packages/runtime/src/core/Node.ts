import { didYouMean, listOrNone, LoomError } from "./errors";
import { newId } from "./ids";
import { prop } from "./props";
import { Signal, signal } from "./Signal";
import type { SceneTree } from "./SceneTree";
import type { InputEvent } from "../input/InputEvent";
import type { Tween } from "../animation/Tween";

export type ProcessMode = "inherit" | "pausable" | "whenPaused" | "always" | "disabled";

const NAME_INVALID = /[/:%@."]/;

/**
 * Base of every node. Dimension-agnostic: no transform, no rendering.
 *
 * Lifecycle hooks (all optional, override in subclasses or scripts):
 *   enterTree()              top-down when added to an active tree
 *   ready()                  bottom-up, once, after the node and its children entered
 *   physicsProcess(delta)    every fixed physics step, tree order
 *   process(delta)           every frame, tree order
 *   input(event)             input events, reverse tree order
 *   unhandledInput(event)    input not handled by input()
 *   exitTree()               bottom-up when removed from the tree
 */
export class Node {
  static readonly typeName: string = "Node";

  /** Stable id. Preserved through save/load and rename. */
  id: string = newId();

  /** Whether the node runs while `tree.paused` is set. "inherit" takes the parent's mode (the root counts as "pausable"). */
  @prop({ enum: ["inherit", "pausable", "whenPaused", "always", "disabled"] })
  processMode: ProcessMode = "inherit";
  /** Lower runs process() earlier among nodes; ties keep tree order. */
  @prop({ type: "int" }) processPriority = 0;
  /** Lower runs physicsProcess() earlier among nodes; ties keep tree order. */
  @prop({ type: "int" }) processPhysicsPriority = 0;
  /** Lets other nodes in this scene find it with `%Name`. */
  @prop uniqueName = false;

  treeEntered = signal();
  treeExiting = signal();

  private _name = "";
  private _parent: Node | null = null;
  private _children: Node[] = [];
  private _groups = new Set<string>();
  /** @internal */ _tree: SceneTree | null = null;
  /** @internal */ _readyCalled = false;
  /** @internal */ _readyRequested = true;
  /** @internal */ _queuedForDeletion = false;
  /** @internal */ _freed = false;
  /** @internal res:// path of the script this node runs, if any (also set for `new MyScript()` in code). */
  _scriptPath: string | null = (this.constructor as { _scriptPath?: string })._scriptPath ?? null;
  /** @internal res:// path of the scene this node is the instance root of. */
  _instanceOf: string | null = null;
  /** @internal The instance root this node belongs to (for nodes inside an instanced scene). */
  _instanceOwner: Node | null = null;
  /** @internal Signals on other nodes that hold connections owned by this node. */
  private _incoming = new Set<{ _disconnectOwner(node: Node): void }>();
  private _signals: Map<string, Signal<unknown[]>> | null = null;

  // Optional lifecycle hooks. Declared (not defined) so the tree can skip nodes that don't use them.
  enterTree?(): void;
  ready?(): void;
  process?(delta: number): void;
  physicsProcess?(delta: number): void;
  input?(event: InputEvent): void;
  unhandledInput?(event: InputEvent): void;
  exitTree?(): void;

  /** @internal Engine-side hooks for built-in node types; run before the user hook. */
  _internalEnterTree?(): void;
  _internalExitTree?(): void;
  _internalReady?(): void;
  _internalProcess?(delta: number): void;
  _internalPhysicsProcess?(delta: number): void;
  /** @internal Pointer handling of UI nodes (Button); runs between input() and unhandledInput(). */
  _internalGuiInput?(event: InputEvent): void;

  constructor(name?: string) {
    this._name = name ?? (this.constructor as typeof Node).typeName;
  }

  // ---------------------------------------------------------------- identity

  get typeName(): string {
    return (this.constructor as typeof Node).typeName;
  }

  /** Name of the built-in type this node is (scripts report their base type). */
  get nativeTypeName(): string {
    let c = this.constructor as typeof Node;
    while (c && Object.hasOwn(c, "_isScript")) c = Object.getPrototypeOf(c) as typeof Node;
    return c.typeName;
  }

  get scriptPath(): string | null {
    return this._scriptPath;
  }

  get name(): string {
    return this._name;
  }
  set name(value: string) {
    if (value === this._name) return;
    validateName(value);
    const sibling = this._parent?._children.find((c) => c !== this && c._name === value);
    if (sibling) {
      throw new LoomError(
        `Can't rename ${this.getPath()} to "${value}": its parent already has a child with that name. Sibling names must be unique.`,
      );
    }
    this._name = value;
  }

  /** True if `type` is this node's type or one of its base types (built-in or script class name). */
  is(type: string | (abstract new (...args: never[]) => Node)): boolean {
    if (typeof type === "function") return this instanceof type;
    for (let c = this.constructor as typeof Node; c && c !== (Object as unknown); c = Object.getPrototypeOf(c)) {
      if (Object.hasOwn(c, "typeName") && c.typeName === type) return true;
      if (c.name === type) return true;
      if (c === Node) break;
    }
    return false;
  }

  // ---------------------------------------------------------------- tree structure

  getParent<T extends Node = Node>(): T | null {
    return this._parent as T | null;
  }
  getChildren(): readonly Node[] {
    return this._children;
  }
  getChildCount(): number {
    return this._children.length;
  }
  getChild<T extends Node = Node>(index: number): T {
    const i = index < 0 ? this._children.length + index : index;
    const c = this._children[i];
    if (!c) {
      throw new LoomError(`${this.getPath()} has ${this._children.length} children; index ${index} is out of range.`);
    }
    return c as T;
  }
  getIndex(): number {
    return this._parent ? this._parent._children.indexOf(this) : -1;
  }
  getTree(): SceneTree {
    if (!this._tree) {
      throw new LoomError(`${this.getPath()} is not inside a scene tree. Add it to the tree before calling getTree().`);
    }
    return this._tree;
  }
  isInsideTree(): boolean {
    return this._tree !== null;
  }
  isNodeReady(): boolean {
    return this._readyCalled;
  }
  isAncestorOf(node: Node): boolean {
    for (let p = node._parent; p; p = p._parent) if (p === this) return true;
    return false;
  }

  addChild(child: Node, options: { index?: number } = {}): Node {
    if (this._freed) throw new LoomError(`Can't add a child to ${this.getPath()}: it has been freed.`);
    if (child._freed) throw new LoomError(`Can't add "${child.name}": it has been freed.`);
    if (child === this) throw new LoomError(`Can't add ${this.getPath()} as a child of itself.`);
    if (child._parent) {
      throw new LoomError(
        `Can't add "${child.name}" to ${this.getPath()}: it already has a parent (${child._parent.getPath()}). Use reparent() or remove it first.`,
      );
    }
    if (child.isAncestorOf(this)) {
      throw new LoomError(`Can't add "${child.name}" to ${this.getPath()}: it's an ancestor of that node.`);
    }
    child._name = this.uniqueChildName(child._name);
    child.getSignals();
    const idx = options.index;
    if (idx === undefined || idx >= this._children.length) this._children.push(child);
    else this._children.splice(Math.max(0, idx), 0, child);
    child._parent = this;
    if (this._tree) {
      this._tree._onNodeAdded(child);
      child._propagateEnterTree(this._tree);
      if (!this._tree.editMode) child._propagateReady();
    }
    return child;
  }

  removeChild(child: Node): void {
    if (child._parent !== this) {
      throw new LoomError(`Can't remove "${child.name}" from ${this.getPath()}: it's not a child of that node.`);
    }
    const tree = this._tree;
    if (tree) child._propagateExitTree();
    const i = this._children.indexOf(child);
    this._children.splice(i, 1);
    child._parent = null;
    if (tree) tree._onNodeRemoved(child);
  }

  moveChild(child: Node, toIndex: number): void {
    const i = this._children.indexOf(child);
    if (i < 0) throw new LoomError(`"${child.name}" is not a child of ${this.getPath()}.`);
    this._children.splice(i, 1);
    const to = toIndex < 0 ? this._children.length + 1 + toIndex : toIndex;
    this._children.splice(Math.min(Math.max(0, to), this._children.length), 0, child);
  }

  reparent(newParent: Node, options: { index?: number } = {}): void {
    if (this._parent) this._parent.removeChild(this);
    newParent.addChild(this, options);
  }

  /** Name that's unique among this node's children (appends 2, 3, ... on collision). */
  uniqueChildName(base: string): string {
    if (!this._children.some((c) => c._name === base)) return base;
    const stem = base.replace(/\d+$/, "");
    for (let n = 2; ; n++) {
      const candidate = `${stem}${n}`;
      if (!this._children.some((c) => c._name === candidate)) return candidate;
    }
  }

  // ---------------------------------------------------------------- paths

  /** Absolute path in the tree ("/Level/Player"), or a relative chain if not in a tree. */
  getPath(): string {
    if (this._tree && this === this._tree.root) return "/";
    const parts: string[] = [];
    let n: Node | null = this;
    while (n && !(n._tree && n === n._tree.root)) {
      parts.unshift(n._name);
      n = n._parent;
    }
    return n ? `/${parts.join("/")}` : parts.join("/");
  }

  /** Path from `this` to `node` (e.g. "Hitbox", "../Enemy"). */
  getPathTo(node: Node): string {
    if (node === this) return ".";
    const up: Node[] = [];
    for (let a: Node | null = this; a; a = a._parent) up.push(a);
    const downNames: string[] = [];
    let b: Node | null = node;
    while (b && !up.includes(b)) {
      downNames.unshift(b._name);
      b = b._parent;
    }
    if (!b) throw new LoomError(`${node.getPath()} and ${this.getPath()} are not in the same tree.`);
    const ups = up.indexOf(b);
    const parts = [...Array<string>(ups).fill(".."), ...downNames];
    return parts.length ? parts.join("/") : ".";
  }

  /** Node at `path`, or throws an error naming the closest match. Alias: `$`. */
  getNode<T extends Node = Node>(path: string): T {
    const r = this.resolvePath(path);
    if (r.node) return r.node as T;
    throw new LoomError(r.error);
  }

  /** Shorthand for getNode: `this.$<Area2D>("Hitbox")`. */
  $<T extends Node = Node>(path: string): T {
    return this.getNode<T>(path);
  }

  getNodeOrNull<T extends Node = Node>(path: string): T | null {
    return this.resolvePath(path).node as T | null;
  }

  hasNode(path: string): boolean {
    return this.resolvePath(path).node !== null;
  }

  /** @internal */
  resolvePath(path: string): { node: Node | null; error: string } {
    let cur: Node | null = this;
    let rest = path.trim();
    if (rest === "" || rest === ".") return { node: this, error: "" };
    if (rest.startsWith("/")) {
      if (!this._tree) {
        return { node: null, error: `Can't resolve absolute path "${path}": ${this.getPath()} is not inside a scene tree.` };
      }
      cur = this._tree.root;
      rest = rest.slice(1);
    } else if (rest.startsWith("%")) {
      const slash = rest.indexOf("/");
      const uname = slash < 0 ? rest.slice(1) : rest.slice(1, slash);
      const scope = this.sceneRootForUnique();
      const found = scope ? findUnique(scope, uname) : null;
      if (!found) {
        const names: string[] = [];
        if (scope) collectUnique(scope, names);
        return {
          node: null,
          error:
            `No node with unique name "%${uname}" in this scene.${didYouMean(uname, names)} ` +
            `Unique names: ${listOrNone(names.map((n) => "%" + n))}. Set uniqueName = true on a node to make it reachable with %Name.`,
        };
      }
      cur = found;
      rest = slash < 0 ? "" : rest.slice(slash + 1);
    }
    const segments = rest.split("/").filter((s) => s.length > 0 && s !== ".");
    for (const seg of segments) {
      if (seg === "..") {
        if (!cur._parent || (cur._tree && cur === cur._tree.root)) {
          return { node: null, error: `No node at "${path}" from ${this.getPath()}: "${cur.getPath()}" has no parent.` };
        }
        cur = cur._parent;
        continue;
      }
      const next: Node | undefined = cur._children.find((c) => c._name === seg);
      if (!next) {
        const names = cur._children.map((c) => c._name);
        const where = cur.getPath();
        const from = path.startsWith("/") ? "" : ` (relative to ${this.getPath()})`;
        let hint = didYouMean(seg, names);
        if (hint) {
          const fixed = path.replace(new RegExp(`(^|/)${escapeRe(seg)}(?=/|$)`), `$1${names.find((n) => hint.includes(`"${n}"`))}`);
          hint = ` Did you mean "${fixed}"?`;
        }
        return {
          node: null,
          error: `No node at "${path}"${from}.${hint} Children of ${where}: ${listOrNone(names)}.`,
        };
      }
      cur = next;
    }
    return { node: cur, error: "" };
  }

  private sceneRootForUnique(): Node | null {
    if (this._instanceOwner) return this._instanceOwner;
    if (this._instanceOf) return this;
    if (this._tree?.currentScene) return this._tree.currentScene;
    let n: Node = this;
    while (n._parent) n = n._parent;
    return n;
  }

  findChild<T extends Node = Node>(pattern: string, recursive = true): T | null {
    const re = globToRegExp(pattern);
    const stack = [...this._children];
    while (stack.length) {
      const n = stack.shift()!;
      if (re.test(n._name)) return n as T;
      if (recursive) stack.push(...n._children);
    }
    return null;
  }

  findChildren<T extends Node = Node>(pattern = "*", type?: string, recursive = true): T[] {
    const re = globToRegExp(pattern);
    const out: T[] = [];
    const visit = (n: Node) => {
      for (const c of n._children) {
        if (re.test(c._name) && (!type || c.is(type))) out.push(c as T);
        if (recursive) visit(c);
      }
    };
    visit(this);
    return out;
  }

  // ---------------------------------------------------------------- groups

  addToGroup(group: string): void {
    if (this._groups.has(group)) return;
    this._groups.add(group);
    this._tree?._groupAdd(group, this);
  }
  removeFromGroup(group: string): void {
    if (!this._groups.delete(group)) return;
    this._tree?._groupRemove(group, this);
  }
  isInGroup(group: string): boolean {
    return this._groups.has(group);
  }
  getGroups(): string[] {
    return [...this._groups];
  }

  // ---------------------------------------------------------------- signals

  /** All signals declared on this node, by name. */
  getSignals(): ReadonlyMap<string, Signal<unknown[]>> {
    if (!this._signals) {
      this._signals = new Map();
      for (const key of Object.keys(this)) {
        const v = (this as unknown as Record<string, unknown>)[key];
        if (v instanceof Signal) {
          v.name = key;
          v.emitter = this;
          this._signals.set(key, v as Signal<unknown[]>);
        }
      }
    }
    return this._signals;
  }

  getSignal(name: string): Signal<unknown[]> {
    const s = this.getSignals().get(name);
    if (!s) {
      const names = [...this.getSignals().keys()];
      throw new LoomError(
        `${this.getPath()} (${this.typeName}) has no signal "${name}".${didYouMean(name, names)} Signals: ${listOrNone(names)}.`,
      );
    }
    return s;
  }

  hasSignal(name: string): boolean {
    return this.getSignals().has(name);
  }

  /** @internal */
  _trackIncoming(sig: { _disconnectOwner(node: Node): void }): void {
    this._incoming.add(sig);
  }

  // ---------------------------------------------------------------- lifecycle & deletion

  /** Makes ready() run again the next time this node enters the tree. */
  requestReady(): void {
    this._readyRequested = true;
  }

  /**
   * Creates a Tween bound to this node: it starts on the next frame, pauses when this node can't
   * process, and stops when this node is freed. Add tweeners right away, e.g.
   * `this.createTween().tweenProperty(this, "position", new Vector2(300, 100), 0.5)`.
   */
  createTween(): Tween {
    if (!this._tree) throw new LoomError(`Can't create a tween on ${this.name}: it isn't in the scene tree yet. Create it in ready() or later.`);
    return this._tree.createTween().bindNode(this);
  }

  /** Frees this node at the end of the current frame. Safe to call during iteration and signal handlers. */
  queueFree(): void {
    if (this._freed || this._queuedForDeletion) return;
    if (this._tree) {
      this._queuedForDeletion = true;
      this._tree._queueFree(this);
    } else {
      this.free();
    }
  }

  isQueuedForDeletion(): boolean {
    return this._queuedForDeletion;
  }

  /** Frees this node and its children immediately. Prefer queueFree() inside game logic. */
  free(): void {
    if (this._freed) return;
    if (this._parent) this._parent.removeChild(this);
    this._freeRecursive();
  }

  private _freeRecursive(): void {
    for (const c of [...this._children]) c._freeRecursive();
    this._children = [];
    this._freed = true;
    for (const s of this.getSignals().values()) s._disconnectAll();
    for (const s of this._incoming) s._disconnectOwner(this);
    this._incoming.clear();
  }

  /** Calls `fn` at the end of the current frame. */
  callDeferred(fn: () => void): void {
    if (this._tree) this._tree.callDeferred(fn);
    else fn();
  }

  /** @internal */
  _propagateEnterTree(tree: SceneTree): void {
    this._tree = tree;
    for (const g of this._groups) tree._groupAdd(g, this);
    if (!tree.editMode) {
      tree._invoke(this, "_internalEnterTree");
      tree._invoke(this, "enterTree");
      this.treeEntered.emit();
    }
    for (const c of this._children) c._propagateEnterTree(tree);
  }

  /** @internal */
  _propagateReady(): void {
    for (const c of [...this._children]) c._propagateReady();
    if (this._readyRequested && this._tree && !this._freed) {
      this._readyRequested = false;
      this._readyCalled = true;
      if (!this._tree.editMode) this._tree._invoke(this, "_internalReady");
      this._tree._invoke(this, "ready");
    }
  }

  /** @internal */
  _propagateExitTree(): void {
    const tree = this._tree;
    if (!tree) return;
    for (let i = this._children.length - 1; i >= 0; i--) this._children[i]!._propagateExitTree();
    if (!tree.editMode) {
      this.treeExiting.emit();
      tree._invoke(this, "exitTree");
      tree._invoke(this, "_internalExitTree");
    }
    for (const g of this._groups) tree._groupRemove(g, this);
    this._tree = null;
  }

  /** @internal Effective process mode after resolving "inherit". */
  _effectiveProcessMode(): Exclude<ProcessMode, "inherit"> {
    for (let n: Node | null = this; n; n = n._parent) {
      if (n.processMode !== "inherit") return n.processMode;
    }
    return "pausable";
  }

  toString(): string {
    return `${this.typeName}(${this.getPath() || this._name})`;
  }
}

export function validateName(name: string): void {
  if (typeof name !== "string" || name.length === 0) throw new LoomError(`Node names can't be empty.`);
  if (NAME_INVALID.test(name)) {
    throw new LoomError(`Invalid node name "${name}": names can't contain / : % @ . or ". Try "${name.replace(/[/:%@."]/g, "_")}".`);
  }
}

function findUnique(root: Node, name: string): Node | null {
  for (const c of root.getChildren()) {
    if (c.uniqueName && c.name === name) return c;
    if (!c._instanceOf) {
      const f = findUnique(c, name);
      if (f) return f;
    }
  }
  return null;
}

function collectUnique(root: Node, out: string[]): void {
  for (const c of root.getChildren()) {
    if (c.uniqueName) out.push(c.name);
    if (!c._instanceOf) collectUnique(c, out);
  }
}

function globToRegExp(pattern: string): RegExp {
  return new RegExp("^" + pattern.split("*").map(escapeRe).join(".*") + "$");
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

