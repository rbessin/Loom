import { defineConfig } from "vite";
import { standardDecorators } from "../../tools/esbuild-decorators.ts";

export default defineConfig({
  plugins: [standardDecorators()],
  base: "./",
  build: { outDir: "dist", emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 4000 },
  // The bridge (pnpm mcp) serves the built editor; in dev, point ?ws= at it.
  server: { port: 5174 },
});
