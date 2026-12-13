import { didYouMean, listOrNone, LoomError } from "../core/errors";
import { Node } from "../core/Node";
import type { NodeRegistry } from "../core/NodeRegistry";
import { clonePropValue, decodePropValue, encodePropValue, propValuesEqual, type PropDef } from "../core/props";
import { newId } from "../core/ids";
import { parseSceneFile, SCENE_FORMAT, SCENE_VERSION, type ConnectionData, type SceneFile, type SceneNodeData } from "./SceneFile";

export interface SceneContext {
  registry: NodeRegistry;
  /** Returns the parsed scene file for a res:// path (for instancing). */
  loadScene: (resPath: string) => SceneFile;
  /** Edit mode: connections are returned as data instead of being connected. */
  editMode: boolean;
}

export interface InstantiateResult {
  root: Node;
  /** Connections of this scene (top level, ids as in the file). */
  connections: ConnectionData[];
  warnings: string[];
}

/** @internal Raw prop values preserved when a prop is unknown (e.g. a script failed to load). */
type WithUnknown = Node & { _unknownProps?: Record<string, unknown> };

/**
 * Builds a node tree from a scene file. In play mode, editor connections are connected live.
 * `resPath` (if this is a file) is used in messages and to detect recursive instancing.
 */
export function instantiateScene(file: SceneFile, ctx: SceneContext, resPath = "(scene)", stack: string[] = []): InstantiateResult {
  if (stack.includes(resPath)) {
    throw new LoomError(`Scene ${resPath} instances itself (via ${[...stack, resPath].join(" -> ")}). Recursive instancing isn't allowed.`);
  }
  const warnings: string[] = [];
  const byId = new Map<string, Node>();
  let root: Node | null = null;

  for (const data of file.nodes) {
    let node: Node;
    if (data.instance) {
      const sub = instantiateScene(ctx.loadScene(data.instance), ctx, data.instance, [...stack, resPath]);
      node = sub.root;
      warnings.push(...sub.warnings);
      node._instanceOf = data.instance;
      // Re-id the instance's internals so ids stay unique across multiple instances.
      for (const inner of descendants(node)) {
        inner.id = `${data.id}:${inner.id}`;
        inner._instanceOwner = node;
      }
      node.id = data.id;
      node.name = data.name;
      for (const [rel, props] of Object.entries(data.overrides ?? {})) {
        const target = rel === "." ? node : node.getNodeOrNull(rel);
        if (!target) {
          warnings.push(`${resPath}: override for "${rel}" in instance "${data.name}" ignored: ${data.instance} has no node at that path.`);
          continue;
        }
        applyProps(target, props, ctx.registry, `${resPath} ${data.name}/${rel}`, warnings);
      }
    } else {
      node = createNode(data, ctx.registry, resPath, warnings);
      node.id = data.id;
      node.name = data.name;
      applyProps(node, data.props ?? {}, ctx.registry, `${resPath} ${data.name}`, warnings);
    }
    for (const g of data.groups ?? []) node.addToGroup(g);
    if (byId.has(data.id)) throw new LoomError(`${resPath}: duplicate node id "${data.id}".`);
    byId.set(data.id, node);

    if (!root) {
      if (data.parent) throw new LoomError(`${resPath}: the first node ("${data.name}") is the root and can't have a parent.`);
      root = node;
      continue;
    }
    const parent = data.parent ? byId.get(data.parent) : undefined;
    if (!parent) {
      throw new LoomError(
        `${resPath}: node "${data.name}" has parent "${data.parent}", which isn't an earlier node in the file. Nodes must be listed parents-first.`,
      );
    }
    if (parent._instanceOf) {
      throw new LoomError(
        `${resPath}: node "${data.name}" is a child of instance "${parent.name}". Adding children to instances isn't supported yet; edit ${parent._instanceOf} instead.`,
      );
    }
    const before = node.name;
    parent.addChild(node);
    if (node.name !== before) warnings.push(`${resPath}: duplicate sibling name "${before}" renamed to "${node.name}".`);
  }

  if (!root) throw new LoomError(`${resPath} has no nodes.`);

  const connections = file.connections ?? [];
  // Instanced sub-scenes already connected their own connections in the recursive call.
  if (!ctx.editMode) for (const c of connections) connectLive(c, byId, resPath, warnings);
  return { root, connections, warnings };
}

function connectLive(c: ConnectionData, byId: Map<string, Node>, where: string, warnings: string[]): void {
  const from = byId.get(c.from);
  const to = byId.get(c.to);
  if (!from || !to) {
    warnings.push(`${where}: connection ${c.from}.${c.signal} -> ${c.to}.${c.method} skipped: node not found.`);
    return;
  }
  if (!from.hasSignal(c.signal)) {
    warnings.push(`${where}: connection skipped: ${from.getPath()} has no signal "${c.signal}".`);
    return;
  }
  from.getSignal(c.signal)._connectTarget(to, c.method, c.flags ?? {});
}

