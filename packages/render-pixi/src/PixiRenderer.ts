import {
  Application,
  Assets,
  Container,
  Graphics,
  Matrix,
  Rectangle,
  Sprite,
  Text,
  Texture,
  type TextureSource,
} from "pixi.js";
import {
  AnimatedSprite2D,
  Camera2D,
  CanvasItem,
  CanvasLayer,
  CollisionShape2D,
  Button,
  ColorRect,
  Label,
  Node2D,
  Sprite2D,
  isSpriteFramesPath,
  splitFrameRef,
  walk,
  type FrameRect,
  type Node,
  type Renderer,
  type SceneTree,
} from "@loom/runtime";

export interface PixiRendererOptions {
  canvas?: HTMLCanvasElement;
  width: number;
  height: number;
  background: string;
  /** Maps res:// paths to URLs the browser can fetch; null means "not available yet, ask again later". */
  resolveUrl: (resPath: string) => string | null;
  pixelArt?: boolean;
  /** Called when a texture fails to load (so it can be logged). */
  onError?: (message: string) => void;
  /** Start with a transparent background (see setBackgroundAlpha). */
  transparent?: boolean;
}

/** An editor camera: world point (x, y) appears at the top-left of the canvas, scaled by zoom. */
export interface EditorView {
  x: number;
  y: number;
  zoom: number;
}

/** A node's drawn content in its own local space (before its global transform). */
export interface LocalBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Entry {
  root: Container;
  kind: string;
  child: Container | null;
  key: string;
  seen: number;
}

/**
 * Renderer backed by PixiJS v8. Keeps one Pixi display object per visible CanvasItem, synced
 * from the node's global transform each frame. Pixi types never leak into the node API.
 */
export class PixiRenderer implements Renderer {
  readonly name = "pixi";
  readonly app: Application;
  private world = new Container();
  /** One screen-space container per CanvasLayer `layer` value. */
  private layers = new Map<number, Container>();
  private entries = new Map<Node, Entry>();
  private frame = 0;
  private textures = new Map<string, Texture>();
  private loading = new Set<string>();
  /** Broken texture references already reported (so the log isn't flooded every frame). */
  private reported = new Set<string>();
  private lastTree: SceneTree | null = null;
  /**
   * When set, the world is drawn through this editor camera instead of the scene's Camera2D, and
   * CanvasLayers are drawn at the game viewport's place in the world (so HUDs can be edited).
   * Only applies to trees for which `useEditorView(tree)` returns true.
   */
  editorView: EditorView | null = null;
  useEditorView: (tree: SceneTree) => boolean = () => true;
  /** Fill opacity of debug collision shapes (the editor uses a fainter fill so the art shows through). */
  shapeFillAlpha = 0.25;

  private constructor(
    app: Application,
    private readonly options: PixiRendererOptions,
  ) {
    this.app = app;
    this.world.sortableChildren = true;
    this.world.zIndex = 0;
    app.stage.sortableChildren = true;
    app.stage.addChild(this.world);
  }

  static async create(options: PixiRendererOptions): Promise<PixiRenderer> {
    const app = new Application();
    await app.init({
      ...(options.canvas ? { canvas: options.canvas } : {}),
      width: options.width,
      height: options.height,
      background: options.background,
      backgroundAlpha: options.transparent ? 0 : 1,
      antialias: !options.pixelArt,
      autoStart: false,
      preference: "webgl",
      preserveDrawingBuffer: true,
    });
    return new PixiRenderer(app, options);
  }

  /** URL of a res:// file for this host (null when it isn't available yet). Sound backends share it. */
  resolveUrl(resPath: string): string | null {
    return this.options.resolveUrl(resPath);
  }

  get canvas(): HTMLCanvasElement {
    return this.app.canvas as HTMLCanvasElement;
  }

  setBackground(color: string): void {
    this.app.renderer.background.color = color;
  }

  /** 0 makes the canvas transparent where nothing is drawn (the editor draws its grid underneath). */
  setBackgroundAlpha(alpha: number): void {
    this.app.renderer.background.alpha = alpha;
  }

  resize(width: number, height: number): void {
    this.app.renderer.resize(width, height);
  }

