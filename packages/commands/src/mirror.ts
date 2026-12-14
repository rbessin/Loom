import type { SceneFile } from "@loom/runtime";
import type { EditOp } from "./Command";
import type { EditorSession } from "./EditorSession";

/**
 * Messages that keep a browser tab's scene in step with the bridge, which owns the edited scene.
 *
 * Bridge to tab:
 * - `scene_sync`: the whole state. Open `file` (as at the last open or reload), replay `ops`, and
 *   mark it saved after the first `savedAt` ops (null: not saved since it was opened).
 * - `scene_ops`: ops `from`..`from + ops.length` of the current `epoch`, in order. `own` is true
 *   when they are this tab's own edits coming back (the acknowledgement).
 *
 * Tab to bridge:
 * - `scene_ops`: edits made in the tab's UI, already applied there.
 * - `scene_resync`: the tab's state no longer fits; it wants a `scene_sync`.
 *
 * `epoch` changes whenever the bridge opens or reloads a scene, so stale ops are ignored.
 */
export type SceneSyncMessage = {
  type: "scene_sync";
  epoch: number;
  path: string | null;
  file: SceneFile | null;
  ops: EditOp[];
  savedAt: number | null;
};
export type SceneOpsMessage = { type: "scene_ops"; epoch: number; from: number; ops: EditOp[]; own: boolean };
export type TabSceneMessage = { type: "scene_ops"; epoch: number; ops: EditOp[] } | { type: "scene_resync" };

/**
 * The tab side of the scene sync. UI edits apply locally right away (no round trip while
 * dragging) and are sent to the bridge; the bridge applies them to its own scene and sends them
 * back to every tab in the order it applied them. If another edit (the agent's, another tab's)
 * arrives while this tab still has edits on the way, the two orders may differ, so the tab asks
 * for a fresh sync instead of guessing.
 */
export class SceneMirror {
  epoch = -1;
  /** Ops of this epoch applied here, counting acknowledged own ops. */
  seq = 0;
  private pending: EditOp[] = [];
  private applying = false;
  private waiting = false;
  /** Called when the tab's own edit collided with another and the state is being reloaded. */
  onConflict: (() => void) | null = null;
  /** Called after a full sync was applied. */
  onSynced: (() => void) | null = null;

  constructor(
    private readonly session: EditorSession,
    private readonly send: (msg: TabSceneMessage) => void,
  ) {
    session.onEditOp((op) => {
      if (this.applying || this.epoch < 0 || this.waiting || op.type === "clear") return;
      this.pending.push(op);
      this.send({ type: "scene_ops", epoch: this.epoch, ops: [op] });
    });
  }

  /** Whether this tab has edits the bridge hasn't confirmed yet. */
  get hasPending(): boolean {
    return this.pending.length > 0;
  }

  /** Handles a bridge message; returns false if it isn't a scene sync message. */
  handle(msg: { type: string }): boolean {
    if (msg.type === "scene_sync") this.sync(msg as SceneSyncMessage);
    else if (msg.type === "scene_ops") this.ops(msg as SceneOpsMessage);
    else return false;
    return true;
  }

  private sync(m: SceneSyncMessage): void {
    this.applying = true;
    try {
      if (m.file) {
        this.session.openScene(m.path, m.file);
        if (m.savedAt === 0 && m.path) this.session.markSaved(m.path, m.file);
        m.ops.forEach((op, i) => {
          this.session.applyEditOp(op);
          if (m.savedAt === i + 1 && m.path) this.session.markSaved(m.path, this.session.serialize());
        });
        if (m.savedAt === null) this.session.markDirty();
      }
    } finally {
      this.applying = false;
    }
    this.epoch = m.epoch;
    this.seq = m.ops.length;
    this.pending = [];
    this.waiting = false;
    this.onSynced?.();
  }

  private ops(m: SceneOpsMessage): void {
    if (m.epoch !== this.epoch || this.waiting) return;
    if (m.from !== this.seq) return this.resync();
    // Our own edits coming back are already applied here, unless a resync dropped them since.
    if (m.own && this.pending.length >= m.ops.length) {
      this.pending.splice(0, m.ops.length);
      this.seq += m.ops.length;
      return;
    }
    if (this.pending.length) {
      this.onConflict?.();
      return this.resync();
    }
    this.applying = true;
    try {
      for (const op of m.ops) {
        this.session.applyEditOp(op);
        this.seq++;
      }
    } catch {
      this.applying = false;
      return this.resync();
    } finally {
      this.applying = false;
    }
  }

  private resync(): void {
    this.waiting = true;
    this.pending = [];
    this.send({ type: "scene_resync" });
  }
}
