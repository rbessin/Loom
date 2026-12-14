import { audioLength, isAudioPath, isSpriteFramesPath, parseSceneFile, parseSpriteFrames, PROJECT_FILE, stableStringify, type SceneFile } from "@loom/runtime";
import { compileScriptWith, isExportedAsset, ScriptCompileError, type EditorSession, type GameManifest, type TransformFn } from "@loom/commands";
import type { BridgeConnection, ProjectFile } from "./backend";

/** Result of saving a file: a message, plus a compile error for scripts that saved but don't compile. */
export interface WriteResult {
  message: string;
  compileError?: { message: string; line: number | null; column: number | null };
}

/**
 * Where the editor's project lives. With the bridge (`pnpm mcp`, Electron) the bridge owns the
 * folder, compiles scripts and keeps the engine in sync. With a local folder (File System Access)
 * the editor does all of that itself in the browser.
 */
export interface ProjectBackend {
  readonly kind: "bridge" | "folder";
  /** Shown in the toolbar. */
  readonly label: string;
  /** False while a bridge is disconnected. */
  readonly ready: boolean;
  list(): Promise<ProjectFile[]>;
  read(path: string): Promise<string>;
  /** Writes a text file; scripts are compiled and hot-reloaded, scenes registered for instancing. */
  write(path: string, content: string): Promise<WriteResult>;
  writeBinary(path: string, bytes: Uint8Array): Promise<string>;
  saveScene(path: string | null): Promise<string>;
  openScene(path: string): Promise<void>;
  newScene(path: string, rootType: string, rootName: string): Promise<string>;
  /** URL the renderer can load a res:// file from. */
  resUrl(path: string): string | null;
  /** Exports the saved project as a static web game into export/web/. Returns a summary. */
  exportWeb(): Promise<string>;
}

// ---------------------------------------------------------------------------- bridge

export class BridgeProject implements ProjectBackend {
  readonly kind = "bridge" as const;
  readonly label = "bridge";
  constructor(
    private readonly bridge: BridgeConnection,
    private readonly resBase: string,
  ) {}
  get ready(): boolean {
    return this.bridge.connected;
  }
  list(): Promise<ProjectFile[]> {
    return this.bridge.request<ProjectFile[]>("list_files");
  }
  read(path: string): Promise<string> {
    return this.bridge.request<string>("read_file", { path });
  }
  async write(path: string, content: string): Promise<WriteResult> {
    try {
      return { message: await this.bridge.request<string>("write_file", { path, content }) };
    } catch (e) {
      const msg = (e as Error).message;
      // The bridge saves scripts that don't compile and says so.
      const m = /^Saved [^,]+, but it doesn't compile:\n([\s\S]*)$/.exec(msg);
      if (!m) throw e;
      const loc = /:(\d+):(\d+): /.exec(m[1]!);
      return { message: `Saved ${path}, but it doesn't compile.`, compileError: { message: m[1]!, line: loc ? Number(loc[1]) : null, column: loc ? Number(loc[2]) : null } };
    }
  }
  writeBinary(path: string, bytes: Uint8Array): Promise<string> {
    return this.bridge.request<string>("write_binary", { path, base64: toBase64(bytes) });
  }
  saveScene(path: string | null): Promise<string> {
    return this.bridge.request<string>("save_scene", path ? { path } : {});
  }
  async openScene(path: string): Promise<void> {
    await this.bridge.request("open_scene", { path, discardChanges: true });
  }
  newScene(path: string, rootType: string, rootName: string): Promise<string> {
    return this.bridge.request<string>("new_scene", { path, rootType, rootName, discardChanges: true });
  }
  resUrl(path: string): string {
    return this.resBase + path.slice("res://".length);
  }
  exportWeb(): Promise<string> {
    return this.bridge.request<string>("export_web");
  }
}

// ---------------------------------------------------------------------------- local folder

const IGNORED_DIRS = new Set(["node_modules", "dist", "export", ".git", ".loom"]);
const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;

