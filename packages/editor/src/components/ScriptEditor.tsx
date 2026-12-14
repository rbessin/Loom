import { useEffect, useRef, useState } from "react";
import { EditorView, basicSetup } from "codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, keymap, type DecorationSet } from "@codemirror/view";
import { useApp } from "../hooks";
import { Icon } from "./icons";
import type { EditorApp } from "../engine";

const setErrorLine = StateEffect.define<number | null>();
const errorLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setErrorLine)) continue;
      if (e.value === null || e.value > tr.state.doc.lines) return Decoration.none;
      return Decoration.set([Decoration.line({ class: "cm-error-line" }).range(tr.state.doc.line(e.value).from)]);
    }
    return tr.docChanged ? Decoration.none : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/**
 * A TypeScript editor for one project file. Ctrl+S saves it: with the bridge, the bridge compiles,
 * type-checks and hot-reloads it; in folder mode the browser compiles it (esbuild-wasm).
 */
export function ScriptEditor({ path, active }: { path: string; active: boolean }) {
  const app = useApp();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const saved = useRef("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("Loading…");

  useEffect(() => {
    let disposed = false;
    const save = async () => {
      const v = view.current;
      if (!v || !app.project) return;
      const text = v.state.doc.toString();
      setStatus("Saving…");
      try {
        const r = await app.project.write(path, text);
        saved.current = text;
        app.setScriptDirty(path, false);
        setError(r.compileError?.message ?? null);
        v.dispatch({ effects: setErrorLine.of(r.compileError?.line ?? null) });
        setStatus(r.message);
        if (!r.compileError) app.toast(r.message);
      } catch (e) {
        setStatus("");
        app.toast((e as Error).message, "error");
      }
    };
    void app.project!.read(path).then(
      (text) => {
        if (disposed) return;
        saved.current = text;
        view.current = new EditorView({
          parent: host.current!,
          state: EditorState.create({
            doc: text,
            extensions: [
              keymap.of([{ key: "Mod-s", preventDefault: true, run: () => (void save(), true) }]),
              basicSetup,
              javascript({ typescript: true }),
              oneDark,
              errorLine,
              EditorView.updateListener.of((u) => {
                if (u.docChanged) app.setScriptDirty(path, u.state.doc.toString() !== saved.current);
              }),
            ],
          }),
        });
        setStatus(path);
        const err = app.session.scriptErrors.get(path);
        if (err) {
          setError(err);
          const m = /:(\d+):\d+: /.exec(err);
          if (m) view.current.dispatch({ effects: setErrorLine.of(Number(m[1])) });
        }
      },
      (e: Error) => setStatus(`Couldn't open ${path}: ${e.message}`),
    );
    // Reload when the file changes outside the editor (an agent, another app), unless there are unsaved edits here.
    const reload = () => {
      const v = view.current;
      if (!v || !app.project || app.isScriptDirty(path)) return;
      void app.project.read(path).then((text) => {
        if (text === saved.current || app.isScriptDirty(path)) return;
        saved.current = text;
        v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
        app.setScriptDirty(path, false);
        setError(app.session.scriptErrors.get(path) ?? null);
        setStatus(`${path} (reloaded: it changed on disk)`);
      }, () => {});
    };
    app.fileListeners.add(reload);
    return () => {
      disposed = true;
      app.fileListeners.delete(reload);
      view.current?.destroy();
      view.current = null;
    };
  }, [app, path]);

  useEffect(() => {
    if (active) view.current?.focus();
  }, [active]);

  return (
    <div className="script-editor" style={{ display: active ? "flex" : "none" }} data-testid={`script-editor-${path}`}>
      <div className="script-bar">
        <span className="muted small">{status}</span>
        <span className="grow" />
        <span className="muted small">Ctrl+S saves and hot-reloads</span>
      </div>
      <div className="cm-host" ref={host} />
      {error && (
        <pre className="script-error" data-testid="script-error">
          {error}
        </pre>
      )}
    </div>
  );
}

/** Tabs above the center area: the scene viewport plus open scripts. */
export function CenterTabs({ app }: { app: EditorApp }) {
  return (
    <div className="center-tabs">
      <div className={`tab${app.activeTab === "scene" ? " active" : ""}`} onClick={() => app.showTab("scene")} data-testid="tab-scene">
        <Icon name="sceneFile" size={14} />
        Scene
      </div>
      {app.openScripts.map((p) => (
        <div key={p} className={`tab${app.activeTab === p ? " active" : ""}`} onClick={() => app.showTab(p)} title={p} data-testid={`tab-${p}`}>
          <Icon name="scriptFile" size={14} />
          {p.split("/").pop()}
          {app.isScriptDirty(p) && <span className="dirty" title="Unsaved changes" />}
          <button
            className="tab-close"
            title="Close"
            aria-label="Close"
            onClick={(e) => {
              e.stopPropagation();
              void app.closeScript(p);
            }}
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
