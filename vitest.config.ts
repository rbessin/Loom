import { defineConfig } from "vitest/config";
import { standardDecorators } from "./tools/esbuild-decorators.ts";
export default defineConfig({
  plugins: [standardDecorators()],
  test: { include: ["packages/*/src/**/*.test.ts", "examples/*/test/**/*.test.ts"] },
});
