import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseSceneFile, parseSpriteFrames } from "@loom/runtime";
import { isExportedAsset, type GameManifest } from "@loom/commands";
import { compileScript, EXPORT_DIR, Project, ProjectError } from "./project";

export interface ExportResult {
  outDir: string;
  scenes: number;
  scripts: number;
  assets: number;
  bytes: number;
}


/**
 * Exports the project as a static web game: the standalone player, game.json (settings, scenes,
 * precompiled scripts) and asset files under res/. The folder runs on any static host.
 * Refuses to export when a script doesn't compile or the main scene is missing.
 */
export async function exportWeb(project: Project, gameDir: string, outDirIn?: string): Promise<ExportResult> {
  if (!existsSync(path.join(gameDir, "game.html"))) {
    throw new ProjectError(`The standalone player isn't built (no game.html in ${gameDir}). Run pnpm build in the Loom repo first.`);
  }
  const outDir = path.resolve(outDirIn ?? path.join(project.root, EXPORT_DIR, "web"));
  const rel = path.relative(project.root, outDir);
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== EXPORT_DIR)) {
    throw new ProjectError(`Export into ${EXPORT_DIR}/ or outside the project, not into the project's own files (got ${outDir}).`);
  }
  const config = project.readConfig();
  const main = config.mainScene;
  if (!main) throw new ProjectError(`The project has no main scene. Set "mainScene" in loom.project.json, or create one with new_scene and main: true, then export again.`);
  if (!project.exists(main)) throw new ProjectError(`The main scene ${main} doesn't exist. Point mainScene at one of: ${project.scenes().join(", ") || "(no scenes)"}.`);

  const scenes: Record<string, unknown> = {};
  for (const p of project.scenes()) scenes[p] = parseSceneFile(project.read(p), p);
  const resources: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const p of project.resourceFiles()) {
    try {
      resources[p] = parseSpriteFrames(project.read(p), p).file;
    } catch (e) {
      errors.push(`${p}: ${(e as Error).message}`);
    }
  }
  if (errors.length) throw new ProjectError(`Can't export because resource files are invalid:\n${errors.join("\n")}`);
  const scripts: Record<string, string> = {};
  for (const p of project.scripts()) {
    try {
      scripts[p] = (await compileScript(p, project.read(p))).code;
    } catch (e) {
      errors.push(`${p}: ${(e as Error).message}`);
    }
  }
  if (errors.length) throw new ProjectError(`Can't export because scripts don't compile:\n${errors.join("\n")}`);

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  // Player: game.html becomes index.html; its chunks and the physics wasm come along.
  for (const ent of readdirSync(gameDir, { withFileTypes: true })) {
    const to = path.join(outDir, ent.name === "game.html" ? "index.html" : ent.name);
    cpSync(path.join(gameDir, ent.name), to, { recursive: true });
  }

  let assets = 0;
  let bytes = 0;
  for (const f of project.list()) {
    const p = f.path.slice("res://".length);
    if (!isExportedAsset(p)) continue;
    cpSync(project.toFs(f.path), path.join(outDir, "res", ...p.split("/")));
    assets++;
    bytes += f.size;
  }

  const manifest: GameManifest = { format: "loom.game", version: 1, project: config, scenes, scripts, resources, audio: project.audioLengths() };
  const json = JSON.stringify(manifest);
  writeFileSync(path.join(outDir, "game.json"), json);
  bytes += json.length;
  return { outDir, scenes: Object.keys(scenes).length, scripts: Object.keys(scripts).length, assets, bytes };
}
