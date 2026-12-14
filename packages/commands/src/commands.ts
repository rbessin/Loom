import {
  decodePropValue,
  encodePropValue,
  instantiateScene,
  LoomError,
  replaceNode,
  serializeScene,
  type ConnectionData,
  type Node,
  type SceneFile,
} from "@loom/runtime";
import type { Command, CommandData } from "./Command";
import type { EditorSession } from "./EditorSession";

/** Adds a subtree (described as a scene file whose ids are kept) under a parent. */
export class AddNodeCommand implements Command {
  readonly label: string;
  constructor(
    private readonly parentId: string,
    private readonly snapshot: SceneFile,
    private readonly index: number | undefined,
    label?: string,
  ) {
    this.label = label ?? `Add ${snapshot.nodes[0]!.name}`;
  }
  toData(): CommandData {
    return { kind: "addNode", parentId: this.parentId, snapshot: structuredClone(this.snapshot), ...(this.index === undefined ? {} : { index: this.index }), label: this.label };
  }
  get nodeId(): string {
    return this.snapshot.nodes[0]!.id;
  }
  do(s: EditorSession): void {
    const parent = s.nodeById(this.parentId);
    const { root } = instantiateScene(this.snapshot, s.sceneContext(true));
    parent.addChild(root, this.index === undefined ? {} : { index: this.index });
    // addChild may rename on conflict; keep the snapshot in sync for redo.
    this.snapshot.nodes[0]!.name = root.name;
    s.connections.push(...this.snapshot.connections);
  }
  undo(s: EditorSession): void {
    const node = s.nodeById(this.nodeId);
    s.connections = s.connections.filter((c) => !this.snapshot.connections.some((x) => same(x, c)));
    node.free();
  }
}

/** Deletes a subtree, remembering it (and connections touching it) for undo. */
export class DeleteNodeCommand implements Command {
  readonly label: string;
  private snapshot: SceneFile | null = null;
  private parentId = "";
  private index = 0;
  private removedConnections: ConnectionData[] = [];
  constructor(
    private readonly nodeId: string,
    private readonly name: string,
  ) {
    this.label = `Delete ${name}`;
  }
  toData(): CommandData {
    return { kind: "deleteNode", nodeId: this.nodeId, name: this.name };
  }
  do(s: EditorSession): void {
    const node = s.nodeById(this.nodeId);
    const parent = node.getParent();
    if (!parent || node === s.sceneRoot) throw new LoomError("Can't delete the scene root. Create a new scene instead.");
    this.parentId = parent.id;
    this.index = node.getIndex();
    this.snapshot = serializeScene(node, s.sceneContext(true));
    const ids = new Set(this.snapshot.nodes.map((n) => n.id));
    this.removedConnections = s.connections.filter((c) => ids.has(c.from) || ids.has(c.to));
    s.connections = s.connections.filter((c) => !this.removedConnections.includes(c));
    node.free();
  }
  undo(s: EditorSession): void {
    const parent = s.nodeById(this.parentId);
    const { root } = instantiateScene(this.snapshot!, s.sceneContext(true));
    parent.addChild(root, { index: this.index });
    s.connections.push(...this.removedConnections);
  }
}

export class SetPropCommand implements Command {
  readonly label: string;
  constructor(
    private readonly nodeId: string,
    readonly prop: string,
    private oldJson: unknown,
    private newJson: unknown,
  ) {
    this.label = `Set ${prop}`;
  }
  toData(): CommandData {
    return { kind: "setProp", nodeId: this.nodeId, prop: this.prop, old: structuredClone(this.oldJson), value: structuredClone(this.newJson) };
  }
  private apply(s: EditorSession, json: unknown): void {
    const node = s.nodeById(this.nodeId);
    const def = s.registry.getPropDef(node, this.prop);
    (node as unknown as Record<string, unknown>)[this.prop] = decodePropValue(def, json, `${node.getPath()}.${this.prop}`);
    s.editTree.emitChange({ type: "prop", node, prop: this.prop });
  }
  do(s: EditorSession): void {
    this.apply(s, this.newJson);
  }
  undo(s: EditorSession): void {
    this.apply(s, this.oldJson);
  }
  merge(next: Command): boolean {
    if (!(next instanceof SetPropCommand) || next.nodeId !== this.nodeId || next.prop !== this.prop) return false;
    this.newJson = next.newJson;
    return true;
  }
}

