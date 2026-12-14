import path from "node:path";
import ts from "typescript";

/**
 * Reads the engine's public API (method and property signatures, doc comments) from its TypeScript
 * sources or declarations. Shared by `list_node_types` (via ScriptTypeChecker) and the generated
 * reference in docs/reference, so both always show the same signatures.
 */

export interface ApiMember {
  name: string;
  kind: "method" | "property";
  /** `moveAndSlide(): boolean` or `globalPosition: Vector2`. */
  signature: string;
  /** Full doc comment (may span lines), or "". */
  doc: string;
  readOnly: boolean;
  isStatic: boolean;
}

/** Drops `import("...").` qualifiers TypeScript adds for types the declaring file doesn't import by name. */
export function cleanType(s: string): string {
  return s.replace(/import\("[^"]*"\)\./g, "");
}

const LIFECYCLE_HOOKS = new Set(["enterTree", "exitTree", "ready", "process", "physicsProcess", "input", "unhandledInput"]);

function isHidden(m: ts.ClassElement, includeStatic: boolean): boolean {
  if (!m.name || !ts.isIdentifier(m.name)) return true;
  const name = m.name.text;
  const flags = ts.getCombinedModifierFlags(m as ts.Declaration);
  if (name.startsWith("_") || LIFECYCLE_HOOKS.has(name)) return true;
  if (name === "typeName" && flags & ts.ModifierFlags.Static) return true;
  if (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) return true;
  if (!includeStatic && flags & ts.ModifierFlags.Static) return true;
  return ts.getJSDocTags(m).some((t) => t.tagName.text === "internal");
}

function docOf(checker: ts.TypeChecker, node: ts.Node): string {
  const sym = checker.getSymbolAtLocation((node as ts.NamedDeclaration).name ?? node);
  return sym ? ts.displayPartsToString(sym.getDocumentationComment(checker)).trim() : "";
}

/** Finds an exported class declaration by name in the files under `dir`. */
export function findClass(program: ts.Program, dir: string, name: string): ts.ClassDeclaration | undefined {
  const root = path.normalize(dir);
  for (const sf of program.getSourceFiles()) {
    if (!path.normalize(sf.fileName).startsWith(root)) continue;
    for (const n of sf.statements) if (ts.isClassDeclaration(n) && n.name?.text === name) return n;
  }
  return undefined;
}

/** The name of the class `cls` extends, or null. */
export function baseClassName(cls: ts.ClassDeclaration): string | null {
  return cls.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression.getText() ?? null;
}

/**
 * Public members a class declares itself (not inherited): methods, getters (with setter = writable)
 * and, with `fields`, plain fields. Lifecycle hooks, `_internal` members and `@internal` ones are left out.
 */
export function classMembers(
  checker: ts.TypeChecker,
  cls: ts.ClassDeclaration,
  options: { fields?: boolean; statics?: boolean } = {},
): ApiMember[] {
  const out: ApiMember[] = [];
  const seen = new Set<string>();
  for (const m of cls.members) {
    if (isHidden(m, options.statics ?? false)) continue;
    const name = (m.name as ts.Identifier).text;
    const isStatic = (ts.getCombinedModifierFlags(m as ts.Declaration) & ts.ModifierFlags.Static) !== 0;
    const key = `${isStatic ? "static " : ""}${name}`;
    const doc = docOf(checker, m);
    if (ts.isMethodDeclaration(m)) {
      // Overloads: document the implementation once (or the first overload signature).
      if (seen.has(key)) continue;
      const s = checker.getSignatureFromDeclaration(m);
      if (!s) continue;
      seen.add(key);
      out.push({ name, kind: "method", signature: cleanType(`${name}${checker.signatureToString(s)}`), doc, readOnly: false, isStatic });
    } else if (ts.isGetAccessorDeclaration(m)) {
      if (seen.has(key)) continue;
      seen.add(key);
      const hasSetter = cls.members.some((o) => ts.isSetAccessorDeclaration(o) && ts.isIdentifier(o.name) && o.name.text === name);
      const type = cleanType(checker.typeToString(checker.getTypeAtLocation(m)));
      out.push({ name, kind: "property", signature: `${name}: ${type}`, doc, readOnly: !hasSetter, isStatic });
    } else if (options.fields && ts.isPropertyDeclaration(m)) {
      if (seen.has(key)) continue;
      seen.add(key);
      const readOnly = (ts.getCombinedModifierFlags(m) & ts.ModifierFlags.Readonly) !== 0;
      const type = cleanType(checker.typeToString(checker.getTypeAtLocation(m), m, ts.TypeFormatFlags.NoTruncation));
      out.push({ name, kind: "property", signature: `${name}: ${type}`, doc, readOnly, isStatic });
    }
  }
  return out;
}

/** The declared type of a class field, e.g. `Signal<[body: CollisionObject2D]>` for a signal. */
export function fieldType(checker: ts.TypeChecker, cls: ts.ClassDeclaration, name: string): string | null {
  for (const m of cls.members) {
    if (ts.isPropertyDeclaration(m) && ts.isIdentifier(m.name) && m.name.text === name) {
      return cleanType(checker.typeToString(checker.getTypeAtLocation(m), m, ts.TypeFormatFlags.NoTruncation));
    }
  }
  return null;
}

/** Doc comment of a declaration found by name (class, function, variable) in `dir`. */
export function declarationDoc(checker: ts.TypeChecker, decl: ts.Declaration): string {
  return docOf(checker, decl);
}

/** One line per member, as `list_node_types` shows them. */
export function formatMembersForTool(members: ApiMember[]): string[] {
  return members.map((m) => {
    const first = m.doc.split("\n")[0]!.replace(/\.$/, "");
    const ro = m.kind === "property" && m.readOnly ? " (read-only)" : "";
    return `    ${m.signature}${ro}${first ? `  // ${first}` : ""}`;
  });
}
