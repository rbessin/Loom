import { Camera2D, Node2D, walk, Vector2, type Node } from "@loom/runtime";
import { corners, type EditorApp, type Tool } from "../engine";

export type Handle = "x" | "y" | "free" | "rotate";

const AXIS_LEN = 64;
const HANDLE_R = 7;
const ROTATE_R = 56;
const COLORS = { x: "#ff5d5d", y: "#6be37d", free: "#ffd84a", sel: "#ffa940", frame: "#a37cff", camera: "#6ec7ff", grid: "rgba(255,255,255,0.05)", gridMajor: "rgba(255,255,255,0.1)" };

/** Screen-space info about the selected node's gizmo. */
interface GizmoFrame {
  origin: { x: number; y: number };
  /** Unit vectors of the node's x and y axes on screen. */
  ax: { x: number; y: number };
  ay: { x: number; y: number };
}

function gizmoFrame(app: EditorApp, node: Node): GizmoFrame | null {
  const t = app.canvasTransform(node);
  if (!t) return null;
  const origin = app.worldToScreen(t.tx, t.ty);
  const norm = (x: number, y: number) => {
    const l = Math.hypot(x, y) || 1;
    return { x: x / l, y: y / l };
  };
  // Move uses world axes; scale uses the node's own axes.
  return { origin, ax: norm(t.a, t.b), ay: norm(t.c, t.d) };
}

/** Which gizmo handle (if any) is under a screen point. */
export function hitHandle(app: EditorApp, tool: Tool, sx: number, sy: number): Handle | null {
  const n = app.selected;
  if (!n || tool === "select") return null;
  const f = gizmoFrame(app, n);
  if (!f) return null;
  const { origin: o } = f;
  const d = (x: number, y: number) => Math.hypot(sx - x, sy - y);
  if (tool === "rotate") {
    const r = d(o.x, o.y);
    return Math.abs(r - ROTATE_R) < 8 ? "rotate" : null;
  }
  if (d(o.x, o.y) < 10) return "free";
  const ax = tool === "scale" ? f.ax : { x: 1, y: 0 };
  const ay = tool === "scale" ? f.ay : { x: 0, y: 1 };
  if (d(o.x + ax.x * AXIS_LEN, o.y + ax.y * AXIS_LEN) < HANDLE_R + 4 || distToSegment(sx, sy, o, ax) < 5) return "x";
  if (d(o.x + ay.x * AXIS_LEN, o.y + ay.y * AXIS_LEN) < HANDLE_R + 4 || distToSegment(sx, sy, o, ay) < 5) return "y";
  return null;
}

function distToSegment(px: number, py: number, o: { x: number; y: number }, dir: { x: number; y: number }): number {
  const t = Math.max(12, Math.min(AXIS_LEN, (px - o.x) * dir.x + (py - o.y) * dir.y));
  return Math.hypot(px - (o.x + dir.x * t), py - (o.y + dir.y * t));
}

