import { Color } from "../math/Color";
import { Vector2 } from "../math/Vector2";
import { LoomError } from "./errors";

// TC39 decorator metadata needs Symbol.metadata; Node 22 and current browsers don't ship it yet.
(Symbol as { metadata?: symbol }).metadata ??= Symbol.for("Symbol.metadata");

export type PropType = "float" | "int" | "bool" | "string" | "vector2" | "color" | "resource" | "enum";

export type ResourceKind = "Texture" | "SpriteFrames" | "Scene" | "Audio" | "Font" | "Any";

export interface PropHints {
  /** Override the inferred type (only "int" is useful in practice: numbers default to "float"). */
  type?: PropType;
  min?: number;
  max?: number;
  step?: number;
  /** Allowed values for a string prop. Makes it an "enum" prop. */
  enum?: readonly string[];
  /** Makes a string prop a resource path (`res://...`). */
  resource?: ResourceKind;
  /** Inspector shows this angle (radians) in degrees. */
  degrees?: boolean;
  multiline?: boolean;
  description?: string;
}

export interface PropDef {
  name: string;
  type: PropType;
  default: unknown;
  hints: PropHints;
  /** Name of the class that declared it. */
  declaredBy: string;
}

const PROPS_KEY = "loom:props";

interface PropDecl {
  name: string;
  hints: PropHints;
}

type FieldDecoratorContext = ClassFieldDecoratorContext<unknown, unknown>;

function record(ctx: FieldDecoratorContext, hints: PropHints): void {
  if (ctx.kind !== "field") {
    throw new LoomError(`@prop can only decorate class fields; "${String(ctx.name)}" is a ${ctx.kind}.`);
  }
  if (ctx.private || ctx.static) {
    throw new LoomError(`@prop can't decorate private or static fields ("${String(ctx.name)}").`);
  }
  const md = ctx.metadata as Record<string, unknown>;
  if (!Object.hasOwn(md, PROPS_KEY)) md[PROPS_KEY] = [];
  (md[PROPS_KEY] as PropDecl[]).push({ name: String(ctx.name), hints });
}

/**
 * Declares a prop: part of a node's configuration (as opposed to runtime state).
 * Props are saved in scene files, can be overridden per instance, appear in the node type's
 * schema (editor inspector, MCP `list_node_types`) and survive hot reload.
 *
 *   @prop speed = 200;
 *   @prop({ min: 0, max: 2000 }) jumpVelocity = 400;
 *   @prop({ resource: "Texture" }) texture: string | null = null;
 */
export function prop(value: undefined, ctx: FieldDecoratorContext): void;
export function prop(hints: PropHints): (value: undefined, ctx: FieldDecoratorContext) => void;
export function prop(
  a: PropHints | undefined,
  ctx?: FieldDecoratorContext,
): void | ((value: undefined, ctx: FieldDecoratorContext) => void) {
  if (ctx) {
    record(ctx, {});
    return;
  }
  const hints = a ?? {};
  return (_v: undefined, c: FieldDecoratorContext) => record(c, hints);
}

/** Prop declarations for a class, base classes first. Defaults/types are resolved by the registry. */
export function getPropDecls(ctor: abstract new (...args: never[]) => unknown): { decl: PropDecl; owner: string }[] {
  const chain: (abstract new (...args: never[]) => unknown)[] = [];
  for (let c: unknown = ctor; typeof c === "function" && c !== Function.prototype; c = Object.getPrototypeOf(c)) {
    chain.unshift(c as abstract new (...args: never[]) => unknown);
  }
  const out: { decl: PropDecl; owner: string }[] = [];
  const seen = new Map<string, number>();
  for (const c of chain) {
    // A class without decorators inherits its parent's metadata object through the static prototype chain.
    if (!Object.hasOwn(c, Symbol.metadata!)) continue;
    const md = (c as unknown as Record<symbol, Record<string, unknown> | undefined>)[Symbol.metadata!];
    if (!md || !Object.hasOwn(md, PROPS_KEY)) continue;
    // Built-in types carry their name in a static typeName (class names get minified in bundles).
    const ownerName = Object.hasOwn(c, "typeName") ? String((c as unknown as { typeName: string }).typeName) : c.name;
    for (const decl of md[PROPS_KEY] as PropDecl[]) {
      const existing = seen.get(decl.name);
      if (existing !== undefined) out[existing] = { decl, owner: ownerName };
      else {
        seen.set(decl.name, out.length);
        out.push({ decl, owner: ownerName });
      }
    }
  }
  return out;
}