let esbuildReady: Promise<TransformFn> | null = null;
/** Loads esbuild-wasm once (about 10 MB, only in folder mode). */
function browserTransform(): Promise<TransformFn> {
  esbuildReady ??= (async () => {
    const esbuild = await import("esbuild-wasm");
    const wasmURL = (await import("esbuild-wasm/esbuild.wasm?url")).default;
    await esbuild.initialize({ wasmURL });
    return esbuild.transform as unknown as TransformFn;
  })();
  return esbuildReady;
}

/** Compiles a script in the browser. */
export async function compileInBrowser(path: string, source: string): Promise<string> {
  return (await compileScriptWith(await browserTransform(), path, source)).code;
}

interface Entry {
  handle: FileSystemFileHandle;
  size: number;
  modified: number;
}

/**
 * A project folder opened with the File System Access API (Chrome/Edge). The editor compiles
 * scripts with esbuild-wasm, saves scenes itself, and polls the folder for outside changes.
 */
export class FolderProject implements ProjectBackend {
  readonly kind = "folder" as const;
  readonly ready = true;
  private entries = new Map<string, Entry>();
  private urls = new Map<string, string>();
  private pendingUrls = new Set<string>();
  /** Content the editor itself wrote, so polling doesn't reload it. */
  private ownWrites = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | null = null;
  onChange: ((paths: string[]) => void) | null = null;

  constructor(
    readonly root: FileSystemDirectoryHandle,
    private readonly session: EditorSession,
  ) {}

  get label(): string {
    return `folder ${this.root.name}`;
  }

  /** Loads settings, scenes and scripts into the session and opens the main scene. Returns problems. */
  async load(): Promise<string[]> {
    await this.scan();
    const problems: string[] = [];
    if (!this.entries.has(`res://${PROJECT_FILE}`)) {
      throw new Error(`This folder has no ${PROJECT_FILE}, so it isn't a Loom project. Pick the folder that contains it.`);
    }
    this.session.setProject(JSON.parse(await this.read(`res://${PROJECT_FILE}`)));
    for (const p of this.paths().filter(isAudioPath)) await this.registerSound(p);
    for (const p of this.paths().filter(isSpriteFramesPath)) {
      try {
        this.session.resources.setSpriteFrames(p, await this.read(p));
      } catch (e) {
        problems.push(`${p}: ${(e as Error).message}`);
      }
    }
    for (const p of this.paths().filter((p) => p.endsWith(".scene.json"))) {
      try {
        this.session.scenes.set(p, parseSceneFile(await this.read(p), p));
      } catch (e) {
        problems.push(`${p}: ${(e as Error).message}`);
      }
    }
    problems.push(...(await this.loadScripts(this.paths().filter(isScript))));
    const main = this.session.project.mainScene;
    if (main && this.session.scenes.has(main)) this.session.openScene(main, this.session.scenes.get(main)!);
    this.timer = setInterval(() => void this.poll(), 1500);
    return problems;
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
  }

  /** Compiles and loads scripts, retrying so scripts that import each other load in order. */
  private async loadScripts(paths: string[]): Promise<string[]> {
    let pending = paths;
    const errors = new Map<string, string>();
    for (let pass = 0; pass < 5 && pending.length; pass++) {
      const next: string[] = [];
      for (const p of pending) {
        try {
          this.session.loadScript(p, await compileInBrowser(p, await this.read(p)));
          errors.delete(p);
        } catch (e) {
          errors.set(p, (e as Error).message);
          next.push(p);
        }
      }
      if (next.length === pending.length) break;
      pending = next;
    }
    for (const [p, m] of errors) this.session.setScriptError(p, m);
    return [...errors].map(([p, m]) => `${p}: ${m}`);
  }

  private paths(): string[] {
    return [...this.entries.keys()].sort();
  }

