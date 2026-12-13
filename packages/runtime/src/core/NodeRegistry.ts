import { didYouMean, listOrNone, LoomError } from "./errors";
import { Node } from "./Node";
import { getPropDecls, inferPropType, type PropDef } from "./props";

export type NodeClass = new () => Node;

export interface NodeTypeInfo {
  /** Built-in type name ("CharacterBody2D") or script class name ("Player"). */
  name: string;
  ctor: NodeClass;
  /** Parent type name, or null for Node. */
  base: string | null;
  /** Built-in type this ultimately is (same as name for built-ins). */
  nativeType: string;
  description: string;
  /** Abstract types can't be created directly. */
  abstract: boolean;
  /** res:// path for script classes. */
  script: string | null;
  props: PropDef[];
  signals: string[];
}

interface Registration {
  ctor: NodeClass;
  description: string;
  abstract: boolean;
}

/**
 * Every node type the engine knows: built-ins, script classes and (later) plugin types.
 * The inspector, MCP `list_node_types`, scene loading and validation all read from here.
 */
export class NodeRegistry {
  private types = new Map<string, Registration>();
  private scripts = new Map<string, NodeClass>();
  private infoCache = new WeakMap<NodeClass, NodeTypeInfo>();

  register(type: NodeClass | (abstract new () => Node), options: { description?: string; abstract?: boolean } = {}): void {
    const ctor = type as NodeClass;
    const name = (ctor as unknown as typeof Node).typeName;
    if (!Object.hasOwn(ctor, "typeName")) {
      throw new LoomError(`Can't register ${ctor.name}: built-in node types need their own static typeName.`);
    }
    this.types.set(name, { ctor, description: options.description ?? "", abstract: options.abstract ?? false });
  }

  has(type: string): boolean {
    return this.types.has(type);
  }

  /** Names of registered built-in types. */
  typeNames(includeAbstract = false): string[] {
    return [...this.types].filter(([, r]) => includeAbstract || !r.abstract).map(([n]) => n);
  }

  getClass(type: string): NodeClass {
    const r = this.types.get(type);
    if (!r) throw new LoomError(this.unknownTypeMessage(type));
    return r.ctor;
  }

  unknownTypeMessage(type: string): string {
    const names = this.typeNames();
    return `Unknown node type "${type}".${didYouMean(type, names)} Available types: ${listOrNone(names, 40)}. Use list_node_types for details.`;
  }

  /** Creates a node of a built-in type. */
  create(type: string, name?: string): Node {
    const r = this.types.get(type);
    if (!r) throw new LoomError(this.unknownTypeMessage(type));
    if (r.abstract) {
      const concrete = this.typeNames().filter((t) => this.info(t).base === type);
      throw new LoomError(`"${type}" is abstract and can't be created. Use one of: ${listOrNone(concrete)}.`);
    }
    const n = new r.ctor();
    if (name !== undefined) n.name = name;
    return n;
  }

  // ------------------------------------------------------------- scripts

  /** Registers (or replaces) the class a script file exports. */
  registerScript(resPath: string, ctor: NodeClass): void {
    if (!(ctor.prototype instanceof Node)) {
      throw new LoomError(`Script ${resPath} must export a class that extends a node type (e.g. Node2D).`);
    }
    Object.defineProperty(ctor, "_isScript", { value: true, configurable: true });
    Object.defineProperty(ctor, "_scriptPath", { value: resPath, configurable: true });
    this.scripts.set(resPath, ctor);
  }
  unregisterScript(resPath: string): void {
    this.scripts.delete(resPath);
  }
  hasScript(resPath: string): boolean {
    return this.scripts.has(resPath);
  }
  getScript(resPath: string): NodeClass {
    const c = this.scripts.get(resPath);
    if (!c) {
      const paths = [...this.scripts.keys()];
      throw new LoomError(
        `Script "${resPath}" is not loaded.${didYouMean(resPath, paths)} Loaded scripts: ${listOrNone(paths)}. ` +
          `Write it with write_script (it's compiled and loaded automatically).`,
      );
    }
    return c;
  }
  scriptPaths(): string[] {
    return [...this.scripts.keys()];
  }
  /** Creates an instance of a script class. */
  createScripted(resPath: string, name?: string): Node {
    const n = new (this.getScript(resPath))();
    n._scriptPath = resPath;
    if (name !== undefined) n.name = name;
    return n;
  }

  // ------------------------------------------------------------- schemas

  info(type: string): NodeTypeInfo {
    return this.infoForClass(this.getClass(type));
  }

  infoForNode(node: Node): NodeTypeInfo {
    return this.infoForClass(node.constructor as NodeClass);
  }

  infoForClass(ctor: NodeClass): NodeTypeInfo {
    const cached = this.infoCache.get(ctor);
    if (cached) return cached;
    const isScript = Object.hasOwn(ctor, "_isScript");
    const builtinName = (ctor as unknown as typeof Node).typeName;
    const name = isScript ? ctor.name : builtinName;
    const parent = Object.getPrototypeOf(ctor) as NodeClass | null;
    const base =
      ctor === (Node as unknown as NodeClass) || !parent
        ? null
        : Object.hasOwn(parent, "_isScript")
          ? parent.name
          : (parent as unknown as typeof Node).typeName;
    const reg = this.types.get(builtinName);
    let probe: Node;
    try {
      probe = new ctor();
    } catch (e) {
      throw new LoomError(`Can't build the schema for ${name}: its constructor threw (${(e as Error).message}). Node constructors must not have side effects.`);
    }
    const props: PropDef[] = getPropDecls(ctor).map(({ decl, owner }) => {
      const value = (probe as unknown as Record<string, unknown>)[decl.name];
      return {
        name: decl.name,
        type: inferPropType(decl.name, value, decl.hints, owner),
        default: value,
        hints: decl.hints,
        declaredBy: owner,
      };
    });
    const info: NodeTypeInfo = {
      name,
      ctor,
      base,
      nativeType: builtinName,
      description: isScript ? "" : (reg?.description ?? ""),
      abstract: !isScript && (reg?.abstract ?? false),
      script: isScript ? ((ctor as unknown as { _scriptPath: string })._scriptPath ?? null) : null,
      props,
      signals: [...probe.getSignals().keys()],
    };
    this.infoCache.set(ctor, info);
    return info;
  }

  /** The prop definition for `prop` on `node`, or an error listing valid props. */
  getPropDef(node: Node, prop: string): PropDef {
    const info = this.infoForNode(node);
    const def = info.props.find((p) => p.name === prop);
    if (!def) {
      const names = info.props.map((p) => p.name);
      throw new LoomError(
        `${node.getPath()} (${info.name}) has no prop "${prop}".${didYouMean(prop, names)} Props: ${listOrNone(names, 40)}.`,
      );
    }
    return def;
  }
}
