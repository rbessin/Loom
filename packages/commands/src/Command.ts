import type { EditorSession } from "./EditorSession";

/** One undoable edit. Commands address nodes by id so they survive hot reload and re-instantiation. */
export interface Command {
  readonly label: string;
  do(session: EditorSession): void;
  undo(session: EditorSession): void;
  /** Merge `next` into this command (e.g. consecutive drags of the same prop). Return true if merged. */
  merge?(next: Command): boolean;
}

export interface CommandStackEvent {
  type: "execute" | "undo" | "redo" | "clear";
  command?: Command;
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
    cmd.do(this.session);
    const now = Date.now();
    const last = this.done[this.done.length - 1];
    const mayMerge = this.group === "open" || (this.group === "none" && now - this.lastExecTime < this.mergeWindowMs);
    if (this.group === "start") this.group = "open";
    if (last && mayMerge && last.merge?.(cmd)) {
      this.serials.set(last, ++this.serial);
    } else {
      this.done.push(cmd);
      this.serials.set(cmd, ++this.serial);
    }
    this.lastExecTime = now;
    this.undone = [];
    this.version++;
    this.emit({ type: "execute", command: cmd });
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