  render(tree: SceneTree): void {
    if (this.lastTree && this.lastTree !== tree) this.clear();
    this.lastTree = tree;
    this.frame++;
    this.applyCamera(tree);
    let order = 0;
    walk(tree.root, (n) => {
      order++;
      if (!(n instanceof CanvasItem)) return;
      if (!n.isVisibleInTree()) return;
      const kind = kindOf(n, tree.debugCollisions);
      if (!kind) return;
      let e = this.entries.get(n);
      const layer = CanvasLayer.of(n);
      const parent = layer ? this.layerContainer(layer.layer) : this.world;
      if (!e || e.kind !== kind) {
        if (e) e.root.destroy({ children: true });
        e = { root: new Container(), kind, child: null, key: "", seen: 0 };
        this.entries.set(n, e);
      }
      if (e.root.parent !== parent) parent.addChild(e.root);
      e.seen = this.frame;
      const g = (n as Node2D).getGlobalTransform();
      const ox = layer ? layer.offset.x : 0;
      const oy = layer ? layer.offset.y : 0;
      e.root.setFromMatrix(new Matrix(g.a, g.b, g.c, g.d, g.tx + ox, g.ty + oy));
      e.root.zIndex = n.getEffectiveZIndex() * 1_000_000 + order;
      e.root.visible = true;
      this.updateContent(n, e);
    });
    for (const [n, e] of this.entries) {
      if (e.seen !== this.frame) {
        e.root.destroy({ children: true });
        this.entries.delete(n);
      }
    }
    this.app.render();
  }

  private layerContainer(layer: number): Container {
    let c = this.layers.get(layer);
    if (!c) {
      c = new Container();
      c.sortableChildren = true;
      c.zIndex = layer;
      this.layers.set(layer, c);
      this.app.stage.addChild(c);
    }
    return c;
  }

  private applyCamera(tree: SceneTree): void {
    const view = this.editorView && this.useEditorView(tree) ? this.editorView : null;
    for (const c of this.layers.values()) {
      if (view) {
        c.scale.set(view.zoom, view.zoom);
        c.position.set(-view.x * view.zoom, -view.y * view.zoom);
      } else {
        c.scale.set(1, 1);
        c.position.set(0, 0);
      }
    }
    if (view) {
      this.world.scale.set(view.zoom, view.zoom);
      this.world.position.set(-view.x * view.zoom, -view.y * view.zoom);
      return;
    }
    const cam = Camera2D.getCurrent(tree);
    const w = this.app.renderer.width;
    const h = this.app.renderer.height;
    if (!cam) {
      this.world.position.set(0, 0);
      this.world.scale.set(1, 1);
      return;
    }
    const c = cam.getScreenCenterPosition();
    this.world.scale.set(cam.zoom.x, cam.zoom.y);
    this.world.position.set(w / 2 - c.x * cam.zoom.x, h / 2 - c.y * cam.zoom.y);
  }

  /** Bounds of what was last drawn for `node`, in the node's local space; null if nothing is drawn. */
  localBoundsOf(node: Node): LocalBounds | null {
    const e = this.entries.get(node);
    if (!e?.child || !e.child.visible) return null;
    const b = e.child.getLocalBounds();
    const m = e.child.localTransform;
    // The child may be offset/flipped inside the entry root (sprites); map its corners.
    const xs = [b.minX, b.maxX].flatMap((x) => [b.minY, b.maxY].map((y) => m.a * x + m.c * y + m.tx));
    const ys = [b.minX, b.maxX].flatMap((x) => [b.minY, b.maxY].map((y) => m.b * x + m.d * y + m.ty));
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    const width = Math.max(...xs) - x;
    const height = Math.max(...ys) - y;
    if (!Number.isFinite(width) || width <= 0 || height <= 0) return null;
    return { x, y, width, height };
  }

