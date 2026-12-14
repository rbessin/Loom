/**
 * Loom desktop: an Electron window around the editor. It runs the bridge in-process for the
 * project folder you open (native file access, script compiling, export), or attaches to a
 * bridge an agent already started with loom-mcp, so you and the agent share one editor.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, Menu, shell, type MenuItemConstructorOptions } from "electron";
import { Bridge } from "@loom/mcp/dist";

const PROJECT_FILE = "loom.project.json";
/** Agents' bridges (loom-mcp) start at 7357; the desktop app's own bridge starts higher so they don't collide. */
const AGENT_PORTS = { from: 7357, to: 7376 };
const OWN_PORT = 7380;

interface Settings {
  recent: string[];
}
const settingsFile = (): string => path.join(app.getPath("userData"), "settings.json");
function loadSettings(): Settings {
  try {
    const s = JSON.parse(readFileSync(settingsFile(), "utf8")) as Partial<Settings>;
    return { recent: Array.isArray(s.recent) ? s.recent.filter((r) => typeof r === "string") : [] };
  } catch {
    return { recent: [] };
  }
}
function saveSettings(s: Settings): void {
  mkdirSync(path.dirname(settingsFile()), { recursive: true });
  writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}
function addRecent(dir: string): void {
  const s = loadSettings();
  s.recent = [dir, ...s.recent.filter((r) => r !== dir)].slice(0, 8);
  saveSettings(s);
}

/** What the window is showing: our own bridge, or an agent's. */
let current: { dir: string; bridge: Bridge | null; url: string } | null = null;
let win: BrowserWindow | null = null;

interface BridgeInfo {
  loom: boolean;
  project: string;
  pid: number;
}
/** Finds bridges that agents started (loom-mcp), so the app can show the agent's session. */
async function findAgentBridges(): Promise<{ url: string; info: BridgeInfo }[]> {
  const found: { url: string; info: BridgeInfo }[] = [];
  await Promise.all(
    Array.from({ length: AGENT_PORTS.to - AGENT_PORTS.from + 1 }, async (_, i) => {
      const url = `http://127.0.0.1:${AGENT_PORTS.from + i}/`;
      try {
        const r = await fetch(url + "__loom", { signal: AbortSignal.timeout(500) });
        const info = (await r.json()) as BridgeInfo;
        if (info.loom && info.pid !== process.pid) found.push({ url, info });
      } catch {
        // Nothing there.
      }
    }),
  );
  return found.sort((a, b) => a.url.localeCompare(b.url));
}

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: "#16181d",
    title: "Loom",
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  w.on("page-title-updated", (e) => e.preventDefault());
  // Links (docs, export hosts) open in the system browser, not in the editor window.
  w.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
  w.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    void confirmLeave("quit").then((ok) => {
      if (ok) {
        quitting = true;
        w.close();
      }
    });
  });
  return w;
}
let quitting = false;

async function editorEval<T>(code: string): Promise<T | null> {
  if (!win) return null;
  try {
    return (await win.webContents.executeJavaScript(code)) as T;
  } catch {
    return null;
  }
}

/** Asks to save the open scene before it goes away. Returns false if the user cancelled. */
async function confirmLeave(action: string): Promise<boolean> {
  // An agent's bridge keeps unsaved edits after the window closes, so only our own bridge asks.
  if (!current?.bridge) return true;
  const dirty = await editorEval<boolean>("!!window.loomEditor?.session.hasScene && window.loomEditor.session.isDirty");
  if (!dirty) return true;
  const r = await dialog.showMessageBox(win!, {
    type: "question",
    message: "The open scene has unsaved changes.",
    detail: `Save before you ${action}?`,
    buttons: ["Save", "Don't save", "Cancel"],
    defaultId: 0,
    cancelId: 2,
  });
  if (r.response === 2) return false;
  if (r.response === 0) return (await editorEval<boolean>("window.loomEditor.save()")) === true;
  return true;
}

async function openProject(dirIn: string): Promise<void> {
  const dir = path.resolve(dirIn);
  if (!(await confirmLeave("switch projects"))) return;
  if (!existsSync(path.join(dir, PROJECT_FILE))) {
    const empty = !existsSync(dir) || readdirSync(dir).length === 0;
    const r = await dialog.showMessageBox(win!, {
      type: "question",
      message: `${path.basename(dir)} isn't a Loom project.`,
      detail: empty ? "Create a new project in this folder?" : `There's no ${PROJECT_FILE} in it. Create a new Loom project here anyway? Existing files are kept.`,
      buttons: ["Create project", "Cancel"],
      cancelId: 1,
    });
    if (r.response !== 0) return;
  }
  await current?.bridge?.close();
  const bridge = new Bridge({ projectDir: dir, port: OWN_PORT });
  await bridge.whenReady();
  if (!bridge.url) {
    await bridge.close();
    dialog.showErrorBox("Couldn't start Loom", `No free port from ${OWN_PORT} for the editor.`);
    return;
  }
  current = { dir, bridge, url: bridge.url };
  addRecent(dir);
  await show();
}

