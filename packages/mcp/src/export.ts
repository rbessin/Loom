import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { exportGame, type ExportSummary, type ExportTarget, type PlayerFiles } from "@loom/commands";
import { compileScript, EXPORT_DIR, Project, ProjectError } from "./project";

export interface ExportResult extends ExportSummary {
  outDir: string;
}

/** A built player folder on disk (packages/player/dist/game). */
export function playerFilesIn(gameDir: string): PlayerFiles {
  return {
    list: async () => {
      if (!existsSync(path.join(gameDir, "game.html"))) {
        throw new ProjectError(
          `The standalone player isn't built (no game.html in ${gameDir}). Run pnpm build in the Loom repo first.`,
        );
      }
      return readdirSync(gameDir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => path.relative(gameDir, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
        .sort();
    },
    read: async (rel) => new Uint8Array(readFileSync(path.join(gameDir, ...rel.split("/")))),
  };
}

/** A folder on disk to export into. */
export function folderTarget(outDir: string): ExportTarget {
  return {
    clear: async () => {
      rmSync(outDir, { recursive: true, force: true });
      mkdirSync(outDir, { recursive: true });
    },
    write: async (rel, data) => {
      const to = path.join(outDir, ...rel.split("/"));
      mkdirSync(path.dirname(to), { recursive: true });
      writeFileSync(to, data);
    },
  };
}

/**
 * Exports the project as a static web game into `outDir` (default <project>/export/web) with the
 * shared pipeline (exportGame). Refuses an output folder inside the project's own files.
 */
export async function exportWeb(project: Project, gameDir: string, outDirIn?: string): Promise<ExportResult> {
  const outDir = path.resolve(outDirIn ?? path.join(project.root, EXPORT_DIR, "web"));
  const rel = path.relative(project.root, outDir);
  if (
    rel === "" ||
    (!rel.startsWith("..") && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== EXPORT_DIR)
  ) {
    throw new ProjectError(
      `Export into ${EXPORT_DIR}/ or outside the project, not into the project's own files (got ${outDir}).`,
    );
  }
  const compile = async (p: string, source: string) => (await compileScript(p, source)).code;
  const summary = await exportGame(
    project.asProjectFs(),
    compile,
    playerFilesIn(gameDir),
    folderTarget(outDir),
  );
  return { outDir, ...summary };
}