function createNode(data: SceneNodeData, registry: NodeRegistry, where: string, warnings: string[]): Node {
  const type = data.type!;
  if (data.script) {
    if (registry.hasScript(data.script)) {
      const n = registry.createScripted(data.script);
      if (n.nativeTypeName !== type && registry.has(type)) {
        warnings.push(`${where}: "${data.name}" is saved as ${type} but its script extends ${n.nativeTypeName}.`);
      }
      return n;
    }
    warnings.push(`${where}: script ${data.script} for "${data.name}" isn't loaded; using a plain ${type}. Its props are kept.`);
  }
  if (!registry.has(type)) {
    throw new LoomError(`${where}: node "${data.name}" has unknown type "${type}".${didYouMean(type, registry.typeNames())}`);
  }
  const n = registry.create(type);
  if (data.script) n._scriptPath = data.script;
  return n;
}

function applyProps(node: Node, props: Record<string, unknown>, registry: NodeRegistry, where: string, warnings: string[]): void {
  const info = registry.infoForNode(node);
  for (const [key, json] of Object.entries(props)) {
    const def = info.props.find((p) => p.name === key);
    if (!def) {
      ((node as WithUnknown)._unknownProps ??= {})[key] = json;
      if (!node._scriptPath || registry.hasScript(node._scriptPath)) {
        warnings.push(`${where}: unknown prop "${key}" on ${info.name} kept as-is.${didYouMean(key, info.props.map((p) => p.name))}`);
      }
      continue;
    }
    try {
      (node as unknown as Record<string, unknown>)[key] = decodePropValue(def, json, `${where}.${key}`);
    } catch (e) {
      warnings.push((e as Error).message);
    }
  }
}

function descendants(n: Node): Node[] {
  const out: Node[] = [];
  const visit = (x: Node) => {
    for (const c of x.getChildren()) {
      out.push(c);
      visit(c);
    }
  };
  visit(n);
  return out;
}

/** Encoded non-default props of `node` compared to `baseline` values (defaults if not given). */
export function diffProps(node: Node, registry: NodeRegistry, baseline?: Node): Record<string, unknown> {
  const info = registry.infoForNode(node);
  const out: Record<string, unknown> = {};
  const baseInfo = baseline ? registry.infoForNode(baseline) : null;
  for (const def of info.props) {
    const value = (node as unknown as Record<string, unknown>)[def.name];
    let base: unknown = def.default;
    if (baseline && baseInfo?.props.some((p) => p.name === def.name)) {
      base = (baseline as unknown as Record<string, unknown>)[def.name];
    }
    if (!propValuesEqual(def, value, base)) out[def.name] = encodePropValue(def, value);
  }
  const unknown = (node as WithUnknown)._unknownProps;
  if (unknown) for (const [k, v] of Object.entries(unknown)) if (!(k in out)) out[k] = v;
  return out;
}

/**
 * Serializes the subtree at `root` as a scene file. Instance roots are saved as references with
 * overrides; their internals are not saved. `connections` are the scene's editor connections.
 */
export function serializeScene(root: Node, ctx: SceneContext, connections: ConnectionData[] = []): SceneFile {
  const nodes: SceneNodeData[] = [];
  const included = new Set<string>();
  const visit = (node: Node, parent: Node | null) => {
    const data: SceneNodeData = { id: node.id, name: node.name };
    if (parent) data.parent = parent.id;
    const groups = node.getGroups().sort();
    if (node !== root && node._instanceOf) {
      data.instance = node._instanceOf;
      const fresh = instantiateScene(ctx.loadScene(node._instanceOf), { ...ctx, editMode: true }, node._instanceOf).root;
      const overrides: Record<string, Record<string, unknown>> = {};
      const rootDiff = diffProps(node, ctx.registry, fresh);
      if (Object.keys(rootDiff).length) overrides["."] = rootDiff;
      for (const inner of descendants(node)) {
        const rel = node.getPathTo(inner);
        const freshInner = fresh.getNodeOrNull(rel);
        const d = diffProps(inner, ctx.registry, freshInner ?? undefined);
        if (Object.keys(d).length) overrides[rel] = d;
      }
      if (Object.keys(overrides).length) data.overrides = overrides;
      const freshGroups = new Set(fresh.getGroups());
      const extra = groups.filter((g) => !freshGroups.has(g));
      if (extra.length) data.groups = extra;
      fresh.free();
      nodes.push(data);
      included.add(node.id);
      return;
    }
    data.type = node.nativeTypeName;
    if (node._scriptPath) data.script = node._scriptPath;
    if (groups.length) data.groups = groups;
    const props = diffProps(node, ctx.registry);
    if (Object.keys(props).length) data.props = props;
    nodes.push(data);
    included.add(node.id);
    for (const c of node.getChildren()) visit(c, node);
  };
  visit(root, null);
  const conns = connections
    .filter((c) => included.has(c.from) && included.has(c.to))
    .map((c) => ({ ...c }))
    .sort((a, b) => (a.from + a.signal + a.to + a.method).localeCompare(b.from + b.signal + b.to + b.method));
  return { format: SCENE_FORMAT, version: SCENE_VERSION, nodes, connections: conns };
}

