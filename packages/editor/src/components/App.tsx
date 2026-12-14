import { useEffect, useRef, useState } from "react";
import { useApp } from "../hooks";
import type { EditorApp } from "../engine";
import { FileSystem } from "./FileSystem";
import { Hierarchy } from "./Hierarchy";
import { Inspector } from "./Inspector";
import { Output } from "./Output";
import { ModalHost, Toasts } from "./Overlays";
import { Toolbar } from "./Toolbar";
import { Viewport } from "./Viewport";
import { Welcome } from "./Welcome";
import { CenterTabs, ScriptEditor } from "./ScriptEditor";
import { Icon, type IconName } from "./icons";

export function App() {
  const app = useApp();
  useShortcuts(app);
  const [sizes, setSizes] = useState({ left: 260, right: 320, bottom: 160, files: 220 });
  if (!app.project) {
    return (
      <>
        <Welcome />
        <Toasts />
      </>
    );
  }
  return (
    <div
      className="app"
      style={{ gridTemplateColumns: `${sizes.left}px 1px 1fr 1px ${sizes.right}px`, gridTemplateRows: `auto 1fr 1px ${sizes.bottom}px` }}
    >
      <Toolbar />
      <div className="col left" style={{ gridTemplateRows: `1fr 1px ${sizes.files}px` }}>
        <Panel title="Scene" icon="tree">
          <Hierarchy />
        </Panel>
        <Splitter dir="row" onDrag={(d) => setSizes((s) => ({ ...s, files: clamp(s.files - d, 80, 600) }))} />
        <Panel title="Files" icon="folder">
          <FileSystem />
        </Panel>
      </div>
      <Splitter dir="col" onDrag={(d) => setSizes((s) => ({ ...s, left: clamp(s.left + d, 160, 600) }))} />
      <div className="center">
        <CenterTabs app={app} />
        <div className="center-body">
          <div className="center-pane" style={{ display: app.activeTab === "scene" ? "block" : "none" }}>
            <Viewport />
          </div>
          {app.openScripts.map((p) => (
            <ScriptEditor key={p} path={p} active={app.activeTab === p} />
          ))}
        </div>
      </div>
      <Splitter dir="col" onDrag={(d) => setSizes((s) => ({ ...s, right: clamp(s.right - d, 220, 700) }))} />
      <div className="col right">
        <Panel title="Inspector" icon="sliders">
          <Inspector />
        </Panel>
      </div>
      <Splitter dir="row" className="bottom-split" onDrag={(d) => setSizes((s) => ({ ...s, bottom: clamp(s.bottom - d, 60, 600) }))} />
      <div className="bottom">
        <Panel title="Output" icon="terminal">
          <Output />
        </Panel>
      </div>
      <Toasts />
      <ModalHost />
    </div>
  );
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function Panel({ title, icon, children }: { title: string; icon: IconName; children: React.ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-title">
        <Icon name={icon} size={14} />
        {title}
      </div>
      {children}
    </section>
  );
}

function Splitter({ dir, onDrag, className }: { dir: "row" | "col"; onDrag: (delta: number) => void; className?: string }) {
  const last = useRef(0);
  return (
    <div
      className={`splitter ${dir} ${className ?? ""}`}
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture(e.pointerId);
        last.current = dir === "col" ? e.clientX : e.clientY;
      }}
      onPointerMove={(e) => {
        if (!(e.buttons & 1)) return;
        const p = dir === "col" ? e.clientX : e.clientY;
        onDrag(p - last.current);
        last.current = p;
      }}
    />
  );
}

/** Editor shortcuts. Ignored while typing in a field; most are ignored while the game has focus. */
function useShortcuts(app: EditorApp) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, .cm-editor") || app.modal) return;
      const s = app.session;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (e.key === "F5" && !e.shiftKey) return e.preventDefault(), void app.play();
      if (e.key === "F8" || (e.key === "F5" && e.shiftKey)) return e.preventDefault(), app.stop();
      if (mod && k === "s") return e.preventDefault(), app.activeTab === "scene" ? void app.save(e.shiftKey) : undefined;
      if (s.isPlaying && t.closest(".viewport")) return;
      if (mod && k === "z" && !e.shiftKey) return e.preventDefault(), app.undo();
      if (mod && (k === "y" || (k === "z" && e.shiftKey))) return e.preventDefault(), app.redo();
      if (mod && k === "d") return e.preventDefault(), app.duplicateSelected();
      if (mod) return;
      if (e.key === "Delete" || e.key === "Backspace") return e.preventDefault(), app.deleteSelected();
      if (e.key === "F2" && app.selected && !app.selected._instanceOwner) return e.preventDefault(), ((app.renamingId = app.selectedId), app.bump());
      if (e.key === "Escape") return app.select(null);
      if (e.key === "Home") return app.frameGame();
      if (k === "f") return app.frameSelected();
      const tool = ({ q: "select", w: "move", e: "rotate", r: "scale" } as const)[k as "q"];
      if (tool) {
        app.tool = tool;
        app.bump();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [app]);
}