  private async scan(): Promise<Map<string, Entry>> {
    const found = new Map<string, Entry>();
    const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
      for await (const [name, handle] of dir as unknown as AsyncIterable<[string, FileSystemHandle]>) {
        if (name.startsWith(".")) continue;
        if (handle.kind === "directory") {
          if (!IGNORED_DIRS.has(name)) await walk(handle as FileSystemDirectoryHandle, `${prefix}${name}/`);
        } else {
          const file = await (handle as FileSystemFileHandle).getFile();
          found.set(`res://${prefix}${name}`, { handle: handle as FileSystemFileHandle, size: file.size, modified: file.lastModified });
        }
      }
    };
    await walk(this.root, "");
    const old = this.entries;
    this.entries = found;
    return old;
  }

  /** Picks up changes made outside the editor (another app, an agent working on the files). */
  private async poll(): Promise<void> {
    const old = await this.scan();
    const changed: string[] = [];
    for (const [p, e] of this.entries) {
      const o = old.get(p);
      if (!o || o.modified !== e.modified || o.size !== e.size) changed.push(p);
    }
    const removed = [...old.keys()].filter((p) => !this.entries.has(p));
    if (!changed.length && !removed.length) return;
    for (const p of changed) {
      if (this.ownWrites.get(p) === this.entries.get(p)!.size) {
        this.ownWrites.delete(p);
        continue;
      }
      try {
        if (p === `res://${PROJECT_FILE}`) this.session.setProject(JSON.parse(await this.read(p)));
        else if (isScript(p)) await this.reloadScript(p, await this.read(p));
        else if (isSpriteFramesPath(p)) this.session.resources.setSpriteFrames(p, await this.read(p));
        else if (isAudioPath(p)) await this.registerSound(p);
        else if (p.endsWith(".scene.json")) {
          const file = parseSceneFile(await this.read(p), p);
          this.session.scenes.set(p, file);
          if (this.session.scenePath === p && !this.session.isDirty) this.session.openScene(p, file);
        } else if (IMAGE.test(p)) this.dropUrl(p);
      } catch (e) {
        this.session.logger.error((e as Error).message, p);
      }
    }
    for (const p of removed) {
      if (isScript(p)) this.session.unloadScript(p);
      else if (p.endsWith(".scene.json")) this.session.markSceneFileDeleted(p);
      else if (isSpriteFramesPath(p) || isAudioPath(p)) this.session.resources.delete(p);
      this.dropUrl(p);
    }
    this.onChange?.([...changed, ...removed]);
  }

  private async reloadScript(path: string, source: string): Promise<void> {
    let code: string;
    try {
      code = await compileInBrowser(path, source);
    } catch (e) {
      this.session.setScriptError(path, (e as Error).message);
      throw e;
    }
    const r = this.session.loadScript(path, code);
    this.session.logger.info(`Reloaded ${path} (${r.className}).`, "scripts");
  }

  private dropUrl(path: string): void {
    const u = this.urls.get(path);
    if (u) URL.revokeObjectURL(u);
    this.urls.delete(path);
    this.onTextureChanged?.(path);
  }
  onTextureChanged: ((path: string) => void) | null = null;

  async list(): Promise<ProjectFile[]> {
    return this.paths().map((path) => ({ path, size: this.entries.get(path)!.size }));
  }

  private entry(path: string): Entry {
    const e = this.entries.get(path);
    if (!e) throw new Error(`File ${path} doesn't exist.`);
    return e;
  }

  async read(path: string): Promise<string> {
    return (await this.entry(path).handle.getFile()).text();
  }

  /** Reads a sound's length from its headers so AudioStreamPlayer can emit finished. */
  private async registerSound(path: string): Promise<void> {
    const bytes = new Uint8Array(await (await this.entry(path).handle.getFile()).arrayBuffer());
    this.session.resources.setAudioLength(path, audioLength(bytes));
  }

  private async fileHandle(path: string): Promise<FileSystemFileHandle> {
    const parts = path.slice("res://".length).split("/");
    let dir = this.root;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
    return dir.getFileHandle(parts[parts.length - 1]!, { create: true });
  }

  private async writeRaw(path: string, data: string | Uint8Array): Promise<void> {
    if (!path.startsWith("res://") || path.includes("..")) throw new Error(`Bad project path ${path}.`);
    const handle = await this.fileHandle(path);
    const w = await handle.createWritable();
    await w.write(data as FileSystemWriteChunkType);
    await w.close();
    const file = await handle.getFile();
    this.entries.set(path, { handle, size: file.size, modified: file.lastModified });
    this.ownWrites.set(path, file.size);
  }

  async write(path: string, content: string): Promise<WriteResult> {
    await this.writeRaw(path, content);
    if (isScript(path)) {
      try {
        const r = this.session.loadScript(path, await compileInBrowser(path, content));
        return { message: `Saved ${path}. Loaded class ${r.className}${r.replaced ? `; ${r.replaced} node(s) updated` : ""}.` };
      } catch (e) {
        this.session.setScriptError(path, (e as Error).message);
        const ce = e instanceof ScriptCompileError ? e : null;
        return { message: `Saved ${path}, but it doesn't compile.`, compileError: { message: (e as Error).message, line: ce?.line ?? null, column: ce?.column ?? null } };
      }
    }
    if (path.endsWith(".scene.json")) this.session.scenes.set(path, parseSceneFile(content, path));
    if (isSpriteFramesPath(path)) this.session.resources.setSpriteFrames(path, content);
    if (path === `res://${PROJECT_FILE}`) this.session.setProject(JSON.parse(content));
    return { message: `Saved ${path}.` };
  }

  async writeBinary(path: string, bytes: Uint8Array): Promise<string> {
    await this.writeRaw(path, bytes);
    this.dropUrl(path);
    if (isAudioPath(path)) await this.registerSound(path);
    return `Imported ${path}.`;
  }

  async saveScene(pathIn: string | null): Promise<string> {
    const path = pathIn ?? this.session.scenePath;
    if (!path) throw new Error("This scene has never been saved; give it a path.");
    if (!path.endsWith(".scene.json")) throw new Error(`Scene files must end in .scene.json (got ${path}).`);
    const file: SceneFile = this.session.serialize();
    await this.writeRaw(path, stableStringify(file));
    this.session.markSaved(path, file);
    if (!this.session.project.mainScene) await this.setMainScene(path);
    return `Saved ${path}.`;
  }

  private async setMainScene(path: string): Promise<void> {
    const raw = JSON.parse(await this.read(`res://${PROJECT_FILE}`));
    raw.mainScene = path;
    await this.writeRaw(`res://${PROJECT_FILE}`, stableStringify(raw));
    this.session.setProject(raw);
  }

  async openScene(path: string): Promise<void> {
    const file = parseSceneFile(await this.read(path), path);
    this.session.openScene(path, file);
  }

  async newScene(path: string, rootType: string, rootName: string): Promise<string> {
    if (!path.endsWith(".scene.json")) throw new Error(`Scene files must end in .scene.json (got ${path}).`);
    if (this.entries.has(path)) throw new Error(`${path} already exists. Open it instead, or pick another path.`);
    this.session.newScene(rootType, rootName, path);
    await this.saveScene(path);
    return `Created ${path}.`;
  }

  async exportWeb(): Promise<string> {
    await this.scan();
    const raw: unknown = JSON.parse(await this.read(`res://${PROJECT_FILE}`));
    const main = this.session.project.mainScene;
    if (!main) throw new Error(`The project has no main scene. Save a scene first (the first saved scene becomes the main one), then export.`);
    if (!this.entries.has(main)) throw new Error(`The main scene ${main} doesn't exist.`);
    const scenes: Record<string, unknown> = {};
    const scripts: Record<string, string> = {};
    const resources: Record<string, unknown> = {};
    const errors: string[] = [];
    for (const p of this.paths()) {
      if (p.endsWith(".scene.json")) scenes[p] = parseSceneFile(await this.read(p), p);
      else if (isSpriteFramesPath(p)) resources[p] = parseSpriteFrames(await this.read(p), p).file;
      else if (isScript(p)) {
        try {
          scripts[p] = await compileInBrowser(p, await this.read(p));
        } catch (e) {
          errors.push(`${p}: ${(e as Error).message}`);
        }
      }
    }
    if (errors.length) throw new Error(`Can't export because scripts don't compile:\n${errors.join("\n")}`);

    const base = new URL("player-game/", document.baseURI);
    const listRes = await fetch(new URL("files.json", base)).catch(() => null);
    if (!listRes?.ok) throw new Error("This editor build doesn't include the game player, so it can't export. Use a built editor (pnpm build) rather than the dev server.");
    const playerFiles = (await listRes.json()) as string[];

    await this.root.removeEntry("export", { recursive: true }).catch(() => undefined);
    const out = await (await this.root.getDirectoryHandle("export", { create: true })).getDirectoryHandle("web", { create: true });
    const put = async (rel: string, data: Blob | string): Promise<void> => {
      const parts = rel.split("/");
      let dir = out;
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
      const w = await (await dir.getFileHandle(parts[parts.length - 1]!, { create: true })).createWritable();
      await w.write(data);
      await w.close();
    };
    for (const f of playerFiles) {
      if (f === "files.json") continue;
      const r = await fetch(new URL(f, base));
      if (!r.ok) throw new Error(`Couldn't read the game player file ${f} (HTTP ${r.status}).`);
      await put(f === "game.html" ? "index.html" : f, await r.blob());
    }
    let assets = 0;
    for (const p of this.paths()) {
      const rel = p.slice("res://".length);
      if (!isExportedAsset(rel)) continue;
      await put(`res/${rel}`, await this.entry(p).handle.getFile());
      assets++;
    }
    const audio: Record<string, number | null> = {};
    for (const p of this.paths().filter(isAudioPath)) audio[p] = this.session.resources.getAudioLength(p);
    const manifest: GameManifest = { format: "loom.game", version: 1, project: raw, scenes, scripts, resources, audio };
    await put("game.json", JSON.stringify(manifest));
    const lines = [
      `Exported to export/web/ in the project folder (${Object.keys(scenes).length} scenes, ${Object.keys(scripts).length} scripts, ${assets} asset files).`,
      "Upload that folder to any static host (itch.io, GitHub Pages, Netlify), or run `npx serve` in it to try it. Opening index.html from disk won't work.",
    ];
    if (this.session.isDirty) lines.push("The open scene has unsaved changes, which aren't in the export.");
    return lines.join("\n");
  }

  resUrl(path: string): string | null {
    const u = this.urls.get(path);
    if (!u) {
      const e = this.entries.get(path);
      if (!e) return null;
      // Loaded asynchronously; the renderer asks again once the URL exists.
      if (this.pendingUrls.has(path)) return null;
      this.pendingUrls.add(path);
      void e.handle.getFile().then((f) => {
        this.pendingUrls.delete(path);
        this.urls.set(path, URL.createObjectURL(f));
        this.onTextureChanged?.(path);
      });
      return null;
    }
    return u;
  }
}

function isScript(p: string): boolean {
  return p.endsWith(".ts") && !p.endsWith(".d.ts") && !p.includes("/test/");
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ---------------------------------------------------------------------------- remembering the folder

const DB = "loom-editor";

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("handles");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function rememberFolder(handle: FileSystemDirectoryHandle): Promise<void> {
  const d = await db();
  d.transaction("handles", "readwrite").objectStore("handles").put(handle, "last");
}

export async function lastFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const d = await db();
    return await new Promise((resolve) => {
      const r = d.transaction("handles").objectStore("handles").get("last");
      r.onsuccess = () => resolve((r.result as FileSystemDirectoryHandle | undefined) ?? null);
      r.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}
