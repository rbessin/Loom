/**
 * How scripts are compiled, shared by the bridge (esbuild in Node) and the browser editor
 * (esbuild-wasm), so a script behaves the same wherever it was compiled.
 */

/** The subset of esbuild's `transform` API scripts need (both esbuild and esbuild-wasm have it). */
export interface TransformFn {
  (source: string, options: Record<string, unknown>): Promise<{ code: string; warnings: CompileMessage[] }>;
}

export interface CompileMessage {
  text: string;
  location: { line: number; column: number; lineText: string } | null;
}

export class ScriptCompileError extends Error {
  constructor(
    message: string,
    /** First error position, 1-based (for editors). */
    readonly line: number | null = null,
    readonly column: number | null = null,
  ) {
    super(message);
  }
}

export function scriptTransformOptions(resPath: string): Record<string, unknown> {
  return {
    loader: "ts",
    format: "cjs",
    target: "es2022",
    sourcefile: resPath,
    sourcemap: "inline",
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: true, verbatimModuleSyntax: false } },
  };
}

export function formatCompileMessage(resPath: string, m: CompileMessage): string {
  if (!m.location) return `${resPath}: ${m.text}`;
  return `${resPath}:${m.location.line}:${m.location.column + 1}: ${m.text}\n  ${m.location.lineText}\n  ${" ".repeat(m.location.column)}^`;
}

/** Compiles a TypeScript script to CommonJS for loadScriptModule. Errors include line:column. */
export async function compileScriptWith(transform: TransformFn, resPath: string, source: string): Promise<{ code: string; warnings: string[] }> {
  try {
    const out = await transform(source, scriptTransformOptions(resPath));
    return { code: out.code, warnings: out.warnings.map((w) => formatCompileMessage(resPath, w)) };
  } catch (e) {
    const errors = (e as { errors?: CompileMessage[] }).errors;
    if (errors?.length) {
      const loc = errors[0]!.location;
      throw new ScriptCompileError(errors.map((m) => formatCompileMessage(resPath, m)).join("\n"), loc?.line ?? null, loc ? loc.column + 1 : null);
    }
    throw e;
  }
}
