import * as Loom from "@loom/runtime";
import {
  CanvasItem,
  CanvasLayer,
  Node2D,
  RapierPhysicsServer2D,
  Transform2D,
  walk,
  type LogEntry,
  type Node,
  type SceneTree,
} from "@loom/runtime";
import { createRpcHandler, EditorSession, type RpcRequest } from "@loom/commands";
import type { LocalBounds, PixiRenderer } from "@loom/render-pixi";
import { BridgeConnection, type ConnectionState, type ProjectFile } from "./backend";

export type Tool = "select" | "move" | "rotate" | "scale";

export interface Toast {
  id: number;
  text: string;
  level: "info" | "error";
}

export interface ModalButton {
  label: string;
  value: string;
  primary?: boolean;
}

export interface Modal {
  title: string;
  message?: string;
  /** Text fields shown in the dialog; their values come back in the result. */
  fields?: { key: string; label: string; value: string; options?: string[] }[];
  buttons: ModalButton[];
  resolve: (r: { button: string; values: Record<string, string> }) => void;
}

/** Editor camera: world point (x, y) at the viewport's top-left, `zoom` CSS pixels per world unit. */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

type Listener = () => void;

/**
 * Everything the editor UI shows lives in the EditorSession (engine state is never copied into
 * React). This class adds editor-only state (selection, camera, tool), runs the frame loop and
 * notifies React through a version number (useSyncExternalStore).
 */
export class EditorApp {
  readonly session: EditorSession;
  readonly bridge: BridgeConnection;
  version = 0;
  logVersion = 0;
  selectedId: string | null = null;
  /** Node whose name is being edited in the hierarchy. */
  renamingId: string | null = null;
  view: View = { x: -40, y: -40, zoom: 0.75 };
  tool: Tool = "select";
  snap = false;
  gridSize = 16;
  /** Collision shapes while playing (always drawn while editing). */
  showShapesInGame = false;
  files: ProjectFile[] = [];
  toasts: Toast[] = [];
  modal: Modal | null = null;
  /** CSS size of the viewport panel. */
  viewportSize = { width: 800, height: 600 };
  readonly dpr = Math.min(2, window.devicePixelRatio || 1);
  private listeners = new Set<Listener>();
  private logListeners = new Set<Listener>();
  private signature = "";
  private treeUnsub: (() => void) | null = null;
  private subscribedTree: SceneTree | null = null;
  private rpcDepth = 0;
  private toastId = 0;
  private canvasKey = "";
  private lastFrame = performance.now();
  /** Called after the scene is drawn each frame (the viewport draws its overlay). */
  onFrame: (() => void) | null = null;

  constructor(
    readonly renderer: PixiRenderer,
    wsUrl: string,
  ) {
    this.session = new EditorSession({
      modules: { "@loom/runtime": Loom },
      createPhysics: (g) => RapierPhysicsServer2D.create(g),
      renderer,
    });
    renderer.useEditorView = (tree) => tree === this.session.editTree;
    renderer.shapeFillAlpha = 0.08;
    this.session.logger.echo = true;
    this.session.logger.onEntry(() => this.bumpLogs());
    this.session.stack.onChange(() => {
      // Edits made by the UI (not by the agent's calls) make the bridge's replay journal stale.
      if (this.rpcDepth === 0) this.notifyEdited();
      this.bump();
    });
    const rpc = createRpcHandler(this.session, {
      kind: "browser editor",
      // So the agent can act on "this" / "the selected node" when the human refers to it.
      describeHost: () => {
        const n = this.selected;
        return [`editor selection: ${n ? `${n.getPath()} (${this.session.registry.infoForNode(n).name})` : "(nothing selected)"}`];
      },
      screenshot: async () => {
        for (let i = 0; i < 20 && !renderer.texturesSettled; i++) await new Promise((r) => setTimeout(r, 50));
        const d = this.session.project.display;
        return renderer.screenshot({ width: d.width, height: d.height });
      },
    });
    this.bridge = new BridgeConnection(wsUrl, async (req: RpcRequest) => {
      this.rpcDepth++;
      try {
        return await rpc(req);
      } finally {
        this.rpcDepth--;
        this.bump();
      }
    });
    this.bridge.onState = (s) => {
      if (s === "connected") void this.refreshFiles();
      this.bump();
    };
    this.bridge.onFilesChanged = () => void this.refreshFiles();
  }

