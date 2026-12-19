import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import path from "node:path";
import { transform } from "esbuild";
import { compileScriptWith, EXPORT_DIR, IGNORED_DIRS, isIgnoredEntry, isScenePath, isScriptPath, ScriptCompileError, type ProjectFs, type TransformFn } from "@loom/commands";
import { audioLength, defaultProjectConfig, isAudioPath, isSpriteFramesPath, normalizeProjectConfig, PROJECT_FILE, stableStringify, type ProjectConfig } from "@loom/runtime";

/** Thrown for bad paths and file problems; messages are shown to agents as-is. */
export class ProjectError extends Error {}

export { EXPORT_DIR };

/** A Loom project folder on disk. All paths in and out are res:// paths. */
export class Project {
  readonly root: string;
  config: ProjectConfig;
  private recentWrites = new Map<string, string>();
  /** Files removed through remove(), so the watcher doesn't report them again. */
  private recentDeletes = new Set<string>();
  private watcher: FSWatcher | null = null;

  constructor(root: string) {
    this.root = path.resolve(root);
    if (!existsSync(this.root)) mkdirSync(this.root, { recursive: true });
    const cfgPath = path.join(this.root, PROJECT_FILE);
    if (!existsSync(cfgPath)) {
      const cfg = defaultProjectConfig(path.basename(this.root));
      writeFileSync(cfgPath, stableStringify(cfg));
      for (const d of ["scenes", "scripts", "assets"]) mkdirSync(path.join(this.root, d), { recursive: true });
      process.stderr.write(`[loom] Created a new project in ${this.root}\n`);
    }
    this.config = this.readConfig();
  }

  readConfig(): ProjectConfig {
    const text = readFileSync(path.join(this.root, PROJECT_FILE), "utf8");
    try {
      return normalizeProjectConfig(JSON.parse(text));
    } catch (e) {
      throw new ProjectError(`${PROJECT_FILE} is not valid JSON: ${(e as Error).message}`);
    }
  }

  /** "res://scripts/A.ts", "scripts/A.ts" or "/scripts/A.ts" -> "res://scripts/A.ts". Rejects paths outside the project. */
  toRes(p: string): string {
    let rel = p.trim().replace(/\\/g, "/");
    if (rel.startsWith("res://")) rel = rel.slice(6);
    rel = rel.replace(/^\/+/, "");
    const norm = path.posix.normalize(rel);
    if (norm === "." || norm === "") return "res://";
    if (norm.startsWith("..") || path.posix.isAbsolute(norm)) {
      throw new ProjectError(`Path "${p}" is outside the project. Use paths like "res://scenes/Main.scene.json".`);
    }
    return `res://${norm}`;
  }

  toFs(resPath: string): string {
    const res = this.toRes(resPath);
    return path.join(this.root, ...res.slice(6).split("/"));
  }

  fromFs(fsPath: string): string {
    return `res://${path.relative(this.root, fsPath).split(path.sep).join("/")}`;
  }

  exists(resPath: string): boolean {
    return existsSync(this.toFs(resPath));
  }

  read(resPath: string): string {
    return readFileSync(this.existingFile(resPath), "utf8");
  }

  /** Reads a file as bytes (images, sounds). Same errors as read(). */
  readBytes(resPath: string): Uint8Array {
    return readFileSync(this.existingFile(resPath));
  }

  private existingFile(resPath: string): string {
    const fsPath = this.toFs(resPath);
    if (!existsSync(fsPath)) {
      const res = this.toRes(resPath);
      const dir = path.posix.dirname(res.slice(6)) || ".";
      const siblings = this.list(`res://${dir === "." ? "" : dir}`, false).map((f) => f.path);
      throw new ProjectError(`File ${res} doesn't exist. Files in res://${dir === "." ? "" : dir + "/"}: ${siblings.join(", ") || "(none)"}.`);
    }
    if (statSync(fsPath).isDirectory()) throw new ProjectError(`${this.toRes(resPath)} is a folder. Use list_files to see what's in it.`);
    return fsPath;
  }

  write(resPath: string, content: string | Uint8Array): void {
    const fsPath = this.toFs(resPath);
    mkdirSync(path.dirname(fsPath), { recursive: true });
    writeFileSync(fsPath, content);
    this.recentWrites.set(fsPath, hash(content));
    this.onWrite?.(this.fromFs(fsPath));
  }

  /** Folder holding the game's user:// files (saves) while it runs from the bridge. */
  get userDir(): string {
    return path.join(this.root, ".loom", "user");
  }

  /** Every saved user:// file, read from .loom/user. */
  readUserFiles(): Record<string, string> {
    const out: Record<string, string> = {};
    if (!existsSync(this.userDir)) return out;
    for (const e of readdirSync(this.userDir, { withFileTypes: true, recursive: true })) {
      if (!e.isFile()) continue;
      const full = path.join(e.parentPath, e.name);
      out[`user://${path.relative(this.userDir, full).split(path.sep).join("/")}`] = readFileSync(full, "utf8");
    }
    return out;
  }

