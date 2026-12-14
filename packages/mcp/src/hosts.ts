import * as Loom from "@loom/runtime";
import { NullRenderer, RapierPhysicsServer2D } from "@loom/runtime";
import { createRpcHandler, EditorSession, type HostMethod, type RpcResponse, type RpcResult } from "@loom/commands";
import type { WebSocket } from "ws";

/** Something that runs an EditorSession and answers RPC calls: in-process (headless) or a browser tab. */
export interface Host {
  readonly kind: "headless" | "browser";
  readonly label: string;
  call(method: HostMethod, params?: Record<string, unknown>): Promise<RpcResult>;
  close(): void;
}

export class HostCallError extends Error {}

/** Runs the engine in this Node process with the null renderer. No screenshots. */
export class HeadlessHost implements Host {
  readonly kind = "headless" as const;
  readonly label = "headless (in the MCP process, no rendering)";
  readonly session: EditorSession;
  private handler: ReturnType<typeof createRpcHandler>;
  private nextId = 1;

  constructor() {
    this.session = new EditorSession({
      modules: { "@loom/runtime": Loom },
      createPhysics: (g) => RapierPhysicsServer2D.create(g),
      renderer: new NullRenderer(),
    });
    this.handler = createRpcHandler(this.session, { kind: "headless" });
  }

  async call(method: HostMethod, params: Record<string, unknown> = {}): Promise<RpcResult> {
    const r = await this.handler({ id: this.nextId++, method, params });
    if (!r.ok) throw new HostCallError(r.error);
    return r.result;
  }

  close(): void {
    this.session.stopGame();
  }
}

/** A browser tab running the Loom player, connected over WebSocket. */
export class BrowserHost implements Host {
  readonly kind = "browser" as const;
  private nextId = 1;
  private pending = new Map<number, { resolve: (r: RpcResult) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  closed = false;
  onClose: (() => void) | null = null;
  /** Requests the tab makes of the bridge (editor: save, list files, ...). */
  onRequest: ((method: string, params: Record<string, unknown>) => Promise<unknown>) | null = null;
  /** The tab edited the scene itself (editor UI), outside the bridge's calls; `snapshot` is the scene after the edit. */
  onEdited: ((snapshot: unknown) => void) | null = null;

  constructor(
    private readonly socket: WebSocket,
    readonly label: string,
  ) {
    socket.on("message", (data) => {
      let msg: RpcResponse | TabMessage;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if ("type" in msg) {
        this.onTabMessage(msg);
        return;
      }
      if (!("id" in msg)) return;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new HostCallError(msg.error));
    });
    socket.on("close", () => {
      this.closed = true;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new HostCallError("The browser tab disconnected during the call."));
      }
      this.pending.clear();
      this.onClose?.();
    });
  }

  call(method: HostMethod, params: Record<string, unknown> = {}, timeoutMs = 30000): Promise<RpcResult> {
    if (this.closed) return Promise.reject(new HostCallError("The browser tab is disconnected."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new HostCallError(`The browser tab didn't answer "${method}" within ${timeoutMs / 1000}s. Is the tab in the background or frozen?`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  private onTabMessage(msg: TabMessage): void {
    if (msg.type === "edited") {
      this.onEdited?.(msg.snapshot ?? null);
      return;
    }
    if (msg.type !== "request" || typeof msg.id !== "number") return;
    const id = msg.id;
    const handler = this.onRequest;
    const run = handler ? handler(String(msg.method), msg.params ?? {}) : Promise.reject(new Error("The bridge isn't ready for requests yet."));
    run.then(
      (result) => this.notify({ type: "response", id, ok: true, result: result ?? null }),
      (e: unknown) => this.notify({ type: "response", id, ok: false, error: e instanceof Error ? e.message : String(e) }),
    );
  }

  notify(message: Record<string, unknown>): void {
    if (!this.closed) this.socket.send(JSON.stringify(message));
  }

  close(): void {
    this.socket.close();
  }
}

/** Messages a tab sends on its own (not answers to engine calls). */
interface TabMessage {
  type: string;
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  snapshot?: unknown;
}
