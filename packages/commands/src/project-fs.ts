import { audioLength, isAudioPath, isSpriteFramesPath, LoomError, parseSceneFile, parseSpriteFrames, PROJECT_FILE } from "@loom/runtime";
import { isExportedAsset, type GameManifest } from "./manifest";

/**
 * One set of rules for what a Loom project folder contains, and one export pipeline, shared by
 * the bridge (Node fs), the CLI and the editor's local-folder mode (File System Access). Each of
 * those supplies only the I/O: a ProjectFs to read the project, PlayerFiles for the built
 * standalone player, and an ExportTarget to write to.
 */

/** A project file, by res:// path. */
export interface ProjectFile {
  path: string;
  size: number;
}

/** Read access to a project folder. */
export interface ProjectFs {
  /** Every project file (not folders), sorted by path, with ignored entries left out (see isIgnoredEntry). */
  files(): Promise<ProjectFile[]>;
  readText(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
}

/** Compiles a script's TypeScript source to CommonJS for loadScriptModule. Throws ScriptCompileError. */
export type ScriptCompiler = (path: string, source: string) => Promise<string>;

/** Top-level folder that exports are written to; not part of the project. */
export const EXPORT_DIR = "export";
/** Folders skipped at any depth. */
export const IGNORED_DIRS: ReadonlySet<string> = new Set(["node_modules", ".git", "dist", ".loom"]);

/** Whether a folder entry is outside the project: hidden files (except .gitignore), tool folders, and the top-level export/ folder. */
export function isIgnoredEntry(name: string, isDir: boolean, atRoot: boolean): boolean {
  if (name.startsWith(".") && name !== ".gitignore") return true;
  return isDir && (IGNORED_DIRS.has(name) || (atRoot && name === EXPORT_DIR));
}

/** Whether a res:// path is a game script (declaration files and test/ folders aren't). */
export function isScriptPath(p: string): boolean {
  return p.endsWith(".ts") && !p.endsWith(".d.ts") && !p.includes("/test/");
}

export function isScenePath(p: string): boolean {
  return p.endsWith(".scene.json");
}

/**
 * Runs `load` for each script, retrying failures for a few passes so scripts that import each
 * other load in dependency order. Returns the scripts that still fail, with their errors.
 */
export async function loadScriptsInOrder(
  paths: readonly string[],
  load: (path: string) => void | Promise<void>,
): Promise<Map<string, string>> {
  let pending = [...paths];
  const errors = new Map<string, string>();
  for (let pass = 0; pass < 5 && pending.length; pass++) {
    const next: string[] = [];
    for (const p of pending) {
      try {
        await load(p);
        errors.delete(p);
      } catch (e) {
        errors.set(p, (e as Error).message);
        next.push(p);
      }
    }
    if (next.length === pending.length) break;
    pending = next;
  }
  return errors;
}

/** The built standalone player (packages/player game.html and its chunks). */
export interface PlayerFiles {
  /** Paths relative to the player folder, including game.html. */
  list(): Promise<string[]>;
  read(rel: string): Promise<Uint8Array>;
}

/** Where an export is written. */
export interface ExportTarget {
  /** Removes whatever a previous export left. */
  clear(): Promise<void>;
  /** Writes a file; `rel` uses "/" and parent folders are created as needed. */
  write(rel: string, data: Uint8Array | string): Promise<void>;
}

export interface ExportSummary {
  scenes: number;
  scripts: number;
  assets: number;
  /** Size of game.json plus the asset files (not the player). */
  bytes: number;
}

/**
 * Reads the saved project into a GameManifest: settings, parsed scenes, resource files
 * (SpriteFrames), sound lengths and compiled scripts. Throws if it can't be exported.
 */
export async function buildGameManifest(
  fs: ProjectFs,
  compile: ScriptCompiler,
  files?: ProjectFile[],
): Promise<GameManifest> {
  const all = files ?? (await fs.files());
  const paths = new Set(all.map((f) => f.path));
  const configPath = `res://${PROJECT_FILE}`;
  if (!paths.has(configPath))
    throw new LoomError(`This folder has no ${PROJECT_FILE}, so it isn't a Loom project.`);
  let config: { mainScene?: unknown };
  try {
    config = JSON.parse(await fs.readText(configPath)) as { mainScene?: unknown };
  } catch (e) {
    throw new LoomError(`${PROJECT_FILE} is not valid JSON: ${(e as Error).message}`);
  }
  const scenePaths = all.map((f) => f.path).filter(isScenePath);
  const main = typeof config.mainScene === "string" && config.mainScene ? config.mainScene : null;
  if (!main) {
    throw new LoomError(
      `The project has no main scene. Set "mainScene" in ${PROJECT_FILE}, or make a scene the main one (new_scene with main: true; in the editor the first saved scene becomes main), then export again.`,
    );
  }
  if (!paths.has(main))
    throw new LoomError(
      `The main scene ${main} doesn't exist. Point mainScene at one of: ${scenePaths.join(", ") || "(no scenes)"}.`,
    );

  const scenes: Record<string, unknown> = {};
  for (const p of scenePaths) scenes[p] = parseSceneFile(await fs.readText(p), p);
  const resources: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const p of all.map((f) => f.path).filter(isSpriteFramesPath)) {
    try {
      resources[p] = parseSpriteFrames(await fs.readText(p), p).file;
    } catch (e) {
      errors.push(`${p}: ${(e as Error).message}`);
    }
  }
  if (errors.length) throw new LoomError(`Can't export because resource files are invalid:\n${errors.join("\n")}`);
  const audio: Record<string, number | null> = {};
  for (const p of all.map((f) => f.path).filter(isAudioPath)) audio[p] = audioLength(await fs.readBytes(p));
  const scripts: Record<string, string> = {};
  for (const p of all.map((f) => f.path).filter(isScriptPath)) {
    try {
      scripts[p] = await compile(p, await fs.readText(p));
    } catch (e) {
      errors.push(`${p}: ${(e as Error).message}`);
    }
  }
  if (errors.length) throw new LoomError(`Can't export because scripts don't compile:\n${errors.join("\n")}`);
  return { format: "loom.game", version: 1, project: config, scenes, scripts, resources, audio };
}