export class RenameNodeCommand implements Command {
  readonly label: string;
  constructor(
    private readonly nodeId: string,
    private readonly oldName: string,
    private readonly newName: string,
  ) {
    this.label = `Rename ${oldName} to ${newName}`;
  }
  toData(): CommandData {
    return { kind: "renameNode", nodeId: this.nodeId, oldName: this.oldName, newName: this.newName };
  }
  do(s: EditorSession): void {
    const n = s.nodeById(this.nodeId);
    n.name = this.newName;
    s.editTree.emitChange({ type: "renamed", node: n });
  }
  undo(s: EditorSession): void {
    const n = s.nodeById(this.nodeId);
    n.name = this.oldName;
    s.editTree.emitChange({ type: "renamed", node: n });
  }
}

export class ReparentNodeCommand implements Command {
  readonly label: string;
  private oldParentId = "";
  private oldIndex = 0;
  private oldTransform: Record<string, unknown> | null = null;
  constructor(
    private readonly nodeId: string,
    private readonly newParentId: string,
    private readonly newIndex: number | undefined,
    private readonly keepGlobalTransform: boolean,
  ) {
    this.label = `Move node`;
  }
  toData(): CommandData {
    return { kind: "reparentNode", nodeId: this.nodeId, newParentId: this.newParentId, ...(this.newIndex === undefined ? {} : { index: this.newIndex }), keepGlobalTransform: this.keepGlobalTransform };
  }
  do(s: EditorSession): void {
    const node = s.nodeById(this.nodeId);
    const parent = node.getParent()!;
    this.oldParentId = parent.id;
    this.oldIndex = node.getIndex();
    this.oldTransform = s.transformSnapshot(node);
    const global = s.globalTransformOf(node);
    parent.removeChild(node);
    s.nodeById(this.newParentId).addChild(node, this.newIndex === undefined ? {} : { index: this.newIndex });
    if (this.keepGlobalTransform && global) s.setGlobalTransform(node, global);
    s.editTree.emitChange({ type: "added", node });
  }
  undo(s: EditorSession): void {
    const node = s.nodeById(this.nodeId);
    node.getParent()!.removeChild(node);
    s.nodeById(this.oldParentId).addChild(node, { index: this.oldIndex });
    if (this.oldTransform) s.restoreTransform(node, this.oldTransform);
    s.editTree.emitChange({ type: "added", node });
  }
}

/** Attaches, replaces or detaches (script = null) a node's script. */
export class SetScriptCommand implements Command {
  readonly label: string;
  constructor(
    private readonly nodeId: string,
    private readonly oldScript: string | null,
    private readonly newScript: string | null,
  ) {
    this.label = newScript ? `Attach ${newScript}` : `Detach script`;
  }
  toData(): CommandData {
    return { kind: "setScript", nodeId: this.nodeId, old: this.oldScript, script: this.newScript };
  }
  private apply(s: EditorSession, script: string | null): void {
    const node = s.nodeById(this.nodeId);
    const fresh = script ? s.registry.createScripted(script) : s.registry.create(node.nativeTypeName);
    if (!script) fresh._scriptPath = null;
    const replaced = replaceNode(node, fresh, s.registry);
    s.editTree.emitChange({ type: "script", node: replaced });
  }
  do(s: EditorSession): void {
    this.apply(s, this.newScript);
  }
  undo(s: EditorSession): void {
    this.apply(s, this.oldScript);
  }
}

