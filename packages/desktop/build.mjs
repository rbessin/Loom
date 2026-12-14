import { build } from "esbuild";

// The main process. The bridge comes prebuilt from @loom/mcp (pnpm build builds it first).
await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/main.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  external: ["electron", "@loom/mcp/dist"],
  logLevel: "info",
});
