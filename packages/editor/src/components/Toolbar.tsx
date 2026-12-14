import { useState } from "react";
import { useApp } from "../hooks";
import { THEMES, currentTheme, setTheme, type ThemeId } from "../theme";
import { sceneName, type Tool } from "../engine";
import { Icon, LoomMark, type IconName } from "./icons";

const TOOLS: [Tool, string, string, IconName][] = [
  ["select", "Select", "Q", "select"],
  ["move", "Move", "W", "move"],
  ["rotate", "Rotate", "E", "rotate"],
  ["scale", "Scale", "R", "scale"],
];

const CONNECTION_TEXT = {
  connecting: "Connecting to the bridge…",
  connected: "Agent bridge connected: MCP edits show up live",
  reconnecting: "Bridge disconnected. Reloading when it's back…",
  superseded: "Another Loom tab took over the bridge. Reload this tab to take it back.",
  folder: "Editing a local folder in the browser (no agent bridge)",
  none: "No project open",
};

const CONNECTION_LABEL = {
  connecting: "Connecting",
  connected: "Agent live",
  reconnecting: "Reconnecting",
  superseded: "Taken over",
  folder: "Local folder",
  none: "Offline",
};

export function Toolbar() {
  const app = useApp();
  const s = app.session;
  const st = s.stack;
  const playing = s.isPlaying;
  const [theme, setThemeState] = useState(currentTheme);
  return (
    <header className="toolbar">
      <div className="tb-group brand-group">
        <LoomMark />
        <span className="brand">Loom</span>
        <span className="crumb-sep">/</span>
        <span className="project">{s.project.name}</span>
        <span className="crumb-sep">/</span>
        <span className={`scene-name${s.hasScene ? "" : " none"}`} title={s.scenePath ?? "Not saved yet"}>
          {s.hasScene ? sceneName(s.scenePath) : "No scene"}
        </span>
        {s.isDirty && s.hasScene && <span className="dirty" title="Unsaved changes" />}
      </div>
      <span className="sep" />
      <div className="tb-group">
        <IconButton icon="newFile" onClick={() => void app.newScene()} disabled={!app.canSave} title="New scene" />
        <IconButton icon="save" onClick={() => void app.save()} disabled={!s.hasScene || !app.canSave} title="Save scene (Ctrl+S)" testId="save" />
        <IconButton icon="undo" onClick={() => app.undo()} disabled={!st.canUndo()} title={`Undo ${st.undoLabel() ?? ""} (Ctrl+Z)`} testId="undo" />
        <IconButton icon="redo" onClick={() => app.redo()} disabled={!st.canRedo()} title={`Redo ${st.redoLabel() ?? ""} (Ctrl+Shift+Z)`} testId="redo" />
      </div>
      <span className="sep" />
      <div className="segmented" role="radiogroup" aria-label="Viewport tool">
        {TOOLS.map(([t, label, key, icon]) => (
          <button
            key={t}
            className={`icon-btn${app.tool === t ? " active" : ""}`}
            onClick={() => ((app.tool = t), app.bump())}
            title={`${label} (${key})`}
            aria-label={label}
            aria-pressed={app.tool === t}
            data-testid={`tool-${t}`}
          >
            <Icon name={icon} />
          </button>
        ))}
      </div>
      <div className="tb-group">
        <button
          className={`icon-btn toggle${app.snap ? " active" : ""}`}
          onClick={() => ((app.snap = !app.snap), app.bump())}
          title="Snap to the grid / 15° / 0.1 (hold Ctrl to invert)"
          aria-label="Snap"
          aria-pressed={app.snap}
          data-testid="snap"
        >
          <Icon name="magnet" />
        </button>
        <select className="compact" value={app.gridSize} onChange={(e) => ((app.gridSize = Number(e.target.value)), app.bump())} title="Grid size">
          {[4, 8, 16, 32, 64].map((g) => (
            <option key={g} value={g}>
              {g}px
            </option>
          ))}
        </select>
        <IconButton icon="frame" onClick={() => app.frameGame()} title="Frame the game viewport (Home)" />
      </div>
      <span className="grow" />
      <div className="tb-group">
        <span className={`conn-pill ${app.connection}`} title={CONNECTION_TEXT[app.connection]} data-testid="connection">
          <span className="dot" />
          {CONNECTION_LABEL[app.connection]}
        </span>
        <select
          className="compact theme-select"
          value={theme}
          onChange={(e) => {
            const id = e.target.value as ThemeId;
            setTheme(id);
            setThemeState(id);
          }}
          title="Editor theme"
          aria-label="Editor theme"
          data-testid="theme"
        >
          {THEMES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <button
          className={`icon-btn toggle${app.showShapesInGame ? " active" : ""}`}
          onClick={() => ((app.showShapesInGame = !app.showShapesInGame), app.bump())}
          title="Show collision shapes while playing"
          aria-label="Show collision shapes while playing"
          aria-pressed={app.showShapesInGame}
        >
          <Icon name="shapes" />
        </button>
        <button onClick={() => void app.exportWeb()} disabled={!app.canSave || app.exporting} title="Export the game as a static website (export/web/ in the project)" data-testid="export">
          <Icon name="export" />
          {app.exporting ? "Exporting…" : "Export"}
        </button>
      </div>
      {playing ? (
        <button className="stop" onClick={() => app.stop()} title="Stop (F8)" data-testid="stop">
          <Icon name="stop" size={14} /> Stop
        </button>
      ) : (
        <button className="play" onClick={() => void app.play()} disabled={!s.hasScene} title="Play the current scene (F5)" data-testid="play">
          <Icon name="play" size={14} /> Play
        </button>
      )}
    </header>
  );
}

function IconButton({ icon, onClick, disabled, title, testId }: { icon: IconName; onClick: () => void; disabled?: boolean; title: string; testId?: string }) {
  return (
    <button className="icon-btn" onClick={onClick} disabled={disabled} title={title} aria-label={title} data-testid={testId}>
      <Icon name={icon} />
    </button>
  );
}