/** Deep-copies a node subtree by round-tripping it through the scene format (new ids unless keepIds). */
export function duplicateNode(node: Node, ctx: SceneContext, keepIds = false): Node {
  const file = serializeScene(node, ctx);
  if (!keepIds) {
    const map = new Map<string, string>();
    for (const n of file.nodes) map.set(n.id, newId());
    for (const n of file.nodes) {
      n.id = map.get(n.id)!;
      if (n.parent) n.parent = map.get(n.parent)!;
    }
  }
  return instantiateScene(file, { ...ctx, editMode: true }).root;
}

export { parseSceneFile };

/** Copies prop values from one node to another where both have the prop (used for hot reload). */
export function copyProps(from: Node, to: Node, registry: NodeRegistry): void {
  const a = registry.infoForNode(from);
  const b = registry.infoForNode(to);
  for (const def of b.props) {
    if (!a.props.some((p: PropDef) => p.name === def.name && p.type === def.type)) continue;
    (to as unknown as Record<string, unknown>)[def.name] = clonePropValue((from as unknown as Record<string, unknown>)[def.name]);
  }
}

export function describeNodeList(nodes: readonly Node[]): string {
  return listOrNone(nodes.map((n) => n.name));
}

/**
 * Swaps `oldNode` for `newNode` in place: same parent, index, id, name, groups and children.
 * Props shared by both classes are copied. Used for hot reload and attaching/detaching scripts.
 */
export function replaceNode(oldNode: Node, newNode: Node, registry: NodeRegistry): Node {
  const tree = oldNode._tree;
  const parent = oldNode.getParent();
  const index = oldNode.getIndex();
  const wasCurrent = tree?.currentScene === oldNode;
  // Carry over what would be saved (non-default values); everything else takes the new class defaults.
  const saved = diffProps(oldNode, registry);
  const info = registry.infoForNode(newNode);
  for (const [k, v] of Object.entries(saved)) {
    const def = info.props.find((p) => p.name === k);
    if (def) {
      try {
        (newNode as unknown as Record<string, unknown>)[k] = decodePropValue(def, v, k);
        continue;
      } catch {
        // Type changed; keep the raw value so it isn't lost.
      }
    }
    ((newNode as WithUnknown)._unknownProps ??= {})[k] = v;
  }
  newNode._instanceOf = oldNode._instanceOf;
  newNode._instanceOwner = oldNode._instanceOwner;
  for (const g of oldNode.getGroups()) newNode.addToGroup(g);
  if (parent) parent.removeChild(oldNode);
  const children = [...oldNode.getChildren()];
  for (const c of children) {
    oldNode.removeChild(c);
    if (c._instanceOwner === oldNode) c._instanceOwner = newNode;
  }
  newNode.id = oldNode.id;
  newNode.name = oldNode.name;
  for (const c of children) newNode.addChild(c);
  if (parent) {
    parent.addChild(newNode, { index });
    if (wasCurrent && tree) (tree as unknown as { _currentScene: Node | null })._currentScene = newNode;
  }
  oldNode.free();
  return newNode;
}

/**
 * Hot-swaps the script class of a live (running) node in place, keeping its runtime state.
 * Methods come from the new class right away. Props still at the old class default take the new default.
 * Fields the new class added are initialized. Arrow-function fields (e.g. signal handlers) keep their old
 * code until the next play, since they are bound to the old instance.
 */
export function hotSwapLiveNode(node: Node, oldFresh: Node, newFresh: Node, registry: NodeRegistry): void {
  const target = node as unknown as Record<string, unknown>;
  const oldVals = oldFresh as unknown as Record<string, unknown>;
  const newVals = newFresh as unknown as Record<string, unknown>;
  const defs = registry.infoForNode(newFresh).props;
  for (const def of defs) {
    const k = def.name;
    if (!(k in target)) {
      target[k] = clonePropValue(newVals[k]);
      continue;
    }
    if (!(k in oldVals)) continue;
    try {
      if (propValuesEqual(def, target[k], oldVals[k]) && !propValuesEqual(def, oldVals[k], newVals[k])) target[k] = clonePropValue(newVals[k]);
    } catch {
      // Prop type changed in an incompatible way; keep the live value.
    }
  }
  for (const k of Object.keys(newVals)) {
    if (!(k in target)) target[k] = newVals[k];
  }
  Object.setPrototypeOf(node, Object.getPrototypeOf(newFresh));
}
