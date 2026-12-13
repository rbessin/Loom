/** On-disk scene format (`*.scene.json`). See docs/engine-model.md §10. */
export const SCENE_FORMAT = "loom.scene";
export const SCENE_VERSION = 1;

export interface SceneNodeData {
  id: string;
  name: string;
  /** Built-in type. For instance roots, omitted (the instanced scene's root type is used). */
  type?: string;
  /** Parent id. Omitted for the scene root. */
  parent?: string;
  script?: string;
  /** res:// path of a scene to instance here. */
  instance?: string;
  groups?: string[];
  /** Non-default prop values. */
  props?: Record<string, unknown>;
  /** For instances: prop overrides keyed by path relative to the instance root ("." = the root). */
  overrides?: Record<string, Record<string, unknown>>;
}

export interface ConnectionData {
  /** Emitter node id. */
  from: string;
  signal: string;
  /** Target node id. */
  to: string;
  method: string;
  flags?: { oneShot?: boolean; deferred?: boolean };
}

export interface SceneFile {
  format: typeof SCENE_FORMAT;
  version: number;
  nodes: SceneNodeData[];
  connections: ConnectionData[];
}

/**
 * JSON with sorted object keys and 2-space indentation, ending in a newline (clean git diffs).
 * Short arrays of numbers/strings (vectors, input bindings, groups) stay on one line.
 */
export function stableStringify(value: unknown): string {
  return format(sortKeys(value), "") + "\n";
}

function format(v: unknown, indent: string): string {
  if (Array.isArray(v)) {
    if (v.length === 0) return "[]";
    const flat = v.every((x) => x === null || typeof x !== "object");
    if (flat) {
      const one = `[${v.map((x) => JSON.stringify(x)).join(", ")}]`;
      if (one.length <= 80) return one;
    }
    const inner = indent + "  ";
    return `[\n${v.map((x) => inner + format(x, inner)).join(",\n")}\n${indent}]`;
  }
  if (v && typeof v === "object") {
    const keys = Object.keys(v);
    if (keys.length === 0) return "{}";
    const inner = indent + "  ";
    return `{\n${keys.map((k) => `${inner}${JSON.stringify(k)}: ${format((v as Record<string, unknown>)[k], inner)}`).join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(v);
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) out[k] = sortKeys((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

type Migration = (file: Record<string, unknown>) => Record<string, unknown>;

/** Migrations from version N to N+1, keyed by N. */
const MIGRATIONS: Record<number, Migration> = {};

/** Validates the envelope and upgrades older versions. Throws with a clear message on bad input. */
export function parseSceneFile(input: string | unknown, where = "scene"): SceneFile {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (e) {
      throw new Error(`${where} is not valid JSON: ${(e as Error).message}`);
    }
  }
  if (!raw || typeof raw !== "object") throw new Error(`${where} must be a JSON object.`);
  let file = raw as Record<string, unknown>;
  if (file.format !== SCENE_FORMAT) {
    throw new Error(`${where} is not a Loom scene (expected "format": "${SCENE_FORMAT}", got ${JSON.stringify(file.format)}).`);
  }
  let version = typeof file.version === "number" ? file.version : 0;
  if (version > SCENE_VERSION) {
    throw new Error(`${where} uses scene format version ${version}, but this engine only understands up to ${SCENE_VERSION}. Update Loom.`);
  }
  while (version < SCENE_VERSION) {
    const m = MIGRATIONS[version];
    if (!m) throw new Error(`${where}: no migration from scene format version ${version}.`);
    file = m(file);
    version++;
    file.version = version;
  }
  if (!Array.isArray(file.nodes) || file.nodes.length === 0) throw new Error(`${where} has no nodes.`);
  if (file.connections !== undefined && !Array.isArray(file.connections)) {
    throw new Error(`${where}: "connections" must be an array.`);
  }
  for (const [i, n] of (file.nodes as unknown[]).entries()) {
    const node = n as Partial<SceneNodeData>;
    if (!node || typeof node !== "object" || typeof node.id !== "string" || typeof node.name !== "string") {
      throw new Error(`${where}: nodes[${i}] needs string "id" and "name".`);
    }
    if (!node.type && !node.instance) throw new Error(`${where}: node "${node.name}" needs a "type" or an "instance".`);
    if (i > 0 && typeof node.parent !== "string") throw new Error(`${where}: node "${node.name}" needs a "parent" id (only the first node is the root).`);
  }
  return { format: SCENE_FORMAT, version: SCENE_VERSION, nodes: file.nodes as SceneNodeData[], connections: (file.connections as ConnectionData[]) ?? [] };
}
