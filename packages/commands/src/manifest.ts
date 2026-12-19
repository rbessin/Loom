import { parseSceneFile } from "@loom/runtime";
import type { ScriptHost } from "./ScriptHost";

/**
 * Everything an exported game needs except asset files: project settings, scene files and
 * precompiled scripts. Written by export_web as game.json and read by the standalone player.
 */
export interface GameManifest {
  format: "loom.game";
  version: 1;
  project: unknown;
  /** res:// path to scene file JSON. */
  scenes: Record<string, unknown>;
  /** res:// path to compiled CommonJS (see compileScriptWith). */
  scripts: Record<string, string>;
  /** res:// path to resource file JSON (SpriteFrames). Optional: older exports have none. */
  resources?: Record<string, unknown>;
  /** res:// path of each sound to its length in seconds (null: unknown, e.g. MP3). */
  audio?: Record<string, number | null>;
}

export function isGameManifest(v: unknown): v is GameManifest {
  const m = v as Partial<GameManifest> | null;
  return !!m && m.format === "loom.game" && typeof m.scenes === "object" && typeof m.scripts === "object";
}

/**
 * Loads a manifest into a script host (an EditorSession's `host`, or a bare one for the exported player): settings, scenes, then scripts (in passes, so scripts that
 * import each other load in order). Returns the problems found; an empty list means it loaded cleanly.
 */
export function loadGameManifest(host: ScriptHost, manifest: GameManifest): string[] {
  if (manifest.version !== 1) return [`game.json is format version ${String(manifest.version)}, but this player reads version 1. Re-export the game.`];
  const problems: string[] = [];
  host.setProject(manifest.project);
  for (const [p, file] of Object.entries(manifest.scenes)) {
    try {
      host.scenes.set(p, parseSceneFile(file, p));
    } catch (e) {
      problems.push(`${p}: ${(e as Error).message}`);
    }
  }
  for (const [p, file] of Object.entries(manifest.resources ?? {})) {
    try {
      host.resources.setSpriteFrames(p, file);
    } catch (e) {
      problems.push(`${p}: ${(e as Error).message}`);
    }
  }
  for (const [p, len] of Object.entries(manifest.audio ?? {})) host.resources.setAudioLength(p, len);
  let pending = Object.keys(manifest.scripts).sort();
  const errors = new Map<string, string>();
  for (let pass = 0; pass < 5 && pending.length; pass++) {
    const next: string[] = [];
    for (const p of pending) {
      try {
        host.loadScript(p, manifest.scripts[p]!);
        errors.delete(p);
      } catch (e) {
        errors.set(p, (e as Error).message);
        next.push(p);
      }
    }
    if (next.length === pending.length) break;
    pending = next;
  }
  for (const [p, m] of errors) problems.push(`${p}: ${m}`);
  const main = host.project.mainScene;
  if (!main) problems.push("The project has no main scene (set mainScene in loom.project.json), so there's nothing to run.");
  else if (!host.scenes.has(main)) problems.push(`The main scene ${main} isn't in the export.`);
  return problems;
}

/** Project files that aren't game content (scripts ship compiled in game.json, scenes and SpriteFrames too). */
const NOT_ASSETS = [/\.ts$/, /\.md$/, /(^|\/)tsconfig\.json$/, /(^|\/)package\.json$/, /\.scene\.json$/, /\.frames\.json$/, /^loom\.project\.json$/];

/** Whether a project file (path relative to res://) is copied into an export's res/ folder. */
export function isExportedAsset(relPath: string): boolean {
  return !NOT_ASSETS.some((r) => r.test(relPath));
}
