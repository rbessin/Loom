import { transform } from "esbuild";
import type { Plugin } from "vite";

/**
 * Vite 8 (Oxc) only lowers legacy decorators. Loom uses TC39 standard decorators (`@prop`),
 * so TS files that contain a decorator are pre-transformed with esbuild.
 */
export function standardDecorators(): Plugin {
  return {
    name: "loom:standard-decorators",
    enforce: "pre",
    async transform(code, id) {
      if (!/\.[cm]?tsx?$/.test(id) || id.includes("node_modules") || !/(^|[\s{;(])@[A-Za-z_$]/m.test(code)) return null;
      const out = await transform(code, {
        loader: id.endsWith("x") ? "tsx" : "ts",
        target: "es2022",
        sourcemap: true,
        sourcefile: id,
        tsconfigRaw: { compilerOptions: { useDefineForClassFields: true, verbatimModuleSyntax: true } },
      });
      return { code: out.code, map: out.map };
    },
  };
}
