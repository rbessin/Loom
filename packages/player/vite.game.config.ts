import { defineConfig } from "vite";
import { standardDecorators } from "../../tools/esbuild-decorators.ts";

// The standalone player that export_web copies into exported games (dist/game/).
export default defineConfig({
  plugins: [standardDecorators()],
  base: "./",
  build: {
    outDir: "dist/game",
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: { game: "game.html" } },
  },
});
