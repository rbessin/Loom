import { encodePropValue, propValuesEqual, type Node, type PropDef } from "@loom/runtime";
import { useApp } from "../hooks";
import type { EditorApp } from "../engine";
import { NumberField, TextField, makeScrub } from "./fields";
import { Icon, TypeIcon } from "./icons";

const RESOURCE_EXT: Record<string, RegExp> = {
  Texture: /\.(png|jpe?g|gif|webp|svg)$/i,
  SpriteFrames: /\.frames\.json$/,
  Scene: /\.scene\.json$/,
  Audio: /\.(mp3|ogg|wav)$/i,
  Font: /\.(ttf|otf|woff2?)$/i,
  Any: /./,
};

export function Inspector() {
  const app = useApp();
  const s = app.session;
  const node = app.selected;
  if (!s.hasScene) return <Empty icon="sliders" title="Nothing to inspect" text="Open a scene to edit its nodes." />;
  if (!node) return <Empty icon="select" title="No node selected" text="Pick a node in the Scene tree or the viewport to edit its props." />;
  const info = s.registry.infoForNode(node);
  // Most-derived class first, like the class hierarchy reads top-down from the node's own type.
  const sections = new Map<string, PropDef[]>();
  for (const def of [...info.props].reverse()) {
    if (!sections.has(def.declaredBy)) sections.set(def.declaredBy, []);
    sections.get(def.declaredBy)!.unshift(def);
  }
  const internal = node._instanceOwner;
  const conns = s.connections.filter((c) => c.from === node.id || c.to === node.id);
  return (
    <div className="panel-body inspector" key={node.id}>
      <div className="insp-head">
        <TypeIcon type={info.nativeType} />
        <div className="insp-title">
          <div className="insp-name">{node.name}</div>
          <div className="muted small">
            {info.script ? `${info.name} (script, extends ${info.base})` : info.name}
            {node._instanceOf && node !== s.sceneRoot ? ` · instance of ${node._instanceOf}` : ""}
          </div>
        </div>
      </div>
      {s.isPlaying && <div className="note"><Icon name="info" size={14} />The game is running. Edits here change the scene, not the running game; they apply when you play again.</div>}
      {internal && <div className="note"><Icon name="instance" size={14} />Inside an instance of {internal._instanceOf}. Prop edits are saved as overrides on {internal.name}.</div>}
      <ScriptRow app={app} node={node} />
      {[...sections].map(([owner, defs]) => (
        <details key={owner} open className="section">
          <summary>{owner}</summary>
          {defs.map((def) => (
            <PropRow key={def.name} app={app} node={node} def={def} />
          ))}
        </details>
      ))}
      <details open className="section">
        <summary>Groups</summary>
        <Groups app={app} node={node} />
      </details>
      {(info.signals.length > 0 || conns.length > 0) && (
        <details className="section">
          <summary>Signals</summary>
          <div className="pad small">
            <div className="muted">Signals: {info.signals.join(", ") || "(none)"}</div>
            {conns.map((c, i) => (
              <div key={i} className="conn">
                {nameOf(app, c.from)}.{c.signal} → {nameOf(app, c.to)}.{c.method}()
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function Empty({ icon, title, text }: { icon: "sliders" | "select"; title: string; text: string }) {
  return (
    <div className="panel-body">
      <div className="empty-state">
        <Icon name={icon} size={22} />
        <div className="empty-title">{title}</div>
        <div className="empty-text">{text}</div>
      </div>
    </div>
  );
}

function nameOf(app: EditorApp, id: string): string {
  return app.nodeById(id)?.name ?? id;
}

function ScriptRow({ app, node }: { app: EditorApp; node: Node }) {
  const s = app.session;
  if (node._instanceOwner) return null;
  const scripts = app.files.map((f) => f.path).filter((p) => p.endsWith(".ts") && !p.endsWith(".d.ts") && !p.includes("/test/"));
  const current = node._scriptPath ?? "";
  return (
    <div className="prop-row">
      <label>script</label>
      <div className="prop-value">
        <select
          value={current}
          onChange={(e) => app.edit(() => s.attachScript(app.pathOf(node), e.target.value || null))}
          data-testid="script-select"
        >
          <option value="">(none)</option>
          {[...new Set([current, ...scripts])].filter(Boolean).map((p) => (
            <option key={p} value={p}>
              {p.replace("res://", "")}
              {s.scriptErrors.has(p) ? " (error)" : ""}
            </option>
          ))}
        </select>
        {current ? (
          <button className="icon-btn" onClick={() => app.openScript(current)} title="Open the script" aria-label="Open the script" data-testid="edit-script">
            <Icon name="edit" />
          </button>
        ) : (
          <button className="icon-btn" onClick={() => void app.newScriptFor(node)} title="Create a script for this node and attach it" aria-label="New script" data-testid="new-script">
            <Icon name="plus" />
          </button>
        )}
      </div>
    </div>
  );
}

function PropRow({ app, node, def }: { app: EditorApp; node: Node; def: PropDef }) {
  const s = app.session;
  const raw = (node as unknown as Record<string, unknown>)[def.name];
  const json = encodePropValue(def, raw);
  const path = app.pathOf(node);
  const set = (v: unknown) => app.edit(() => s.setProp(path, def.name, v));
  const isDefault = propValuesEqual(def, raw, def.default);
  const step = def.hints.step ?? (def.type === "int" ? 1 : def.hints.degrees ? 1 : 0.5);
  const toUi = (v: number) => (def.hints.degrees ? (v * 180) / Math.PI : v);
  const fromUi = (v: number) => (def.hints.degrees ? (v * Math.PI) / 180 : v);
  const clamp = (v: number) => Math.min(def.hints.max ?? Infinity, Math.max(def.hints.min ?? -Infinity, v));
  const scrub = makeScrub(
    () => (typeof json === "number" ? toUi(json) : 0),
    (v) => {
      try {
        s.setProp(path, def.name, clamp(fromUi(def.type === "int" ? Math.round(v) : Math.round(v * 1000) / 1000)));
      } catch {
        // Out of range while scrubbing: ignore.
      }
    },
    step,
    () => s.stack.beginMergeGroup(),
    () => s.stack.endMergeGroup(),
  );
  let editor: React.ReactNode;
  switch (def.type) {
    case "float":
    case "int":
      editor = <NumberField value={toUi(json as number)} int={def.type === "int"} onCommit={(v) => set(clamp(fromUi(v)))} testId={`prop-${def.name}`} />;
      break;
    case "bool":
      editor = <input type="checkbox" checked={json as boolean} onChange={(e) => set(e.target.checked)} data-testid={`prop-${def.name}`} />;
      break;
    case "string":
      editor = <TextField value={json as string} multiline={def.hints.multiline ?? false} onCommit={set} testId={`prop-${def.name}`} />;
      break;
    case "enum":
      editor = (
        <select value={json as string} onChange={(e) => set(e.target.value)} data-testid={`prop-${def.name}`}>
          {(def.hints.enum ?? []).map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
      break;
    case "vector2": {
      const [x, y] = json as [number, number];
      editor = (
        <div className="vec">
          <span className="axis x">x</span>
          <NumberField value={x} onCommit={(v) => set([v, y])} testId={`prop-${def.name}-x`} />
          <span className="axis y">y</span>
          <NumberField value={y} onCommit={(v) => set([x, v])} testId={`prop-${def.name}-y`} />
        </div>
      );
      break;
    }
    case "color": {
      const hex = json as string;
      const alpha = hex.length === 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1;
      editor = (
        <div className="vec">
          <input type="color" value={hex.slice(0, 7)} onChange={(e) => set(e.target.value + Math.round(alpha * 255).toString(16).padStart(2, "0"))} data-testid={`prop-${def.name}`} />
          <span className="axis">a</span>
          <NumberField value={alpha} onCommit={(v) => set(hex.slice(0, 7) + Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0"))} />
          <code className="small muted">{hex}</code>
        </div>
      );
      break;
    }
    case "resource": {
      const kind = def.hints.resource ?? "Any";
      const listId = `res-${kind}`;
      const options = app.files.map((f) => f.path).filter((p) => (RESOURCE_EXT[kind] ?? /./).test(p));
      // Frames of SpriteFrames files work as textures too ("res://x.frames.json#name").
      if (kind === "Texture") for (const sf of app.session.resources.paths()) options.push(...app.session.resources.getSpriteFrames(sf).frameNames.slice(0, 200).map((f) => `${sf}#${f}`));
      editor = (
        <div
          className="vec"
          onDragOver={(e) => e.dataTransfer.types.includes("application/x-loom-res") && e.preventDefault()}
          onDrop={(e) => {
            const res = e.dataTransfer.getData("application/x-loom-res");
            if (res) set(res);
          }}
        >
          <TextField value={(json as string | null) ?? ""} placeholder="res://… (drop a file)" list={listId} onCommit={(v) => set(v.trim() ? v.trim() : null)} testId={`prop-${def.name}`} />
          <datalist id={listId}>
            {options.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </div>
      );
      break;
    }
  }
  const numeric = def.type === "float" || def.type === "int";
  return (
    <div className="prop-row" title={def.hints.description ?? `${def.name}: ${def.type}${def.hints.degrees ? " (degrees here, radians in code)" : ""}`}>
      <label className={numeric ? "scrub" : ""} onPointerDown={numeric ? scrub : undefined}>
        {def.name}
      </label>
      <div className="prop-value">{editor}</div>
      <button className={`reset${isDefault ? " hidden" : ""}`} title={`Reset to ${JSON.stringify(encodePropValue(def, def.default))}`} onClick={() => set(encodePropValue(def, def.default))}>
        <Icon name="reset" size={12} />
      </button>
    </div>
  );
}

function Groups({ app, node }: { app: EditorApp; node: Node }) {
  const s = app.session;
  const path = app.pathOf(node);
  return (
    <div className="pad groups">
      {node.getGroups().map((g) => (
        <span key={g} className="chip">
          {g}
          <button onClick={() => app.edit(() => s.removeFromGroup(path, g))} title={`Remove from ${g}`}>
            <Icon name="close" size={10} />
          </button>
        </span>
      ))}
      <TextField
        key={node.getGroups().join()}
        value=""
        placeholder="add group…"
        onCommit={(v) => {
          if (v.trim()) app.edit(() => s.addToGroup(path, v.trim()));
        }}
        testId="add-group"
      />
    </div>
  );
}
