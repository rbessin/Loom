import { execFileSync } from "node:child_process";
import process from "node:process";
import { createRequire } from "node:module";
import { build } from "esbuild";

// Engine API types for type-checking project scripts (see src/typecheck.ts).
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
execFileSync(process.execPath, [tsc, "-p", "../runtime/tsconfig.json", "--declaration", "--emitDeclarationOnly", "--sourceMap", "false", "--outDir", "dist/types/runtime"], { stdio: "inherit" });

// cli.js runs the MCP server; index.js is the library (the desktop app embeds the Bridge);
// headless-worker.js is the headless engine's worker thread (it must sit next to the other two).
await build({
  entryPoints: { cli: "src/cli.ts", index: "src/index.ts", "headless-worker": "src/headless-worker.ts" },
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: true,
  external: ["esbuild", "typescript", "@resvg/resvg-js"],
  banner: {
    js: "import { createRequire as __loomCreateRequire } from 'node:module'; const require = __loomCreateRequire(import.meta.url);",
  },
  logLevel: "info",
});