  private updateContent(n: CanvasItem, e: Entry): void {
    const mod = n.getEffectiveModulate();
    if (n instanceof ColorRect) {
      const key = `${n.size.x},${n.size.y},${n.centered},${n.cornerRadius},${n.color.toHex()},${mod.toHex()}`;
      if (key !== e.key) {
        e.child?.destroy();
        const g = new Graphics();
        const x = n.centered ? -n.size.x / 2 : 0;
        const y = n.centered ? -n.size.y / 2 : 0;
        const c = n.color;
        const radius = Math.min(n.cornerRadius, Math.abs(n.size.x) / 2, Math.abs(n.size.y) / 2);
        (radius > 0 ? g.roundRect(x, y, n.size.x, n.size.y, radius) : g.rect(x, y, n.size.x, n.size.y)).fill({ color: rgb(c.r * mod.r, c.g * mod.g, c.b * mod.b), alpha: c.a * mod.a });
        e.root.addChild(g);
        e.child = g;
        e.key = key;
      }
      return;
    }
    if (n instanceof Button) {
      const c = n.getDrawColor();
      const key = `${n.size.x},${n.size.y},${n.centered},${n.cornerRadius},${c.toHex()},${n.text}|${n.fontSize}|${n.textColor.toHex()},${mod.toHex()}`;
      if (key !== e.key) {
        e.child?.destroy({ children: true });
        const box = new Container();
        const g = new Graphics();
        const x = n.centered ? -n.size.x / 2 : 0;
        const y = n.centered ? -n.size.y / 2 : 0;
        const radius = Math.min(n.cornerRadius, Math.abs(n.size.x) / 2, Math.abs(n.size.y) / 2);
        (radius > 0 ? g.roundRect(x, y, n.size.x, n.size.y, radius) : g.rect(x, y, n.size.x, n.size.y)).fill({ color: rgb(c.r * mod.r, c.g * mod.g, c.b * mod.b), alpha: c.a * mod.a });
        const t = n.textColor;
        const text = new Text({ text: n.text, style: { fontSize: n.fontSize, fill: rgb(t.r * mod.r, t.g * mod.g, t.b * mod.b), fontFamily: "system-ui, sans-serif", align: "center" } });
        text.anchor.set(0.5, 0.5);
        text.position.set(x + n.size.x / 2, y + n.size.y / 2);
        text.alpha = t.a * mod.a * (n.disabled ? 0.5 : 1);
        box.addChild(g, text);
        e.root.addChild(box);
        e.child = box;
        e.key = key;
      }
      return;
    }
    if (n instanceof Sprite2D || n instanceof AnimatedSprite2D) {
      let sprite = e.child as Sprite | null;
      if (!sprite) {
        sprite = new Sprite(Texture.EMPTY);
        e.root.addChild(sprite);
        e.child = sprite;
      }
      const ref = n instanceof Sprite2D ? n.texture : n.getFrameTexture();
      const region = ref ? this.region(ref, n) : null;
      if (region) {
        const hf = n instanceof Sprite2D ? Math.max(1, n.hframes) : 1;
        const vf = n instanceof Sprite2D ? Math.max(1, n.vframes) : 1;
        const frame = n instanceof Sprite2D ? Math.min(n.frame, hf * vf - 1) : 0;
        const key = `${ref}|${region.rect?.join(",") ?? ""}|${hf}|${vf}|${frame}`;
        if (key !== e.key) {
          const [rx, ry, rw, rh] = region.rect ?? [0, 0, region.texture.source.width, region.texture.source.height];
          const fw = rw / hf;
          const fh = rh / vf;
          sprite.texture =
            !region.rect && hf === 1 && vf === 1
              ? region.texture
              : new Texture({ source: region.texture.source as TextureSource, frame: new Rectangle(rx + (frame % hf) * fw, ry + Math.floor(frame / hf) * fh, fw, fh) });
          e.key = key;
        }
        sprite.anchor.set(n.centered ? 0.5 : 0, n.centered ? 0.5 : 0);
        sprite.position.set(n.offset.x, n.offset.y);
        sprite.scale.set(n.flipH ? -1 : 1, n.flipV ? -1 : 1);
        sprite.visible = true;
      } else {
        sprite.visible = false;
      }
      sprite.tint = rgb(mod.r, mod.g, mod.b);
      sprite.alpha = mod.a;
      return;
    }
    if (n instanceof Label) {
      let text = e.child as Text | null;
      if (!text) {
        text = new Text({ text: "" });
        e.root.addChild(text);
        e.child = text;
      }
      const key = `${n.text}|${n.fontSize}|${n.color.toHex()}|${n.horizontalAlignment}|${n.outlineSize}|${n.outlineColor.toHex()}`;
      if (key !== e.key) {
        text.text = n.text;
        const c = n.color;
        const o = n.outlineColor;
        text.style = {
          fontSize: n.fontSize,
          fill: { color: rgb(c.r, c.g, c.b), alpha: c.a },
          fontFamily: "system-ui, sans-serif",
          align: n.horizontalAlignment,
          ...(n.outlineSize > 0 ? { stroke: { color: rgb(o.r, o.g, o.b), alpha: o.a, width: n.outlineSize, join: "round" as const } } : {}),
        };
        text.anchor.set(n.horizontalAlignment === "left" ? 0 : n.horizontalAlignment === "center" ? 0.5 : 1, 0);
        e.key = key;
      }
      text.alpha = mod.a;
      return;
    }
    if (n instanceof CollisionShape2D) {
      const key = `${n.shape}|${n.size.x}|${n.size.y}|${n.radius}|${n.height}|${n.disabled}|${this.shapeFillAlpha}`;
      if (key !== e.key) {
        e.child?.destroy();
        const g = new Graphics();
        const color = n.disabled ? 0x888888 : 0x3fa9f5;
        if (n.shape === "rectangle") g.rect(-n.size.x / 2, -n.size.y / 2, n.size.x, n.size.y);
        else if (n.shape === "circle") g.circle(0, 0, n.radius);
        else g.roundRect(-n.radius, -n.height / 2, n.radius * 2, n.height, n.radius);
        g.fill({ color, alpha: this.shapeFillAlpha }).stroke({ color, width: 1, alpha: 0.9 });
        e.root.addChild(g);
        e.child = g;
        e.key = key;
      }
      e.root.zIndex += 4096 * 1_000_000;
    }
  }

