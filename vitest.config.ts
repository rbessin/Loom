import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { standardDecorators } from "./tools/esbuild-decorators.ts";
export default defineConfig({
  plugins: [standardDecorators()],
  // The bench imports the built bridge (@loom/mcp/dist) at run time; tests use the sources instead.
  resolve: { alias: { "@loom/mcp/dist": fileURLToPath(new URL("./packages/mcp/src/index.ts", import.meta.url)) } },
  test: { include: ["packages/*/src/**/*.test.ts", "examples/*/test/**/*.test.ts", "bench/src/**/*.test.ts"] },
});
