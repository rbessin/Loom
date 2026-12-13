import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Project } from "./project";

/** Where @loom/runtime's types live: generated .d.ts next to the bundle, or the runtime sources in the repo. */
function runtimeTypesEntry(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.join(here, "types", "runtime", "index.d.ts"), path.join(here, "..", "..", "runtime", "src", "index.ts")];
  return candidates.find((c) => existsSync(c)) ?? null;
}

/**
 * Type-checks project scripts against the engine API with the TypeScript language service.
 * Deliberately lenient (no strict null checks, implicit any allowed): it exists to catch misspelled
 * members, wrong argument types and missing imports before the game runs, not to enforce style.
 */
export class ScriptTypeChecker {
  private readonly versions = new Map<string, number>();
  private readonly service: ts.LanguageService | null;
  private readonly options: ts.CompilerOptions;
  private readonly entry: string | null;

  constructor(private readonly project: Project) {
    const entry = runtimeTypesEntry();
    this.entry = entry;
    this.options = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.es2023.d.ts", "lib.esnext.decorators.d.ts"],
      strict: false,
      noImplicitAny: false,
      useDefineForClassFields: true,
      experimentalDecorators: false,
      noEmit: true,
      skipLibCheck: true,
      allowImportingTsExtensions: true,
      types: [],
      paths: entry ? { "@loom/runtime": [entry] } : {},
    };
    if (!entry) {
      this.service = null;
      return;
    }
    const host: ts.LanguageServiceHost = {
      getCompilationSettings: () => this.options,
      getScriptFileNames: () => this.scriptFiles(),
      getScriptVersion: (f) => String(this.versions.get(path.normalize(f)) ?? 0),
      getScriptSnapshot: (f) => (existsSync(f) ? ts.ScriptSnapshot.fromString(readFileSync(f, "utf8")) : undefined),
      getCurrentDirectory: () => this.project.root,
      getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
      fileExists: (f) => existsSync(f),
      readFile: (f) => (existsSync(f) ? readFileSync(f, "utf8") : undefined),
      readDirectory: ts.sys.readDirectory,
      directoryExists: ts.sys.directoryExists,
      getDirectories: ts.sys.getDirectories,
    };
    this.service = ts.createLanguageService(host, ts.createDocumentRegistry());
  }

  get available(): boolean {
    return this.service !== null;
  }

  private scriptFiles(): string[] {
    return [...(this.entry ? [this.entry] : []), ...this.projectScripts()];
  }

  private projectScripts(): string[] {
    return this.project
      .list("res://", true)
      .map((f) => f.path)
      .filter((p) => p.endsWith(".ts") && !p.endsWith(".d.ts"))
      .map((p) => this.project.toFs(p));
  }

  /** Call after a script file changed on disk. */
  touch(resPath: string): void {
    const f = path.normalize(this.project.toFs(resPath));
    this.versions.set(f, (this.versions.get(f) ?? 0) + 1);
  }

  /** Type errors in one script, formatted like compile errors (res://path:line:col: message). */
  check(resPath: string): string[] {
    if (!this.service) return [];
    const file = this.project.toFs(resPath);
    const diags = [...this.service.getSyntacticDiagnostics(file), ...this.service.getSemanticDiagnostics(file)];
    return diags.map((d) => {
      const msg = ts.flattenDiagnosticMessageText(d.messageText, "\n  ");
      if (!d.file || d.start === undefined) return `${resPath}: ${msg}`;
      const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
      const lineText = d.file.text.split(/\r?\n/)[line] ?? "";
      return `${resPath}:${line + 1}:${character + 1}: ${msg}\n  ${lineText}\n  ${" ".repeat(character)}^`;
    });
  }

  /** Public methods and getters a built-in type declares (from the engine's types), for list_node_types. */
  describeApi(typeName: string): string | null {
    const program = this.service?.getProgram();
    if (!program || !this.entry) return null;
    const checker = program.getTypeChecker();
    const runtimeDir = path.dirname(this.entry);
    let cls: ts.ClassDeclaration | undefined;
    for (const sf of program.getSourceFiles()) {
      if (!path.normalize(sf.fileName).startsWith(path.normalize(runtimeDir))) continue;
      ts.forEachChild(sf, (n) => {
        if (!cls && ts.isClassDeclaration(n) && n.name?.text === typeName) cls = n;
      });
      if (cls) break;
    }
    if (!cls) return null;
    const hooks = new Set(["enterTree", "exitTree", "ready", "process", "physicsProcess", "input", "unhandledInput"]);
    const hidden = (m: ts.ClassElement) =>
      !m.name ||
      !ts.isIdentifier(m.name) ||
      m.name.text.startsWith("_") ||
      hooks.has(m.name.text) ||
      (ts.getCombinedModifierFlags(m as ts.Declaration) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected | ts.ModifierFlags.Static)) !== 0 ||
      ts.getJSDocTags(m).some((t) => t.tagName.text === "internal");
    const lines: string[] = [];
    for (const m of cls.members) {
      if (hidden(m)) continue;
      const name = (m.name as ts.Identifier).text;
      const sym = checker.getSymbolAtLocation(m.name!);
      const doc = sym ? ts.displayPartsToString(sym.getDocumentationComment(checker)).split("\n")[0] : "";
      let sig: string | null = null;
      if (ts.isMethodDeclaration(m)) {
        const s = checker.getSignatureFromDeclaration(m);
        if (s) sig = `${name}${checker.signatureToString(s)}`;
      } else if (ts.isGetAccessorDeclaration(m)) {
        const hasSetter = cls.members.some((o) => ts.isSetAccessorDeclaration(o) && ts.isIdentifier(o.name) && o.name.text === name);
        sig = `${name}: ${checker.typeToString(checker.getTypeAtLocation(m))}${hasSetter ? "" : " (read-only)"}`;
      }
      if (sig) lines.push(`    ${sig}${doc ? `  // ${doc.replace(/\.$/, "")}` : ""}`);
    }
    const base = cls.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression.getText();
    const out = lines.length ? [`  methods:`, ...lines] : [];
    if (base) out.push(`  also has everything from ${base} (list_node_types "${base}")`);
    return out.join("\n");
  }
}
