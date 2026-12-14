import { cpSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import { standardDecorators } from "../../tools/esbuild-decorators.ts";

/**
 * Bundles the standalone game player (built by @loom/player) into dist/player-game/ with a
 * files.json list, so the editor can export web games from a local folder without the bridge.
 */
function bundleGamePlayer(): Plugin {
  return {
    name: "loom-bundle-game-player",
    apply: "build",
    closeBundle() {
      const from = path.resolve(import.meta.dirname, "../player/dist/game");
      const to = path.resolve(import.meta.dirname, "dist/player-game");
      if (!existsSync(path.join(from, "game.html"))) {
        this.warn(`No standalone player in ${from}; build @loom/player first or folder-mode export won't work.`);
        return;
      }
      cpSync(from, to, { recursive: true });
      const files = readdirSync(to, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => path.relative(to, path.join(e.parentPath, e.name)).split(path.sep).join("/"));
      writeFileSync(path.join(to, "files.json"), JSON.stringify(files.sort()));
    },
  };
}

export default defineConfig({
  plugins: [standardDecorators(), bundleGamePlayer()],
  base: "./",
  build: { outDir: "dist", emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 6000 },
  // The bridge (pnpm mcp) serves the built editor; in dev, point ?ws= at it.
  server: { port: 5174 },
});