async function attach(url: string, info: BridgeInfo): Promise<void> {
  if (!(await confirmLeave("switch projects"))) return;
  await current?.bridge?.close();
  current = { dir: info.project, bridge: null, url };
  await show();
}

async function show(): Promise<void> {
  if (!current) return;
  win ??= createWindow();
  win.setTitle(`${path.basename(current.dir)} — Loom${current.bridge ? "" : " (agent session)"}`);
  buildMenu();
  await win.loadURL(current.url);
}

async function pickFolder(title: string, create: boolean): Promise<string | null> {
  const r = await dialog.showOpenDialog(win ?? (undefined as unknown as BrowserWindow), {
    title,
    properties: ["openDirectory", ...(create ? (["createDirectory", "promptToCreate"] as const) : [])],
  });
  return r.canceled ? null : (r.filePaths[0] ?? null);
}

async function openFolderDialog(): Promise<void> {
  const dir = await pickFolder("Open Loom project", false);
  if (dir) await openProject(dir);
}
async function newProjectDialog(): Promise<void> {
  const dir = await pickFolder("New Loom project: pick an empty folder", true);
  if (dir) await openProject(dir);
}
async function attachDialog(): Promise<void> {
  const found = await findAgentBridges();
  if (!found.length) {
    await dialog.showMessageBox(win!, {
      message: "No agent session is running.",
      detail: `Agents start one with loom-mcp (ports ${AGENT_PORTS.from}-${AGENT_PORTS.to}). Start your agent, then try again.`,
    });
    return;
  }
  const r = await dialog.showMessageBox(win!, {
    message: "Attach to an agent's session",
    detail: "The editor shows the agent's project live, and both of you can edit it.",
    buttons: [...found.map((f) => `${path.basename(f.info.project)} (${f.url})`), "Cancel"],
    cancelId: found.length,
  });
  const pick = found[r.response];
  if (pick) await attach(pick.url, pick.info);
}

function buildMenu(): void {
  const recent = loadSettings().recent.filter((r) => existsSync(r));
  const file: MenuItemConstructorOptions = {
    label: "File",
    submenu: [
      { label: "New Project…", click: () => void newProjectDialog() },
      { label: "Open Project…", accelerator: "CmdOrCtrl+O", click: () => void openFolderDialog() },
      { label: "Open Recent", enabled: recent.length > 0, submenu: recent.map((r) => ({ label: r, click: () => void openProject(r) })) },
      { label: "Attach to Agent Session…", click: () => void attachDialog() },
      { type: "separator" },
      { label: "Save Scene (Ctrl+S in the editor)", click: () => void editorEval("window.loomEditor.save()") },
      { type: "separator" },
      { label: "Export for Web", accelerator: "CmdOrCtrl+E", enabled: !!current, click: () => void editorEval("window.loomEditor.exportWeb()") },
      { label: "Show Export Folder", enabled: !!current, click: () => current && void shell.openPath(path.join(current.dir, "export", "web")) },
      { label: "Show Project Folder", enabled: !!current, click: () => current && void shell.openPath(current.dir) },
      { type: "separator" },
      { role: "quit" },
    ],
  };
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
    file,
    { role: "editMenu" },
    {
      label: "View",
      submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function argProject(): string | null {
  const i = process.argv.indexOf("--project");
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

async function start(): Promise<void> {
  buildMenu();
  const fromArg = argProject();
  if (fromArg) return openProject(fromArg);
  const agents = await findAgentBridges();
  if (agents.length === 1) return attach(agents[0]!.url, agents[0]!.info);
  const last = loadSettings().recent.find((r) => existsSync(path.join(r, PROJECT_FILE)));
  if (last && agents.length === 0) return openProject(last);
  win = createWindow();
  if (agents.length > 1) return attachDialog();
  const r = await dialog.showMessageBox(win, {
    message: "Welcome to Loom",
    detail: "Open a project folder, or pick an empty folder for a new project.",
    buttons: ["Open Project…", "New Project…", "Quit"],
    cancelId: 2,
  });
  if (r.response === 0) await openFolderDialog();
  else if (r.response === 1) await newProjectDialog();
  if (!current) app.quit();
}

app.on("window-all-closed", () => {
  void (current?.bridge?.close() ?? Promise.resolve()).finally(() => app.quit());
});
void app.whenReady().then(start);