export class ConnectSignalCommand implements Command {
  readonly label: string;
  constructor(
    private readonly conn: ConnectionData,
    private readonly connect: boolean,
  ) {
    this.label = `${connect ? "Connect" : "Disconnect"} ${conn.signal} -> ${conn.method}`;
  }
  toData(): CommandData {
    return { kind: "connectSignal", conn: structuredClone(this.conn), connect: this.connect };
  }
  private add(s: EditorSession): void {
    s.connections.push({ ...this.conn });
  }
  private remove(s: EditorSession): void {
    s.connections = s.connections.filter((c) => !same(c, this.conn));
  }
  do(s: EditorSession): void {
    if (this.connect) this.add(s);
    else this.remove(s);
  }
  undo(s: EditorSession): void {
    if (this.connect) this.remove(s);
    else this.add(s);
  }
}

export class GroupCommand implements Command {
  readonly label: string;
  constructor(
    private readonly nodeId: string,
    private readonly group: string,
    private readonly add: boolean,
  ) {
    this.label = `${add ? "Add to" : "Remove from"} group ${group}`;
  }
  toData(): CommandData {
    return { kind: "group", nodeId: this.nodeId, group: this.group, add: this.add };
  }
  private set(s: EditorSession, on: boolean): void {
    const n = s.nodeById(this.nodeId);
    if (on) n.addToGroup(this.group);
    else n.removeFromGroup(this.group);
    s.editTree.emitChange({ type: "prop", node: n, prop: "groups" });
  }
  do(s: EditorSession): void {
    this.set(s, this.add);
  }
  undo(s: EditorSession): void {
    this.set(s, !this.add);
  }
}

/** Several commands as one undo step. */
export class BatchCommand implements Command {
  constructor(
    readonly label: string,
    private readonly commands: Command[],
  ) {}
  toData(): CommandData {
    return { kind: "batch", label: this.label, commands: this.commands.map((c) => c.toData()) };
  }
  do(s: EditorSession): void {
    const done: Command[] = [];
    try {
      for (const c of this.commands) {
        c.do(s);
        done.push(c);
      }
    } catch (e) {
      for (const c of done.reverse()) c.undo(s);
      throw e;
    }
  }
  undo(s: EditorSession): void {
    for (const c of [...this.commands].reverse()) c.undo(s);
  }
}

/** Rebuilds a command from its data (see Command.toData), e.g. one received from another session. */
export function commandFromData(d: CommandData): Command {
  switch (d.kind) {
    case "addNode":
      return new AddNodeCommand(d.parentId, structuredClone(d.snapshot), d.index, d.label);
    case "deleteNode":
      return new DeleteNodeCommand(d.nodeId, d.name);
    case "setProp":
      return new SetPropCommand(d.nodeId, d.prop, structuredClone(d.old), structuredClone(d.value));
    case "renameNode":
      return new RenameNodeCommand(d.nodeId, d.oldName, d.newName);
    case "reparentNode":
      return new ReparentNodeCommand(d.nodeId, d.newParentId, d.index, d.keepGlobalTransform);
    case "setScript":
      return new SetScriptCommand(d.nodeId, d.old, d.script);
    case "connectSignal":
      return new ConnectSignalCommand(structuredClone(d.conn), d.connect);
    case "group":
      return new GroupCommand(d.nodeId, d.group, d.add);
    case "batch":
      return new BatchCommand(d.label, d.commands.map(commandFromData));
  }
}

function same(a: ConnectionData, b: ConnectionData): boolean {
  return a.from === b.from && a.signal === b.signal && a.to === b.to && a.method === b.method;
}

export function encodeCurrent(s: EditorSession, node: Node, prop: string): unknown {
  const def = s.registry.getPropDef(node, prop);
  return encodePropValue(def, (node as unknown as Record<string, unknown>)[prop]);
}