export function inferPropType(name: string, value: unknown, hints: PropHints, owner: string): PropType {
  if (hints.type) return hints.type;
  if (hints.enum) return "enum";
  if (hints.resource) return "resource";
  if (typeof value === "number") return "float";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "string") return "string";
  if (value instanceof Vector2) return "vector2";
  if (value instanceof Color) return "color";
  throw new LoomError(
    `Can't infer the type of prop "${name}" on ${owner} from its default value (${describeValue(value)}). ` +
      `Give it a default of type number, boolean, string, Vector2 or Color, or add a hint such as @prop({ resource: "Texture" }).`,
  );
}

export function describeValue(v: unknown): string {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (v instanceof Vector2) return `Vector2${v.toString()}`;
  if (v instanceof Color) return `Color(${v.toHex()})`;
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Converts a runtime prop value to its JSON form for scene files and tool output. */
export function encodePropValue(def: PropDef, value: unknown): unknown {
  switch (def.type) {
    case "vector2": {
      const v = value as Vector2;
      return [round6(v.x), round6(v.y)];
    }
    case "color":
      return (value as Color).toHex();
    case "float":
      return round6(value as number);
    default:
      return value;
  }
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

const TYPE_HELP: Record<PropType, string> = {
  float: "a number",
  int: "an integer",
  bool: "true or false",
  string: "a string",
  vector2: "[x, y] or {\"x\": number, \"y\": number}",
  color: '"#rrggbb", "#rrggbbaa" or a name like "red"',
  resource: 'a "res://..." path or null',
  enum: "one of the allowed values",
};

/**
 * Converts JSON (from a scene file or an MCP call) to a runtime value, validating it against the prop's
 * type and hints. `where` is used in error messages, e.g. `/Level/Player.speed`.
 */
export function decodePropValue(def: PropDef, json: unknown, where: string): unknown {
  const fail = (extra = ""): never => {
    throw new LoomError(
      `Invalid value ${JSON.stringify(json)} for ${where} (${def.type}). Expected ${TYPE_HELP[def.type]}${extra}.`,
    );
  };
  switch (def.type) {
    case "float":
    case "int": {
      if (typeof json !== "number" || !Number.isFinite(json)) return fail();
      if (def.type === "int" && !Number.isInteger(json)) return fail();
      if (def.hints.min !== undefined && json < def.hints.min) return fail(` >= ${def.hints.min}`);
      if (def.hints.max !== undefined && json > def.hints.max) return fail(` <= ${def.hints.max}`);
      return json;
    }
    case "bool":
      return typeof json === "boolean" ? json : fail();
    case "string":
      return typeof json === "string" ? json : fail();
    case "enum": {
      const allowed = def.hints.enum ?? [];
      return typeof json === "string" && allowed.includes(json) ? json : fail(`: ${allowed.map((a) => JSON.stringify(a)).join(", ")}`);
    }
    case "resource":
      if (json === null) return null;
      if (typeof json !== "string" || !json.startsWith("res://")) return fail();
      return json;
    case "vector2": {
      if (Array.isArray(json) && json.length === 2 && json.every((n) => typeof n === "number" && Number.isFinite(n))) {
        return new Vector2(json[0] as number, json[1] as number);
      }
      if (json && typeof json === "object" && "x" in json && "y" in json) {
        const o = json as { x: unknown; y: unknown };
        if (typeof o.x === "number" && typeof o.y === "number") return new Vector2(o.x, o.y);
      }
      return fail();
    }
    case "color": {
      if (typeof json === "string") {
        const c = Color.parse(json);
        if (c) return c;
      }
      if (Array.isArray(json) && (json.length === 3 || json.length === 4) && json.every((n) => typeof n === "number")) {
        return new Color(json[0] as number, json[1] as number, json[2] as number, (json[3] as number | undefined) ?? 1);
      }
      return fail();
    }
  }
}

/** Deep-enough equality for prop values (used to store only non-default props). */
export function propValuesEqual(def: PropDef, a: unknown, b: unknown): boolean {
  return JSON.stringify(encodePropValue(def, a)) === JSON.stringify(encodePropValue(def, b));
}

/** Copy a prop value so instances never share mutable Vector2/Color objects. */
export function clonePropValue(value: unknown): unknown {
  if (value instanceof Vector2 || value instanceof Color) return value.clone();
  return value;
}
