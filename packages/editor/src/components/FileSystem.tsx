import { useState } from "react";
import { useApp } from "../hooks";

interface Dir {
  name: string;
  path: string;
  dirs: Map<string, Dir>;
  files: { name: string; path: string }[];
}

function buildTree(paths: string[]): Dir {
  const root: Dir = { name: "res://", path: "res://", dirs: new Map(), files: [] };
  for (const p of paths) {
    const parts = p.slice("res://".length).split("/");
    let d = root;
    for (const part of parts.slice(0, -1)) {
      if (!d.dirs.has(part)) d.dirs.set(part, { name: part, path: `${d.path}${part}/`, dirs: new Map(), files: [] });
      d = d.dirs.get(part)!;
    }
    d.files.push({ name: parts[parts.length - 1]!, path: p });
  }
  return root;
}

function fileIcon(name: string): string {
  if (name.endsWith(".scene.json")) return "🎬";
  if (name.endsWith(".ts")) return "📜";
  if (/\.(png|jpe?g|gif|webp|svg)$/i.test(name)) return "🖼";
  if (/\.(mp3|ogg|wav)$/i.test(name)) return "🔊";
  return "📄";
}

/** Project files from the bridge. Double-click a scene to open it; drag scenes/images into the scene. */
export function FileSystem() {
  const app = useApp();
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  if (!app.bridge.connected && !app.files.length) return <div className="panel-body muted pad">Connect to the bridge to browse project files.</div>;
  const tree = buildTree(app.files.map((f) => f.path));
  const scenePath = app.session.scenePath;
  const render = (d: Dir, depth: number): React.ReactNode => (
    <div key={d.path}>
      {depth > 0 && (
        <div
          className="tree-row"
          style={{ paddingLeft: 6 + (depth - 1) * 14 }}
          onClick={() => {
            const next = new Set(closed);
            if (next.has(d.path)) next.delete(d.path);
            else next.add(d.path);
            setClosed(next);
          }}
        >
          <span className="twisty">{closed.has(d.path) ? "▸" : "▾"}</span>📁 {d.name}
        </div>
      )}
      {!closed.has(d.path) && (
        <>
          {[...d.dirs.values()].sort((a, b) => a.name.localeCompare(b.name)).map((c) => render(c, depth + 1))}
          {d.files.map((f) => (
            <div
              key={f.path}
              className={`tree-row file${f.path === scenePath ? " selected" : ""}`}
              style={{ paddingLeft: 20 + Math.max(0, depth - 1) * 14 + (depth > 0 ? 14 : 0) }}
              draggable
              title={f.path}
              onDragStart={(e) => {
                e.dataTransfer.setData("application/x-loom-res", f.path);
                e.dataTransfer.setData("text/plain", f.path);
                e.dataTransfer.effectAllowed = "copy";
              }}
              onDoubleClick={() => {
                if (f.path.endsWith(".scene.json")) void app.openScene(f.path);
                else void navigator.clipboard?.writeText(f.path).then(() => app.toast(`Copied ${f.path}`));
              }}
              data-testid={`file-${f.path}`}
            >
              <span className="file-icon">{fileIcon(f.name)}</span> {f.name}
            </div>
          ))}
        </>
      )}
    </div>
  );
  return (
    <div className="panel-body files">
      {render(tree, 0)}
      <div className="muted small pad">Double-click a scene to open it. Drag scenes and images into the scene tree or viewport.</div>
    </div>
  );
}