  /**
   * The image and pixel rectangle a texture reference points at: a plain image path, or a frame of
   * a SpriteFrames file ("res://x.frames.json#name", read from the tree's resources). Null while
   * the image loads, or when the reference is broken (reported once through onError).
   */
  private region(ref: string, n: Node): { texture: Texture; rect: FrameRect | null } | null {
    const { path, frame } = splitFrameRef(ref);
    if (frame === null && !isSpriteFramesPath(path)) {
      const t = this.texture(path, n);
      return t ? { texture: t, rect: null } : null;
    }
    try {
      const sf = n.getTree().resources.getSpriteFrames(path);
      const rect = frame === null ? null : sf.getFrameRect(frame);
      const t = this.texture(sf.image, n);
      return t ? { texture: t, rect } : null;
    } catch (err) {
      if (!this.reported.has(ref)) {
        this.reported.add(ref);
        this.options.onError?.(`Can't draw ${n.getPath()}: ${(err as Error).message}`);
      }
      return null;
    }
  }

  private texture(resPath: string, n: Node): Texture | null {
    const t = this.textures.get(resPath);
    if (t) return t;
    if (!this.loading.has(resPath)) {
      const url = this.options.resolveUrl(resPath);
      if (url === null) return null;
      this.loading.add(resPath);
      Assets.load<Texture>({ src: url, ...(this.options.pixelArt ? { data: { scaleMode: "nearest" } } : {}) })
        .then((tex) => {
          if (this.options.pixelArt) tex.source.scaleMode = "nearest";
          this.textures.set(resPath, tex);
        })
        .catch((err: unknown) => {
          this.options.onError?.(`Couldn't load texture ${resPath} for ${n.getPath()}: ${(err as Error)?.message ?? err}`);
        });
    }
    return null;
  }

  /** True when every requested texture has loaded (or failed). */
  get texturesSettled(): boolean {
    return [...this.loading].every((p) => this.textures.has(p)) || this.loading.size === 0;
  }

  /** Forget cached textures (e.g. after an asset changes on disk). */
  invalidateTexture(resPath: string): void {
    this.textures.delete(resPath);
    this.loading.delete(resPath);
    this.reported.clear();
  }

  /**
   * PNG of the scene as the game camera sees it. With `size`, renders at that size (the editor's
   * canvas may be sized to its panel) without the editor camera, then restores the canvas.
   */
  async screenshot(size?: { width: number; height: number }): Promise<string> {
    const prevView = this.editorView;
    const prevW = this.app.renderer.width;
    const prevH = this.app.renderer.height;
    const resize = size && (size.width !== prevW || size.height !== prevH);
    this.editorView = null;
    if (resize) this.app.renderer.resize(size.width, size.height);
    try {
      if (this.lastTree) this.render(this.lastTree);
      const dataUrl = await this.app.renderer.extract.base64({
        target: this.app.stage,
        frame: new Rectangle(0, 0, this.app.renderer.width, this.app.renderer.height),
        clearColor: this.app.renderer.background.color.toHex(),
      });
      return dataUrl.replace(/^data:image\/png;base64,/, "");
    } finally {
      this.editorView = prevView;
      if (resize) this.app.renderer.resize(prevW, prevH);
      if (this.lastTree) this.render(this.lastTree);
    }
  }

  private clear(): void {
    for (const e of this.entries.values()) e.root.destroy({ children: true });
    this.entries.clear();
  }

  detach(): void {
    this.clear();
  }
}

function kindOf(n: CanvasItem, debugCollisions: boolean): string | null {
  if (n instanceof ColorRect) return "rect";
  if (n instanceof Button) return "button";
  if (n instanceof Sprite2D || n instanceof AnimatedSprite2D) return "sprite";
  if (n instanceof Label) return "label";
  if (n instanceof CollisionShape2D) return debugCollisions ? "shape" : null;
  return null;
}

function rgb(r: number, g: number, b: number): number {
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return (c(r) << 16) | (c(g) << 8) | c(b);
}
