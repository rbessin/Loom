import {
  Area2D,
  CharacterBody2D,
  CollisionShape2D,
  diffProps,
  Node2D,
  RigidBody2D,
  type ConnectionData,
  type Node,
  type NodeRegistry,
  type NodeTypeInfo,
  type PropDef,
} from "@loom/runtime";

function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

function fmtJson(v: unknown): string {
  if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "number")) return `(${v.map((x) => fmtNum(x as number)).join(",")})`;
  if (typeof v === "number") return fmtNum(v);
  if (typeof v === "string") return v.startsWith("res://") || v.startsWith("#") ? v : JSON.stringify(v);
  return JSON.stringify(v);
}

/** One-line summary of the interesting props of a node. */
export function summarizeNode(node: Node, registry: NodeRegistry, maxLen = 200): string {
  const parts: string[] = [];
  if (node instanceof CollisionShape2D) {
    parts.push(
      node.shape === "rectangle"
        ? `rect ${fmtNum(node.size.x)}x${fmtNum(node.size.y)}`
        : node.shape === "circle"
          ? `circle r=${fmtNum(node.radius)}`
          : `capsule r=${fmtNum(node.radius)} h=${fmtNum(node.height)}`,
    );
  }
  const diff = diffProps(node, registry);
  const skip = new Set(node instanceof CollisionShape2D ? ["shape", "size", "radius", "height"] : []);
  const alias: Record<string, string> = { position: "pos" };
  for (const [k, v] of Object.entries(diff)) {
    if (skip.has(k)) continue;
    parts.push(`${alias[k] ?? k}=${fmtJson(v)}`);
  }
  let s = parts.join(" ");
  if (s.length > maxLen) s = s.slice(0, maxLen - 1) + "…";
  return s;
}

export interface TreeFormatOptions {
  depth?: number;
  connections?: ConnectionData[];
  /** Include live state (velocity, floor) for running games. */
  live?: boolean;
}

/** Compact indented text dump of a subtree, designed to be read by agents. */
export function formatTree(root: Node, registry: NodeRegistry, opts: TreeFormatOptions = {}): string {
  const lines: string[] = [];
  const maxDepth = opts.depth ?? Infinity;
  const visit = (n: Node, depth: number, isRoot: boolean) => {
    const indent = "  ".repeat(depth);
    const label = isRoot ? n.getPath() : n.name;
    const typeLabel = n._instanceOf ? `instance ${n._instanceOf}` : n.scriptPath ? `${n.nativeTypeName}` : n.typeName;
    const bits: string[] = [];
    if (n.scriptPath && !n._instanceOf) bits.push(`script=${n.scriptPath}`);
    const sum = summarizeNode(n, registry);
    if (sum) bits.push(sum);
    const groups = n.getGroups();
    if (groups.length) bits.push(`groups=[${groups.join(",")}]`);
    if (opts.live) bits.push(...liveState(n));
    lines.push(`${indent}${label} (${typeLabel})${bits.length ? " " + bits.join(" ") : ""}`);
    if (n._instanceOf && !isRoot) return;
    if (depth >= maxDepth) {
      if (n.getChildCount()) lines.push(`${indent}  … ${n.getChildCount()} children (increase depth to see)`);
      return;
    }
    for (const c of n.getChildren()) visit(c, depth + 1, false);
  };
  visit(root, 0, true);
  const conns = opts.connections ?? [];
  if (conns.length) {
    const tree = root.isInsideTree() ? root.getTree() : null;
    const name = (id: string) => {
      const n = tree?.getNodeById(id);
      return n ? n.getPath() : `#${id}`;
    };
    lines.push("connections:");
    for (const c of conns) lines.push(`  ${name(c.from)}.${c.signal} -> ${name(c.to)}.${c.method}`);
  }
  return lines.join("\n");
}

function liveState(n: Node): string[] {
  const out: string[] = [];
  if (n instanceof Node2D && !(n instanceof CollisionShape2D)) {
    const g = n.globalPosition;
    if (n.getParent() instanceof Node2D && !g.isEqualApprox(n.position)) out.push(`global=(${fmtNum(g.x)},${fmtNum(g.y)})`);
  }
  if (n instanceof CharacterBody2D) {
    const flags = [n.isOnFloor() && "floor", n.isOnWall() && "wall", n.isOnCeiling() && "ceiling"].filter(Boolean);
    if (flags.length) out.push(`on=${flags.join("+")}`);
  }
  if (n instanceof RigidBody2D && n.isInsideTree()) {
    const v = n.linearVelocity;
    out.push(`vel=(${fmtNum(v.x)},${fmtNum(v.y)})`);
  }
  if (n instanceof Area2D && n.isInsideTree()) {
    const o = n.getOverlappingBodies().map((b) => b.name);
    if (o.length) out.push(`overlapping=[${o.join(",")}]`);
  }
  return out;
}

export function describePropDef(p: PropDef): string {
  const hints: string[] = [];
  if (p.hints.min !== undefined) hints.push(`min ${p.hints.min}`);
  if (p.hints.max !== undefined) hints.push(`max ${p.hints.max}`);
  if (p.hints.enum) hints.push(`one of ${p.hints.enum.map((e) => JSON.stringify(e)).join("|")}`);
  if (p.hints.resource) hints.push(`${p.hints.resource} resource`);
  if (p.hints.degrees) hints.push("radians");
  const def = p.type === "vector2" || p.type === "color" ? fmtJson(encode(p)) : JSON.stringify(p.default);
  return `${p.name}: ${p.type} = ${def}${hints.length ? ` (${hints.join(", ")})` : ""}${p.hints.description ? ` — ${p.hints.description}` : ""}`;
}

function encode(p: PropDef): unknown {
  const v = p.default as { toArray?: () => number[]; toHex?: () => string };
  if (v && typeof v.toArray === "function") return v.toArray();
  if (v && typeof v.toHex === "function") return v.toHex();
  return v;
}

export function describeType(info: NodeTypeInfo, registry: NodeRegistry): string {
  const chain: string[] = [];
  for (let b = info.base; b; b = registry.has(b) ? registry.info(b).base : null) chain.push(b);
  const lines = [`${info.name}${chain.length ? ` extends ${chain.join(" > ")}` : ""}${info.abstract ? " (abstract)" : ""}`];
  if (info.description) lines.push(`  ${info.description}`);
  if (info.script) lines.push(`  script: ${info.script}`);
  lines.push("  props:");
  for (const p of info.props) lines.push(`    ${describePropDef(p)}${p.declaredBy !== info.name ? `  [${p.declaredBy}]` : ""}`);
  lines.push(`  signals: ${info.signals.length ? info.signals.join(", ") : "(none)"}`);
  return lines.join("\n");
}

