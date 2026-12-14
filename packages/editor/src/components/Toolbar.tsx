import { useApp } from "../hooks";
import { sceneName, type Tool } from "../engine";

const TOOLS: [Tool, string, string][] = [
  ["select", "Select", "Q"],
  ["move", "Move", "W"],
  ["rotate", "Rotate", "E"],
  ["scale", "Scale", "R"],
];

const CONNECTION_TEXT = {
  connecting: "Connecting to the bridge…",
  connected: "Agent bridge connected: MCP edits show up live",
  reconnecting: "Bridge disconnected. Reloading when it's back…",
  superseded: "Another Loom tab took over the bridge. Reload this tab to take it back.",
  folder: "Editing a local folder in the browser (no agent bridge)",
  none: "No project open",
};

export function Toolbar() {
  const app = useApp();
  const s = app.session;
  const st = s.stack;
  const playing = s.isPlaying;
  return (
    <header className="toolbar">
      <span className={`dot ${app.connection}`} title={CONNECTION_TEXT[app.connection]} data-testid="connection" />
      <span className="brand">Loom</span>
      <span className="project">{s.project.name}</span>
      <span className="sep" />
      <button onClick={() => void app.newScene()} disabled={!app.canSave} title="New scene">
        New
      </button>
      <button onClick={() => void app.save()} disabled={!s.hasScene || !app.canSave} title="Save scene (Ctrl+S)" data-testid="save">
        Save
      </button>
      <button onClick={() => void app.exportWeb()} disabled={!app.canSave || app.exporting} title="Export the game as a static website (export/web/ in the project)" data-testid="export">
        {app.exporting ? "Exporting…" : "Export"}
      </button>
      <span className="scene-name" title={s.scenePath ?? "Not saved yet"}>
        {s.hasScene ? sceneName(s.scenePath) : "No scene"}
        {s.isDirty && s.hasScene ? " •" : ""}
      </span>
      <span className="sep" />
      <button onClick={() => app.undo()} disabled={!st.canUndo()} title={`Undo ${st.undoLabel() ?? ""} (Ctrl+Z)`} data-testid="undo">
        ↶
      </button>
      <button onClick={() => app.redo()} disabled={!st.canRedo()} title={`Redo ${st.redoLabel() ?? ""} (Ctrl+Shift+Z)`} data-testid="redo">
        ↷
      </button>
      <span className="sep" />
      <div className="segmented">
        {TOOLS.map(([t, label, key]) => (
          <button key={t} className={app.tool === t ? "active" : ""} onClick={() => ((app.tool = t), app.bump())} title={`${label} (${key})`} data-testid={`tool-${t}`}>
            {label}
          </button>
        ))}
      </div>
      <label className="check" title="Snap to the grid / 15° / 0.1 (hold Ctrl to invert)">
        <input type="checkbox" checked={app.snap} onChange={(e) => ((app.snap = e.target.checked), app.bump())} /> Snap
      </label>
      <select value={app.gridSize} onChange={(e) => ((app.gridSize = Number(e.target.value)), app.bump())} title="Grid size">
        {[4, 8, 16, 32, 64].map((g) => (
          <option key={g} value={g}>
            {g}px
          </option>
        ))}
      </select>
      <button onClick={() => app.frameGame()} title="Frame the game viewport (Home)">
        Fit
      </button>
      <span className="grow" />
      <label className="check" title="Show collision shapes while playing">
        <input type="checkbox" checked={app.showShapesInGame} onChange={(e) => ((app.showShapesInGame = e.target.checked), app.bump())} /> Shapes
      </label>
      {playing ? (
        <button className="stop" onClick={() => app.stop()} title="Stop (F8)" data-testid="stop">
          ■ Stop
        </button>
      ) : (
        <button className="play" onClick={() => void app.play()} disabled={!s.hasScene} title="Play the current scene (F5)" data-testid="play">
          ▶ Play
        </button>
      )}
    </header>
  );
}
