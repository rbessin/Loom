import { useState } from "react";
import { useApp } from "../hooks";
import { Icon, fileIcon } from "./icons";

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

/** Project files from the bridge. Double-click a scene to open it; drag scenes/images into the scene. */
export function FileSystem() {
  const app = useApp();
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  if (!app.project?.ready && !app.files.length)
    return (
      <div className="panel-body">
        <div className="empty-state">
          <div className="spinner" />
          <div className="empty-text">Loading project files…</div>
        </div>
      </div>
    );
  const tree = buildTree(app.files.map((f) => f.path));
  const scenePath = app.session.scenePath;
  const render = (d: Dir, depth: number): React.ReactNode => (
    <div key={d.path}>
      {depth > 0 && (
        <div
          className="tree-row dir"
          style={{ paddingLeft: 6 + (depth - 1) * 14 }}
          onClick={() => {
            const next = new Set(closed);
            if (next.has(d.path)) next.delete(d.path);
            else next.add(d.path);
            setClosed(next);
          }}
        >
          <span className="twisty">
            <Icon name={closed.has(d.path) ? "chevronRight" : "chevronDown"} size={12} />
          </span>
          <Icon name={closed.has(d.path) ? "folder" : "folderOpen"} size={14} className="file-icon folder" />
          <span className="node-name">{d.name}</span>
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
                if (f.path.endsWith(".scene.json")) void app.openScene(f.path).then(() => app.showTab("scene"));
                else if (/\.(ts|json|md|txt)$/.test(f.path)) app.openScript(f.path);
                else void navigator.clipboard?.writeText(f.path).then(() => app.toast(`Copied ${f.path}`));
              }}
              data-testid={`file-${f.path}`}
            >
              <Icon name={fileIcon(f.name)} size={14} className={`file-icon ${fileIcon(f.name)}`} />
              <span className="node-name">{f.name}</span>
            </div>
          ))}
        </>
      )}
    </div>
  );
  // Asset import: drop files from the desktop to copy them into res://assets/.
  const importFiles = async (files: FileList) => {
    if (!app.project) return;
    for (const f of [...files]) {
      const name = f.name.replace(/[^A-Za-z0-9._-]/g, "_");
      const dir = /\.ts$/.test(name) ? "scripts" : name.endsWith(".scene.json") ? "scenes" : "assets";
      try {
        app.toast(await app.project.writeBinary(`res://${dir}/${name}`, new Uint8Array(await f.arrayBuffer())));
      } catch (e) {
        app.toast(`Couldn't import ${f.name}: ${(e as Error).message}`, "error");
      }
    }
    await app.refreshFiles();
  };
  return (
    <div
      className="panel-body files"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void importFiles(e.dataTransfer.files);
      }}
      data-testid="files-panel"
    >
      {render(tree, 0)}
      <div className="panel-hint">Double-click a scene to open it, a script to edit it. Drag scenes and images into the scene; drop files from your desktop here to import them.</div>
    </div>
  );
}