/** Draws grid, game frame, cameras, selection and the active tool's gizmo. */
export function drawOverlay(ctx: CanvasRenderingContext2D, app: EditorApp, hover: Node | null, activeHandle: Handle | null): void {
  const { width, height } = app.viewportSize;
  ctx.setTransform(app.dpr, 0, 0, app.dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const s = app.session;
  if (s.isPlaying || !s.hasScene) return;
  const d = s.project.display;
  // The game's viewport (what a camera-less game shows; CanvasLayer HUDs are laid out here).
  const tl = app.worldToScreen(0, 0);
  ctx.strokeStyle = COLORS.frame;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.strokeRect(Math.round(tl.x) + 0.5, Math.round(tl.y) + 0.5, d.width * app.view.zoom, d.height * app.view.zoom);
  // Cameras: what each one would show.
  walk(s.sceneRoot, (n) => {
    if (!(n instanceof Camera2D)) return;
    const c = n.getScreenCenterPosition();
    const w = d.width / n.zoom.x;
    const h = d.height / n.zoom.y;
    const p = app.worldToScreen(c.x - w / 2, c.y - h / 2);
    ctx.strokeStyle = COLORS.camera;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(p.x, p.y, w * app.view.zoom, h * app.view.zoom);
    ctx.setLineDash([]);
  });
  if (hover && hover !== app.selected) outline(ctx, app, hover, "rgba(255,255,255,0.35)");
  const sel = app.selected;
  if (!sel) return;
  outline(ctx, app, sel, COLORS.sel);
  const f = gizmoFrame(app, sel);
  if (!f) return;
  drawGizmo(ctx, app.tool, f, activeHandle);
}

/** Drawn under the scene: the clear color and the grid. */
export function drawBackground(ctx: CanvasRenderingContext2D, app: EditorApp): void {
  const { width, height } = app.viewportSize;
  ctx.setTransform(app.dpr, 0, 0, app.dpr, 0, 0);
  ctx.fillStyle = app.session.isPlaying ? "#0c0d11" : app.session.project.display.clearColor;
  ctx.fillRect(0, 0, width, height);
  if (!app.session.isPlaying && app.session.hasScene) drawGrid(ctx, app);
}

function drawGrid(ctx: CanvasRenderingContext2D, app: EditorApp): void {
  const { width, height } = app.viewportSize;
  let step = app.gridSize;
  while (step * app.view.zoom < 12) step *= 2;
  while (step * app.view.zoom > 96) step /= 2;
  const major = step * 8;
  const a = app.screenToWorld(0, 0);
  const b = app.screenToWorld(width, height);
  ctx.lineWidth = 1;
  for (let x = Math.floor(a.x / step) * step; x <= b.x; x += step) {
    const sx = Math.round(app.worldToScreen(x, 0).x) + 0.5;
    ctx.strokeStyle = x === 0 ? "rgba(255,93,93,0.5)" : Math.abs(x % major) < 1e-6 ? COLORS.gridMajor : COLORS.grid;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, height);
    ctx.stroke();
  }
  for (let y = Math.floor(a.y / step) * step; y <= b.y; y += step) {
    const sy = Math.round(app.worldToScreen(0, y).y) + 0.5;
    ctx.strokeStyle = y === 0 ? "rgba(107,227,125,0.5)" : Math.abs(y % major) < 1e-6 ? COLORS.gridMajor : COLORS.grid;
    ctx.beginPath();
    ctx.moveTo(0, sy);
    ctx.lineTo(width, sy);
    ctx.stroke();
  }
}

/** Outlines what a node draws (an oriented box), or marks its origin if it draws nothing. */
function outline(ctx: CanvasRenderingContext2D, app: EditorApp, node: Node, color: string): void {
  const t = app.canvasTransform(node);
  if (!t) return;
  const b = app.boundsOf(node);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  if (b) {
    const pts = corners(b).map(([x, y]) => {
      const p = t.xform(new Vector2(x, y));
      return app.worldToScreen(p.x, p.y);
    });
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
  }
  const o = app.worldToScreen(t.tx, t.ty);
  ctx.beginPath();
  ctx.moveTo(o.x - 5, o.y);
  ctx.lineTo(o.x + 5, o.y);
  ctx.moveTo(o.x, o.y - 5);
  ctx.lineTo(o.x, o.y + 5);
  ctx.stroke();
}

