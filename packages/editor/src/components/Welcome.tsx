import { useEffect, useState } from "react";
import { defaultProjectConfig, PROJECT_FILE, stableStringify } from "@loom/runtime";
import { useApp } from "../hooks";
import { lastFolder } from "../project";
import { Icon, LoomMark } from "./icons";

type Picker = (o?: { mode?: string; id?: string }) => Promise<FileSystemDirectoryHandle>;

/** Shown when the editor isn't served by a bridge: open (or create) a project folder in the browser. */
export function Welcome() {
  const app = useApp();
  const [last, setLast] = useState<FileSystemDirectoryHandle | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;
  useEffect(() => {
    void lastFolder().then(setLast);
  }, []);

  const open = async (handle: FileSystemDirectoryHandle | null, create = false) => {
    setBusy(true);
    try {
      const h = handle ?? (await picker!({ mode: "readwrite", id: "loom-project" }));
      if (create) {
        let exists = true;
        await h.getFileHandle(PROJECT_FILE).catch(() => (exists = false));
        if (!exists) {
          const f = await h.getFileHandle(PROJECT_FILE, { create: true });
          const w = await f.createWritable();
          await w.write(stableStringify(defaultProjectConfig(h.name)));
          await w.close();
          for (const d of ["scenes", "scripts", "assets"]) await h.getDirectoryHandle(d, { create: true });
        }
      }
      await app.openFolder(h);
    } catch (e) {
      if ((e as Error).name !== "AbortError") app.toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="welcome">
      <div className="welcome-card">
        <div className="welcome-head">
          <LoomMark size={36} />
          <div>
            <h1>Loom</h1>
            <div className="muted">A 2D game engine you build with an agent</div>
          </div>
        </div>
        {picker ? (
          <>
            <p>Open a Loom project folder to edit it here. Scripts compile in the browser, and files are saved straight to the folder.</p>
            <div className="welcome-buttons">
              <button className="primary" disabled={busy} onClick={() => void open(null)} data-testid="open-folder">
                <Icon name="folderOpen" /> Open project folder…
              </button>
              <button disabled={busy} onClick={() => void open(null, true)}>
                <Icon name="plus" /> New project in a folder…
              </button>
              {last && (
                <button disabled={busy} onClick={() => void open(last)}>
                  <Icon name="undo" /> Reopen {last.name}
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="note">
            <Icon name="warning" size={14} />
            This browser can't open local folders. Use Chrome or Edge, or run the bridge (below).
          </div>
        )}
        <p className="welcome-agent">
          <Icon name="agent" size={16} />
          <span>
            To build with an AI agent, run <code>pnpm mcp</code> (or let Claude Code start the loom MCP server) and open the URL it prints. The agent's edits then show up here live.
          </span>
        </p>
      </div>
    </div>
  );
}
