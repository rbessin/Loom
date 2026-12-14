import type { ConnectionData, SceneFile } from "@loom/runtime";
import { LoomError } from "@loom/runtime";
import type { EditorSession } from "./EditorSession";

/** One undoable edit. Commands address nodes by id so they survive hot reload and re-instantiation. */
export interface Command {
  readonly label: string;
  do(session: EditorSession): void;
  undo(session: EditorSession): void;
  /** Merge `next` into this command (e.g. consecutive drags of the same prop). Return true if merged. */
  merge?(next: Command): boolean;
  /** Plain JSON that rebuilds this command in another session (`commandFromData`). Taken after `do`. */
  toData(): CommandData;
}

/** A command as JSON. Node ids are the same in every session that loaded the same scene. */
export type CommandData =
  | { kind: "addNode"; parentId: string; snapshot: SceneFile; index?: number; label: string }
  | { kind: "deleteNode"; nodeId: string; name: string }
  | { kind: "setProp"; nodeId: string; prop: string; old: unknown; value: unknown }
  | { kind: "renameNode"; nodeId: string; oldName: string; newName: string }
  | { kind: "reparentNode"; nodeId: string; newParentId: string; index?: number; keepGlobalTransform: boolean }
  | { kind: "setScript"; nodeId: string; old: string | null; script: string | null }
  | { kind: "connectSignal"; conn: ConnectionData; connect: boolean }
  | { kind: "group"; nodeId: string; group: string; add: boolean }
  | { kind: "batch"; label: string; commands: CommandData[] };

/**
 * One change to a CommandStack, as JSON. Applying a session's ops, in order, to another session
 * that opened the same scene gives it the same scene and the same undo history (`applyOp`).
 */
export type EditOp = { type: "execute"; command: CommandData; merged: boolean } | { type: "undo" } | { type: "redo" } | { type: "clear" };

export interface CommandStackEvent {
  type: "execute" | "undo" | "redo" | "clear";
  command?: Command;
  /** For "execute": the command was folded into the previous undo step. */
  merged?: boolean;
}

/** The op for a stack event (see CommandStack.onChange). */
export function opFromEvent(e: CommandStackEvent): EditOp {
  if (e.type === "execute") return { type: "execute", command: e.command!.toData(), merged: e.merged === true };
  return { type: e.type };
}

/** Undo/redo history. Every edit (editor UI, MCP, tests) goes through `execute`. */
export class CommandStack {
  private done: Command[] = [];
  private undone: Command[] = [];
  private listeners = new Set<(e: CommandStackEvent) => void>();
  private lastExecTime = 0;
  /** Commands executed within this many ms may merge. */
  mergeWindowMs = 600;
  /** Merge group state: see beginMergeGroup. */
  private group: "none" | "start" | "open" = "none";
  /** Increments on every change; compare with a saved value to know if the scene is dirty. */
  version = 0;
  private serial = 0;
  private readonly serials = new WeakMap<Command, number>();
  /**
   * Identifies the current edit state: equal values mean identical scene content (undoing back to a
   * saved state gives the saved state's id again). Use for dirty tracking.
   */
  get stateId(): number {
    const top = this.done[this.done.length - 1];
    return top ? (this.serials.get(top) ?? -2) : 0;
  }

  constructor(private readonly session: EditorSession) {}

  execute(cmd: Command): void {
    const now = Date.now();
    const mayMerge = this.group === "open" || (this.group === "none" && now - this.lastExecTime < this.mergeWindowMs);
    if (this.group === "start") this.group = "open";
    this.run(cmd, mayMerge ? "try" : "no");
    this.lastExecTime = now;
  }

  private run(cmd: Command, merge: "try" | "no" | "must"): void {
    cmd.do(this.session);
    const last = this.done[this.done.length - 1];
    const merged = merge !== "no" && !!last && last.merge?.(cmd) === true;
    if (merge === "must" && !merged) {
      cmd.undo(this.session);
      throw new LoomError(`Couldn't merge "${cmd.label}" into "${last?.label ?? "(nothing)"}": this session's undo history is out of sync with the one that sent the edit. Reload the scene.`);
    }
    if (merged) {
      this.serials.set(last!, ++this.serial);
    } else {
      this.done.push(cmd);
      this.serials.set(cmd, ++this.serial);
    }
    this.undone = [];
    this.version++;
    this.emit({ type: "execute", command: cmd, merged });
  }

  /**
   * Applies an op that another session's stack emitted, so this stack mirrors it: the same
   * command, folded into the previous step exactly when the sender folded it.
   */
  applyOp(op: EditOp, fromData: (d: CommandData) => Command): void {
    if (op.type === "execute") this.run(fromData(op.command), op.merged ? "must" : "no");
    else if (op.type === "clear") this.clear();
    else if (!(op.type === "undo" ? this.undo() : this.redo())) {
      throw new LoomError(`Nothing to ${op.type}: this session's undo history is out of sync with the one that sent the edit. Reload the scene.`);
    }
    this.lastExecTime = 0;
  }

  undo(): Command | null {
    const cmd = this.done.pop();
    if (!cmd) return null;
    cmd.undo(this.session);
    this.undone.push(cmd);
    this.lastExecTime = 0;
    this.version++;
    this.emit({ type: "undo", command: cmd });
    return cmd;
  }

  redo(): Command | null {
    const cmd = this.undone.pop();
    if (!cmd) return null;
    cmd.do(this.session);
    this.done.push(cmd);
    this.lastExecTime = 0;
    this.version++;
    this.emit({ type: "redo", command: cmd });
    return cmd;
  }

  /**
   * Starts a merge group: the next command starts a new undo step, and mergeable commands after it
   * (same node and prop) fold into it however long it takes. Used for editor drags.
   */
  beginMergeGroup(): void {
    this.group = "start";
  }
  endMergeGroup(): void {
    this.group = "none";
    this.lastExecTime = 0;
  }

  clear(): void {
    this.done = [];
    this.undone = [];
    this.version++;
    this.emit({ type: "clear" });
  }

  canUndo(): boolean {
    return this.done.length > 0;
  }
  canRedo(): boolean {
    return this.undone.length > 0;
  }
  undoLabel(): string | null {
    return this.done[this.done.length - 1]?.label ?? null;
  }
  redoLabel(): string | null {
    return this.undone[this.undone.length - 1]?.label ?? null;
  }

  onChange(fn: (e: CommandStackEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(e: CommandStackEvent): void {
    for (const l of this.listeners) l(e);
  }
}
