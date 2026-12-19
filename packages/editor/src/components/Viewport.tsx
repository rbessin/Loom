import { useEffect, useRef, useState } from "react";
import { Node2D, type Node } from "@loom/runtime";
import { useApp } from "../hooks";
import { Icon } from "./icons";
import { beginDrag, drawBackground, drawOverlay, endDrag, hitHandle, updateDrag, type Drag, type Handle } from "../viewport/gizmos";

const GAME_KEYS = new Set(["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

export function Viewport() {
  const app = useApp();
  const hostRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const gridRef = useRef<HTMLCanvasElement>(null);
  const framed = useRef(false);
  const state = useRef<{ drag: Drag | null; pan: { sx: number; sy: number; vx: number; vy: number } | null; hover: Node | null; handle: Handle | null; space: boolean }>({
    drag: null,
    pan: null,
    hover: null,
    handle: null,
    space: false,
  });
  const [cursor, setCursor] = useState("default");
  const s = app.session;
  const playing = s.isPlaying;

  // Mount the renderer's canvas and keep both canvases sized to the panel.
  useEffect(() => {
    const host = hostRef.current!;
    const canvas = app.renderer.canvas;
    canvas.classList.add("game-canvas");
    gridRef.current!.after(canvas);
    const ro = new ResizeObserver(() => {
      const r = host.getBoundingClientRect();
      app.viewportSize = { width: Math.max(1, Math.floor(r.width)), height: Math.max(1, Math.floor(r.height)) };
      for (const o of [overlayRef.current!, gridRef.current!]) {
        o.width = Math.round(app.viewportSize.width * app.dpr);
        o.height = Math.round(app.viewportSize.height * app.dpr);
      }
      if (!framed.current) {
        framed.current = true;
        app.frameGame();
      }
      app.bump();
    });
    ro.observe(host);
    app.onFrame = () => {
      const bg = gridRef.current?.getContext("2d");
      if (bg) drawBackground(bg, app);
      const ctx = overlayRef.current?.getContext("2d");
      if (ctx) drawOverlay(ctx, app, state.current.hover, state.current.handle);
    };
    return () => {
      ro.disconnect();
      app.onFrame = null;
    };
  }, [app]);

  // Game canvas: fill the panel while editing, letterbox at the game's aspect while playing.
  useEffect(() => {
    const c = app.renderer.canvas;
    const { width, height } = app.viewportSize;
    if (playing) {
      const d = s.project.display;
      const k = Math.min(width / d.width, height / d.height);
      Object.assign(c.style, { width: `${d.width * k}px`, height: `${d.height * k}px`, left: `${(width - d.width * k) / 2}px`, top: `${(height - d.height * k) / 2}px` });
      hostRef.current?.focus();
    } else {
      Object.assign(c.style, { width: `${width}px`, height: `${height}px`, left: "0px", top: "0px" });
    }
  });

  // Keys go to the game while it runs and the viewport has focus.
  useEffect(() => {
    const host = hostRef.current!;
    const key = (e: KeyboardEvent, pressed: boolean) => {
      if (e.code === "Space" && !s.isPlaying) state.current.space = pressed;
      const tree = s.gameTree;
      if (!tree || s.isManual || e.key === "F8" || (e.key === "F5" && e.shiftKey)) return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      e.stopPropagation();
      tree.input.pushKey(e.code, pressed, e.repeat);
    };
    const down = (e: KeyboardEvent) => key(e, true);
    const up = (e: KeyboardEvent) => key(e, false);
    const blur = () => s.gameTree?.input.releaseAll();
    host.addEventListener("keydown", down);
    host.addEventListener("keyup", up);
    host.addEventListener("blur", blur);
    return () => {
      host.removeEventListener("keydown", down);
      host.removeEventListener("keyup", up);
      host.removeEventListener("blur", blur);
    };
  }, [s]);

  // Wheel: a mouse wheel zooms; a trackpad's two-finger scroll pans; pinch or Ctrl+wheel zooms.
  // Native listener so preventDefault works (stops the page/browser from zooming).
  useEffect(() => {
    const host = hostRef.current!;
    let mode: "pan" | "zoom" | null = null;
    let modeUntil = 0;
    const onWheel = (e: WheelEvent) => {
      if (s.isPlaying || !s.hasScene) return;
      e.preventDefault();
      const r = host.getBoundingClientRect();
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
      const dx = e.deltaX * scale;
      const dy = e.deltaY * scale;
      const now = performance.now();
      if (now > modeUntil) {
        // Mouse wheels send whole "notches" (big vertical steps); trackpads send small or sideways deltas.
        const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50);
        mode = e.ctrlKey || e.metaKey || (mouseWheel && !e.shiftKey) ? "zoom" : "pan";
      }
      modeUntil = now + 150;
      if (mode === "zoom" && (e.ctrlKey || e.metaKey || !e.shiftKey)) {
        app.zoomAt(px, py, Math.exp(-dy * (e.ctrlKey || e.metaKey ? 0.01 : 0.0015)));
      } else {
        app.view.x += (e.shiftKey && dx === 0 ? dy : dx) / app.view.zoom;
        app.view.y += (e.shiftKey && dx === 0 ? 0 : dy) / app.view.zoom;
        app.bump();
      }
    };
    host.addEventListener("wheel", onWheel, { passive: false });
    return () => host.removeEventListener("wheel", onWheel);
  }, [app, s]);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = hostRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** Pointer position in the game's pixels (for mouse input while playing). */
  const gamePoint = (e: { clientX: number; clientY: number }) => {
    const r = app.renderer.canvas.getBoundingClientRect();
    const d = s.project.display;
    return { x: ((e.clientX - r.left) / r.width) * d.width, y: ((e.clientY - r.top) / r.height) * d.height };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    hostRef.current!.focus();
    if (playing) {
      const p = gamePoint(e);
      s.gameTree?.input.pushMouseButton(e.button, true, p.x, p.y);
      return;
    }
    if (!s.hasScene) return;
    const p = local(e);
    (e.target as Element).setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2 || (e.button === 0 && state.current.space)) {
      state.current.pan = { sx: p.x, sy: p.y, vx: app.view.x, vy: app.view.y };
      setCursor("grabbing");
      return;
    }
    if (e.button !== 0) return;
    const handle = hitHandle(app, app.tool, p.x, p.y);
    const sel = app.selected;
    if (handle && sel) {
      state.current.drag = beginDrag(app, sel, handle, app.tool, p.x, p.y);
      state.current.handle = handle;
      return;
    }
    const w = app.screenToWorld(p.x, p.y);
    const hits = app.pick(w.x, w.y);
    if (!hits.length) {
      app.select(null);
      return;
    }
    let target: Node;
    if (e.altKey) {
      // Alt: the exact node; Alt again on the same spot cycles through what's underneath.
      const i = sel ? hits.indexOf(sel) : -1;
      target = i >= 0 ? hits[(i + 1) % hits.length]! : hits[0]!;
    } else target = app.resolvePick(hits[0]!, "click");
    if (target !== sel) app.select(target);
    if (target instanceof Node2D && target !== s.sceneRoot && app.tool !== "rotate" && app.tool !== "scale") {
      state.current.drag = beginDrag(app, target, "free", "move", p.x, p.y);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (playing) {
      const p = gamePoint(e);
      s.gameTree?.input.pushMouseMotion(p.x, p.y);
      return;
    }
    const p = local(e);
    const st = state.current;
    if (st.pan) {
      app.view.x = st.pan.vx - (p.x - st.pan.sx) / app.view.zoom;
      app.view.y = st.pan.vy - (p.y - st.pan.sy) / app.view.zoom;
      return;
    }
    if (st.drag) {
      const moved = Math.hypot(p.x - st.drag.startScreen.x, p.y - st.drag.startScreen.y);
      if (moved < 3 && st.drag.handle === "free" && st.drag.tool === "move" && !st.handle) return;
      try {
        updateDrag(app, st.drag, p.x, p.y, app.snap !== e.ctrlKey);
      } catch (err) {
        app.toast((err as Error).message, "error");
        st.drag = null;
        endDrag(app);
      }
      return;
    }
    if (!s.hasScene) return;
    const handle = hitHandle(app, app.tool, p.x, p.y);
    st.handle = handle;
    const w = app.screenToWorld(p.x, p.y);
    const top = handle ? null : (app.pick(w.x, w.y)[0] ?? null);
    st.hover = top ? app.resolvePick(top, e.altKey ? "exact" : "click") : null;
    setCursor(state.current.space ? "grab" : handle ? (handle === "rotate" ? "alias" : "move") : st.hover ? "pointer" : "default");
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (playing) {
      const p = gamePoint(e);
      s.gameTree?.input.pushMouseButton(e.button, false, p.x, p.y);
      return;
    }
    const st = state.current;
    if (st.drag) endDrag(app);
    st.drag = null;
    st.pan = null;
    st.handle = null;
    setCursor("default");
    app.bump();
  };

  // Double-click selects one level deeper (e.g. the sprite inside a character).
  const onDoubleClick = (e: React.MouseEvent) => {
    if (playing || !s.hasScene) return;
    const p = local(e);
    const w = app.screenToWorld(p.x, p.y);
    const hit = app.pick(w.x, w.y)[0];
    if (hit) app.select(app.resolvePick(hit, "deeper"));
  };

  // Drop scenes (instance) and images (Sprite2D) from the file panel.
  const onDrop = (e: React.DragEvent) => {
    const res = e.dataTransfer.getData("application/x-loom-res");
    if (!res || playing || !s.hasScene) return;
    e.preventDefault();
    const p = local(e);
    const w = app.screenToWorld(p.x, p.y);
    const pos = [Math.round(w.x), Math.round(w.y)];
    if (res.endsWith(".scene.json")) {
      app.edit(() => {
        let n: Node;
        try {
          n = s.instanceScene(".", res, undefined, { position: pos });
        } catch {
          n = s.instanceScene(".", res);
        }
        app.select(n);
      });
    } else if (/\.(png|jpe?g|gif|webp|svg)$/i.test(res)) {
      const name = res.split("/").pop()!.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_]/g, "_") || "Sprite";
      app.edit(() => app.select(s.addNode(".", "Sprite2D", name, { texture: res, position: pos })));
    } else if (res.endsWith(".frames.json")) {
      const name = res.split("/").pop()!.replace(/\.frames\.json$/, "").replace(/[^A-Za-z0-9_]/g, "_") || "AnimatedSprite";
      const first = s.resources.getSpriteFramesOrNull(res)?.getAnimationNames()[0];
      app.edit(() => app.select(s.addNode(".", "AnimatedSprite2D", name, { spriteFrames: res, position: pos, ...(first ? { animation: first } : {}) })));
    }
  };

  return (
    <div
      className="viewport"
      ref={hostRef}
      tabIndex={0}
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => (state.current.hover = null)}
      onMouseDown={(e) => {
        // Stop Windows' middle-click autoscroll so middle-drag pans.
        if (e.button === 1) e.preventDefault();
      }}
      onDoubleClick={onDoubleClick}
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-loom-res")) e.preventDefault();
      }}
      onDrop={onDrop}
      data-testid="viewport"
    >
      <canvas ref={gridRef} className="overlay" />
      <canvas ref={overlayRef} className="overlay" />
      {!s.hasScene && (
        <div className="empty-state viewport-empty">
          <Icon name="sceneFile" size={28} />
          <div className="empty-title">No scene open</div>
          <div className="empty-text">Open one from Files, create one with New scene, or ask your agent to build one.</div>
        </div>
      )}
      {!playing && s.hasScene && (
        <div className="nav-hint" onPointerDown={(e) => e.stopPropagation()}>
          <span className="nav-help" title="Pan: two-finger scroll, middle/right-drag or Space+drag · Zoom: wheel, pinch or Ctrl+scroll · F frames the selection, Home the game">
            <Icon name="info" size={14} />
          </span>
          <button onClick={() => app.zoomAt(app.viewportSize.width / 2, app.viewportSize.height / 2, 1 / 1.25)} title="Zoom out">−</button>
          <button onClick={() => app.frameGame()} title="Fit the game view (Home)">
            {Math.round(app.view.zoom * 100)}%
          </button>
          <button onClick={() => app.zoomAt(app.viewportSize.width / 2, app.viewportSize.height / 2, 1.25)} title="Zoom in">+</button>
        </div>
      )}
      {playing && (
        <div className={`play-badge${s.isManual ? " manual" : ""}`}>
          <span className="pulse" />
          {s.isManual ? `Paused for agent stepping · frame ${s.gameTree?.physicsFrames}` : "Playing · F8 to stop"}
        </div>
      )}
    </div>
  );
}