/**
 * Exports the saved project as a static web game: the standalone player (game.html becomes
 * index.html), game.json and asset files under res/. Checks everything before touching `out`.
 */
export async function exportGame(
  fs: ProjectFs,
  compile: ScriptCompiler,
  player: PlayerFiles,
  out: ExportTarget,
): Promise<ExportSummary> {
  const playerFiles = await player.list();
  if (!playerFiles.includes("game.html"))
    throw new LoomError(
      "The standalone player isn't built (no game.html). Run pnpm build in the Loom repo first.",
    );
  const files = await fs.files();
  const manifest = await buildGameManifest(fs, compile, files);

  await out.clear();
  for (const f of playerFiles) await out.write(f === "game.html" ? "index.html" : f, await player.read(f));
  let assets = 0;
  let bytes = 0;
  for (const f of files) {
    const rel = f.path.slice("res://".length);
    if (!isExportedAsset(rel)) continue;
    await out.write(`res/${rel}`, await fs.readBytes(f.path));
    assets++;
    bytes += f.size;
  }
  const json = JSON.stringify(manifest);
  await out.write("game.json", json);
  bytes += json.length;
  return {
    scenes: Object.keys(manifest.scenes).length,
    scripts: Object.keys(manifest.scripts).length,
    assets,
    bytes,
  };
}

/** The message shown after an export. `where` names the output folder; `unsavedScene` is the open scene's path if it has unsaved changes. */
export function describeExport(r: ExportSummary, where: string, unsavedScene?: string | null): string {
  const lines = [
    `Exported to ${where} (${r.scenes} scenes, ${r.scripts} scripts, ${r.assets} asset files, ${(r.bytes / 1024).toFixed(0)} KB plus the player).`,
    "It's a static site: upload the folder to any static host (itch.io, GitHub Pages, Netlify), or run `npx serve` in it to try it locally. Opening index.html straight from disk won't work.",
  ];
  if (unsavedScene !== undefined && unsavedScene !== null) {
    lines.push(
      `Note: the open scene ${unsavedScene} has unsaved changes, which aren't in the export. Save and export again to include them.`,
    );
  }
  return lines.join("\n");
}