  /** Writes (or deletes, with null) one user:// file under .loom/user. */
  writeUserFile(userPath: string, text: string | null): void {
    if (!/^user:\/\/[A-Za-z0-9_\-.]+(\/[A-Za-z0-9_\-.]+)*$/.test(userPath) || userPath.split("/").includes("..")) {
      throw new ProjectError(`"${userPath}" isn't a user:// path.`);
    }
    const full = path.join(this.userDir, ...userPath.slice("user://".length).split("/"));
    if (text === null) rmSync(full, { force: true });
    else {
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
  }

  /** Deletes one project file (not a folder). */
  remove(resPath: string): void {
    this.read(resPath); // Same "doesn't exist / is a folder" errors as read_file.
    const fsPath = this.toFs(resPath);
    rmSync(fsPath);
    this.recentWrites.delete(fsPath);
    this.recentDeletes.add(fsPath);
    this.onWrite?.(this.fromFs(fsPath));
  }

  /** Called after every write() (the bridge tells editor tabs to refresh their file list). */
  onWrite: ((resPath: string) => void) | null = null;

  /** Lists files under a res:// folder. */
  list(dir = "res://", recursive = true): { path: string; size: number }[] {
    const base = this.toFs(dir);
    if (!existsSync(base)) throw new ProjectError(`Folder ${this.toRes(dir)} doesn't exist.`);
    const out: { path: string; size: number }[] = [];
    const visit = (d: string) => {
      for (const ent of readdirSync(d, { withFileTypes: true })) {
        if (isIgnoredEntry(ent.name, ent.isDirectory(), d === this.root)) continue;
        const full = path.join(d, ent.name);
        if (ent.isDirectory()) {
          if (recursive) visit(full);
          else out.push({ path: this.fromFs(full) + "/", size: 0 });
        } else out.push({ path: this.fromFs(full), size: statSync(full).size });
      }
    };
    visit(base);
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  scripts(): string[] {
    return this.list().map((f) => f.path).filter(isScriptPath);
  }
  scenes(): string[] {
    return this.list().map((f) => f.path).filter(isScenePath);
  }

  /** The project as the shared ProjectFs (used by exportGame). */
  asProjectFs(): ProjectFs {
    return {
      files: () => Promise.resolve(this.list()),
      readText: (p) => Promise.resolve(this.read(p)),
      readBytes: (p) => Promise.resolve(new Uint8Array(readFileSync(this.toFs(p)))),
    };
  }
  /** Sound files and their lengths in seconds (null when the format's length can't be read). */
  audioLengths(): Record<string, number | null> {
    const out: Record<string, number | null> = {};
    for (const f of this.list()) if (isAudioPath(f.path)) out[f.path] = audioLength(this.readBytes(f.path));
    return out;
  }
  /** Resource files nodes read at runtime (SpriteFrames, `*.frames.json`). */
  resourceFiles(): string[] {
    return this.list().map((f) => f.path).filter((p) => isSpriteFramesPath(p));
  }

  /** Watches the project folder; ignores changes made through write(). */
  watch(onChange: (resPath: string, deleted?: boolean) => void): void {
    const pending = new Map<string, NodeJS.Timeout>();
    try {
      this.watcher = watch(this.root, { recursive: true }, (_event, file) => {
        if (!file) return;
        const fsPath = path.join(this.root, file.toString());
        const segs = file.toString().split(/[\\/]/);
        if (segs[0] === EXPORT_DIR || segs.some((seg) => IGNORED_DIRS.has(seg) || seg.startsWith("."))) return;
        clearTimeout(pending.get(fsPath));
        pending.set(
          fsPath,
          setTimeout(() => {
            pending.delete(fsPath);
            if (!existsSync(fsPath)) {
              this.recentWrites.delete(fsPath);
              if (this.recentDeletes.delete(fsPath)) return;
              onChange(this.fromFs(fsPath), true);
              return;
            }
            this.recentDeletes.delete(fsPath);
            if (statSync(fsPath).isDirectory()) return;
            const h = hash(readFileSync(fsPath, "utf8"));
            if (this.recentWrites.get(fsPath) === h) return;
            this.recentWrites.set(fsPath, h);
            onChange(this.fromFs(fsPath));
          }, 120),
        );
      });
    } catch (e) {
      process.stderr.write(`[loom] File watching unavailable: ${(e as Error).message}\n`);
    }
  }

  close(): void {
    this.watcher?.close();
  }
}

function hash(s: string | Uint8Array): string {
  return createHash("sha1").update(s).digest("hex");
}

export interface CompileResult {
  code: string;
  warnings: string[];
}

/** Compiles a TypeScript script to CommonJS for loadScriptModule. Errors include line:column. */
export async function compileScript(resPath: string, source: string): Promise<CompileResult> {
  try {
    return await compileScriptWith(transform as unknown as TransformFn, resPath, source);
  } catch (e) {
    if (e instanceof ScriptCompileError) throw new ProjectError(e.message);
    throw e;
  }
}