function drawGizmo(ctx: CanvasRenderingContext2D, tool: Tool, f: GizmoFrame, active: Handle | null): void {
  const o = f.origin;
  if (tool === "select") return;
  if (tool === "rotate") {
    ctx.strokeStyle = active === "rotate" ? "#fff" : COLORS.free;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(o.x, o.y, ROTATE_R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(o.x, o.y);
    ctx.lineTo(o.x + f.ax.x * ROTATE_R, o.y + f.ax.y * ROTATE_R);
    ctx.stroke();
    return;
  }
  const axes: [Handle, { x: number; y: number }, string][] =
    tool === "scale"
      ? [
          ["x", f.ax, COLORS.x],
          ["y", f.ay, COLORS.y],
        ]
      : [
          ["x", { x: 1, y: 0 }, COLORS.x],
          ["y", { x: 0, y: 1 }, COLORS.y],
        ];
  for (const [h, dir, color] of axes) {
    const ex = o.x + dir.x * AXIS_LEN;
    const ey = o.y + dir.y * AXIS_LEN;
    ctx.strokeStyle = ctx.fillStyle = active === h ? "#fff" : color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(o.x, o.y);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    if (tool === "scale") ctx.fillRect(ex - 5, ey - 5, 10, 10);
    else {
      const nx = -dir.y;
      const ny = dir.x;
      ctx.beginPath();
      ctx.moveTo(ex + dir.x * 12, ey + dir.y * 12);
      ctx.lineTo(ex + nx * 6, ey + ny * 6);
      ctx.lineTo(ex - nx * 6, ey - ny * 6);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.fillStyle = active === "free" ? "#fff" : COLORS.free;
  ctx.fillRect(o.x - 5, o.y - 5, 10, 10);
}

// ---------------------------------------------------------------------- drags

export interface Drag {
  handle: Handle;
  tool: Tool;
  node: Node;
  path: string;
  startWorld: { x: number; y: number };
  startGlobal: { x: number; y: number };
  startRotation: number;
  startScale: { x: number; y: number };
  /** Screen-space gizmo frame at drag start. */
  frame: GizmoFrame;
  startScreen: { x: number; y: number };
}

export function beginDrag(app: EditorApp, node: Node, handle: Handle, tool: Tool, sx: number, sy: number): Drag | null {
  if (!(node instanceof Node2D)) return null;
  const t = app.canvasTransform(node)!;
  const f = gizmoFrame(app, node)!;
  app.session.stack.beginMergeGroup();
  return {
    handle,
    tool,
    node,
    path: app.pathOf(node),
    startWorld: app.screenToWorld(sx, sy),
    startGlobal: { x: t.tx, y: t.ty },
    startRotation: node.rotation,
    startScale: { x: node.scale.x, y: node.scale.y },
    frame: f,
    startScreen: { x: sx, y: sy },
  };
}

export function updateDrag(app: EditorApp, drag: Drag, sx: number, sy: number, snap: boolean): void {
  const s = app.session;
  const w = app.screenToWorld(sx, sy);
  if (drag.tool === "rotate" || drag.handle === "rotate") {
    const o = drag.frame.origin;
    const a0 = Math.atan2(drag.startScreen.y - o.y, drag.startScreen.x - o.x);
    const a1 = Math.atan2(sy - o.y, sx - o.x);
    let r = drag.startRotation + (a1 - a0);
    if (snap) r = Math.round(r / (Math.PI / 12)) * (Math.PI / 12);
    s.setProp(drag.path, "rotation", round(r, 1e5));
    return;
  }
  if (drag.tool === "scale") {
    const o = drag.frame.origin;
    const along = (dir: { x: number; y: number }, p: { x: number; y: number }) => (p.x - o.x) * dir.x + (p.y - o.y) * dir.y;
    let fx = 1;
    let fy = 1;
    if (drag.handle === "free") {
      // The centre square scales uniformly with horizontal movement.
      fx = fy = Math.max(0.01, 1 + (sx - drag.startScreen.x) / 100);
    } else {
      const dir = drag.handle === "x" ? drag.frame.ax : drag.frame.ay;
      const d0 = along(dir, drag.startScreen) || 1;
      const f = along(dir, { x: sx, y: sy }) / d0;
      if (drag.handle === "x") fx = f;
      else fy = f;
    }
    let nx = drag.startScale.x * fx;
    let ny = drag.startScale.y * fy;
    if (snap) {
      nx = Math.round(nx * 10) / 10;
      ny = Math.round(ny * 10) / 10;
    }
    s.setProp(drag.path, "scale", [round(nx, 1e4), round(ny, 1e4)]);
    return;
  }
  // Move: in canvas space, constrained to an axis if a handle was grabbed.
  let gx = drag.startGlobal.x + (w.x - drag.startWorld.x);
  let gy = drag.startGlobal.y + (w.y - drag.startWorld.y);
  if (drag.handle === "x") gy = drag.startGlobal.y;
  if (drag.handle === "y") gx = drag.startGlobal.x;
  if (snap) {
    const g = app.gridSize;
    if (drag.handle !== "y") gx = Math.round(gx / g) * g;
    if (drag.handle !== "x") gy = Math.round(gy / g) * g;
  }
  const local = app.parentCanvasInverse(drag.node).xform(new Vector2(gx, gy));
  s.setProp(drag.path, "position", [round(local.x, 1e3), round(local.y, 1e3)]);
}

export function endDrag(app: EditorApp): void {
  app.session.stack.endMergeGroup();
}

function round(v: number, f: number): number {
  return Math.round(v * f) / f;
}