  /** Lets the bridge know about UI edits (it keeps a copy of the scene for handoffs). */
  notifyEdited(): void {
    this.bridge.edited(() => {
      const s = this.session;
      return s.hasScene ? { path: s.scenePath, file: s.serialize(), dirty: s.isDirty } : null;
    });
  }

  start(): void {
    this.bridge.connect();
    window.addEventListener("pagehide", () => this.bridge.flushEdited());
    requestAnimationFrame(this.frame);
  }

  // ------------------------------------------------------------------ React store

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = (): number => this.version;
  subscribeLogs = (fn: Listener): (() => void) => {
    this.logListeners.add(fn);
    return () => this.logListeners.delete(fn);
  };
  getLogVersion = (): number => this.logVersion;

  bump(): void {
    this.version++;
    for (const l of this.listeners) l();
  }
  private bumpLogs(): void {
    this.logVersion++;
    for (const l of this.logListeners) l();
  }

  get connection(): ConnectionState {
    return this.bridge.state;
  }

  // ------------------------------------------------------------------ frame loop

  private frame = (now: number): void => {
    const dt = Math.min(0.25, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const s = this.session;
    if (this.subscribedTree !== s.editTree) {
      this.treeUnsub?.();
      this.subscribedTree = s.editTree;
      this.treeUnsub = s.editTree.onChange(() => this.bump());
      if (this.selectedId && !this.nodeById(this.selectedId)) this.selectedId = null;
    }
    s.editTree.debugCollisions = true;
    if (s.gameTree) s.gameTree.debugCollisions = this.showShapesInGame;
    this.syncCanvas();
    this.renderer.editorView = { x: this.view.x, y: this.view.y, zoom: this.view.zoom * this.dpr };
    s.tick(dt);
    this.onFrame?.();
    const sig = [s.isPlaying, s.isManual, s.scenePath, s.isDirty, s.stack.stateId, s.hasScene, s.project.name].join("|");
    if (sig !== this.signature) {
      this.signature = sig;
      document.title = `${s.hasScene ? `${sceneName(s.scenePath)}${s.isDirty ? " •" : ""} — ` : ""}${s.project.name} — Loom`;
      this.bump();
    }
    requestAnimationFrame(this.frame);
  };

  /** Editing: the canvas fills the panel. Playing: it has the game's resolution (scaled by CSS). */
  private syncCanvas(): void {
    const d = this.session.project.display;
    const playing = this.session.isPlaying;
    const w = playing ? d.width : Math.max(1, Math.round(this.viewportSize.width * this.dpr));
    const h = playing ? d.height : Math.max(1, Math.round(this.viewportSize.height * this.dpr));
    const key = `${w}x${h}|${d.clearColor}|${playing}`;
    if (key === this.canvasKey) return;
    this.canvasKey = key;
    this.renderer.resize(w, h);
    this.renderer.setBackground(d.clearColor);
    // Editing: transparent, so the grid (drawn underneath) shows through.
    this.renderer.setBackgroundAlpha(playing ? 1 : 0);
  }

  // ------------------------------------------------------------------ nodes and selection

  nodeById(id: string): Node | null {
    if (!this.session.hasScene) return null;
    let found: Node | null = null;
    walk(this.session.sceneRoot, (n) => {
      if (n.id === id) found = n;
    });
    return found;
  }

  get selected(): Node | null {
    return this.selectedId ? this.nodeById(this.selectedId) : null;
  }

  select(node: Node | null): void {
    this.selectedId = node?.id ?? null;
    this.renamingId = null;
    this.bump();
  }

  /** The path of a node relative to the scene root, as the session's path-based API expects. */
  pathOf(node: Node): string {
    const root = this.session.sceneRoot;
    return node === root ? "." : root.getPathTo(node);
  }

  /** Runs a UI edit, reporting errors as a toast. Returns false if it failed. */
  edit(fn: () => void): boolean {
    try {
      fn();
      return true;
    } catch (e) {
      this.toast((e as Error).message, "error");
      return false;
    } finally {
      this.bump();
    }
  }

  undo(): void {
    if (this.session.stack.canUndo()) this.edit(() => this.session.undo());
  }
  redo(): void {
    if (this.session.stack.canRedo()) this.edit(() => this.session.redo());
  }

  deleteSelected(): void {
    const n = this.selected;
    if (!n || n === this.session.sceneRoot) return;
    const parent = n.getParent();
    if (this.edit(() => this.session.deleteNode(this.pathOf(n)))) this.select(parent);
  }

  duplicateSelected(): void {
    const n = this.selected;
    if (!n || n === this.session.sceneRoot) return;
    this.edit(() => this.select(this.session.duplicateNode(this.pathOf(n))));
  }

  // ------------------------------------------------------------------ canvas-space geometry

  /** A node's transform on the 2D canvas (global transform, plus its CanvasLayer's offset). */
  canvasTransform(node: Node): Transform2D | null {
    if (!(node instanceof Node2D)) return null;
    const g = node.getGlobalTransform();
    const layer = CanvasLayer.of(node);
    if (layer) {
      g.tx += layer.offset.x;
      g.ty += layer.offset.y;
    }
    return g;
  }

  /** Inverse of the parent's canvas transform (to turn canvas positions into local ones). */
  parentCanvasInverse(node: Node): Transform2D {
    const p = node.getParent();
    const t = p ? this.canvasTransform(p) : null;
    if (t) return t.affineInverse();
    const layer = CanvasLayer.of(node);
    const base = new Transform2D();
    if (layer) {
      base.tx = -layer.offset.x;
      base.ty = -layer.offset.y;
    }
    return base;
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return { x: this.view.x + sx / this.view.zoom, y: this.view.y + sy / this.view.zoom };
  }
  worldToScreen(x: number, y: number): { x: number; y: number } {
    return { x: (x - this.view.x) * this.view.zoom, y: (y - this.view.y) * this.view.zoom };
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    const before = this.screenToWorld(sx, sy);
    this.view.zoom = Math.min(32, Math.max(0.05, this.view.zoom * factor));
    this.view.x = before.x - sx / this.view.zoom;
    this.view.y = before.y - sy / this.view.zoom;
    this.bump();
  }

  /** Fits a world rectangle in the viewport. */
  frameRect(x: number, y: number, w: number, h: number, margin = 40): void {
    const vw = this.viewportSize.width;
    const vh = this.viewportSize.height;
    const zoom = Math.min(16, Math.max(0.05, Math.min((vw - margin * 2) / Math.max(w, 1), (vh - margin * 2) / Math.max(h, 1))));
    this.view = { zoom, x: x + w / 2 - vw / 2 / zoom, y: y + h / 2 - vh / 2 / zoom };
    this.bump();
  }

  frameGame(): void {
    const d = this.session.project.display;
    this.frameRect(0, 0, d.width, d.height);
  }

  /**
   * What a node draws, in its local space: its own content, or for nodes that draw nothing (bodies,
   * plain Node2D) the union of what its descendants draw. Null if nothing is drawn.
   */
  boundsOf(node: Node): LocalBounds | null {
    const own = this.renderer.localBoundsOf(node);
    if (own) return own;
    const t = this.canvasTransform(node);
    if (!t) return null;
    const inv = t.affineInverse();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    walk(node, (d) => {
      if (d === node || !(d instanceof CanvasItem) || !d.isVisibleInTree()) return;
      const b = this.renderer.localBoundsOf(d);
      const dt = b && this.canvasTransform(d);
      if (!b || !dt) return;
      for (const [x, y] of corners(b)) {
        const p = inv.xform(dt.xform(new Loom.Vector2(x, y)));
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
    });
    return minX <= maxX ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
  }

  frameSelected(): void {
    const n = this.selected;
    const t = n ? this.canvasTransform(n) : null;
    if (!n || !t) return this.frameGame();
    const b = this.boundsOf(n) ?? { x: -32, y: -32, width: 64, height: 64 };
    const pts = corners(b).map(([x, y]) => t.xform(new Loom.Vector2(x, y)));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    this.frameRect(minX, minY, Math.max(...xs) - minX, Math.max(...ys) - minY, 120);
    this.view.zoom = Math.min(this.view.zoom, 4);
    const cx = (minX + Math.max(...xs)) / 2;
    const cy = (minY + Math.max(...ys)) / 2;
    this.view.x = cx - this.viewportSize.width / 2 / this.view.zoom;
    this.view.y = cy - this.viewportSize.height / 2 / this.view.zoom;
  }

  /** Visible nodes under a canvas point, topmost first. Collision shapes come after drawn content. */
  pick(wx: number, wy: number, tolerancePx = 6): Node[] {
    if (!this.session.hasScene) return [];
    const hits: { node: Node; z: number; shape: boolean }[] = [];
    let order = 0;
    walk(this.session.sceneRoot, (n) => {
      order++;
      if (!(n instanceof CanvasItem) || !n.isVisibleInTree()) return;
      const t = this.canvasTransform(n);
      if (!t) return;
      const local = t.affineInverse().xform(new Loom.Vector2(wx, wy));
      const b = this.renderer.localBoundsOf(n);
      const shape = n instanceof Loom.CollisionShape2D;
      const z = n.getEffectiveZIndex() * 1_000_000 + order + (CanvasLayer.of(n) ? 1e12 : 0);
      if (b) {
        if (local.x >= b.x && local.x <= b.x + b.width && local.y >= b.y && local.y <= b.y + b.height) hits.push({ node: n, z, shape });
        return;
      }
      // Nodes that draw nothing (bodies, cameras, plain Node2D) are picked near their origin.
      const o = t.origin;
      if (Math.hypot(o.x - wx, o.y - wy) * this.view.zoom <= tolerancePx) hits.push({ node: n, z: z - 1e13, shape: false });
    });
    hits.sort((a, b) => Number(a.shape) - Number(b.shape) || b.z - a.z);
    return hits.map((h) => h.node);
  }

  /**
   * Which node a click on `hit` selects. Like grouped objects in drawing apps: a click selects the
   * hit's ancestor at the level of the current selection (top-level nodes at first), so dragging a
   * character moves the body, not its sprite. `deeper` (double-click) goes one level down from the
   * selection; `exact` (Alt) selects the hit itself.
   */
  resolvePick(hit: Node, mode: "click" | "deeper" | "exact" = "click"): Node {
    if (mode === "exact" || !this.session.hasScene) return hit;
    const root = this.session.sceneRoot;
    const chain: Node[] = [];
    for (let n: Node | null = hit; n && n !== root; n = n.getParent()) chain.unshift(n);
    if (!chain.length) return root;
    const sel = this.selected;
    const at = sel ? chain.indexOf(sel) : -1;
    if (at >= 0) return mode === "deeper" ? (chain[at + 1] ?? sel!) : sel!;
    // Same level as the selection (a sibling of it, or of one of its ancestors).
    const context = sel?.getParent() ?? root;
    const sibling = chain.find((n) => n.getParent() === context);
    return sibling ?? chain[0]!;
  }

  // ------------------------------------------------------------------ project files (via the bridge)

  async refreshFiles(): Promise<void> {
    if (!this.bridge.connected) return;
    try {
      this.files = await this.bridge.request<ProjectFile[]>("list_files");
      this.bump();
    } catch (e) {
      this.toast(`Couldn't list project files: ${(e as Error).message}`, "error");
    }
  }

  async save(saveAs = false): Promise<boolean> {
    const s = this.session;
    if (!s.hasScene) return false;
    let path = s.scenePath;
    if (!path || saveAs) {
      const r = await this.ask({
        title: "Save scene as",
        fields: [{ key: "path", label: "Path", value: path ?? `res://scenes/${s.sceneRoot.name}.scene.json` }],
        buttons: [
          { label: "Cancel", value: "cancel" },
          { label: "Save", value: "save", primary: true },
        ],
      });
      if (r.button !== "save") return false;
      path = r.values.path!.trim();
    }
    try {
      const msg = await this.bridge.request<string>("save_scene", { path });
      this.toast(msg);
      return true;
    } catch (e) {
      this.toast((e as Error).message, "error");
      return false;
    }
  }

  /** Asks to save unsaved changes. Returns false if the user cancelled. */
  async confirmDiscard(action: string): Promise<boolean> {
    const s = this.session;
    if (!s.hasScene || !s.isDirty) return true;
    const r = await this.ask({
      title: "Unsaved changes",
      message: `${sceneName(s.scenePath)} has unsaved changes. Save them before you ${action}?`,
      buttons: [
        { label: "Cancel", value: "cancel" },
        { label: "Don't save", value: "discard" },
        { label: "Save", value: "save", primary: true },
      ],
    });
    if (r.button === "cancel") return false;
    if (r.button === "save") return this.save();
    return true;
  }

  async openScene(path: string): Promise<void> {
    if (path === this.session.scenePath) return;
    if (!(await this.confirmDiscard("open another scene"))) return;
    try {
      await this.bridge.request("open_scene", { path, discardChanges: true });
      this.selectedId = null;
      this.frameGame();
    } catch (e) {
      this.toast((e as Error).message, "error");
    }
  }

  async newScene(): Promise<void> {
    if (!(await this.confirmDiscard("create a new scene"))) return;
    const r = await this.ask({
      title: "New scene",
      fields: [
        { key: "path", label: "Path", value: "res://scenes/NewScene.scene.json" },
        { key: "rootType", label: "Root type", value: "Node2D", options: this.session.registry.typeNames() },
      ],
      buttons: [
        { label: "Cancel", value: "cancel" },
        { label: "Create", value: "create", primary: true },
      ],
    });
    if (r.button !== "create") return;
    const path = r.values.path!.trim();
    const rootName = path.split("/").pop()!.replace(/\.scene\.json$/, "") || "Root";
    try {
      this.toast(await this.bridge.request<string>("new_scene", { path, rootType: r.values.rootType, rootName, discardChanges: true }));
      this.selectedId = null;
      this.frameGame();
    } catch (e) {
      this.toast((e as Error).message, "error");
    }
  }

  // ------------------------------------------------------------------ play

  async play(): Promise<void> {
    if (!this.session.hasScene) return;
    try {
      await this.session.play({ manual: false });
      this.notifyEdited();
    } catch (e) {
      this.toast((e as Error).message, "error");
    }
    this.bump();
  }

  stop(): void {
    if (this.session.stopGame()) this.notifyEdited();
    this.bump();
  }

  // ------------------------------------------------------------------ toasts and dialogs

  toast(text: string, level: Toast["level"] = "info"): void {
    const t = { id: ++this.toastId, text, level };
    this.toasts = [...this.toasts, t].slice(-4);
    this.bump();
    setTimeout(() => {
      this.toasts = this.toasts.filter((x) => x !== t);
      this.bump();
    }, level === "error" ? 8000 : 3500);
  }

  ask(m: Omit<Modal, "resolve">): Promise<{ button: string; values: Record<string, string> }> {
    return new Promise((resolve) => {
      this.modal = {
        ...m,
        resolve: (r) => {
          this.modal = null;
          this.bump();
          resolve(r);
        },
      };
      this.bump();
    });
  }

  logEntries(): LogEntry[] {
    return this.session.logger.getEntries(0);
  }
}

export function sceneName(path: string | null): string {
  return path ? path.split("/").pop()!.replace(/\.scene\.json$/, "") : "(unsaved scene)";
}

export function corners(b: { x: number; y: number; width: number; height: number }): [number, number][] {
  return [
    [b.x, b.y],
    [b.x + b.width, b.y],
    [b.x + b.width, b.y + b.height],
    [b.x, b.y + b.height],
  ];
}
