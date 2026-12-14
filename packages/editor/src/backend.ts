import type { RpcRequest, RpcResponse } from "@loom/commands";

export interface ProjectFile {
  path: string;
  size: number;
}

export type ConnectionState = "connecting" | "connected" | "reconnecting" | "superseded";

/**
 * The editor's link to the MCP bridge. The bridge owns the project folder and the agent: it sends
 * engine calls (the same RPC the player answers), and the editor asks it to list/read/write files
 * and save scenes.
 */
export class BridgeConnection {
  state: ConnectionState = "connecting";
  onState: ((s: ConnectionState) => void) | null = null;
  onFilesChanged: ((paths: string[]) => void) | null = null;
  private socket: WebSocket | null = null;
  private everConnected = false;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  constructor(
    private readonly url: string,
    private readonly handleRpc: (req: RpcRequest) => Promise<RpcResponse>,
  ) {}

  connect(): void {
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.onopen = () => {
      this.everConnected = true;
      this.setState("connected");
    };
    socket.onclose = () => {
      for (const p of this.pending.values()) p.reject(new Error("The bridge disconnected."));
      this.pending.clear();
      if (this.state === "superseded") return;
      if (this.everConnected) {
        this.setState("reconnecting");
        void this.reloadWhenBack();
      } else setTimeout(() => this.connect(), 1000);
    };
    socket.onmessage = async (ev) => {
      const msg = JSON.parse(ev.data as string) as RpcRequest | BridgeMessage;
      if ("type" in msg) {
        this.onMessage(msg);
        return;
      }
      const res = await this.handleRpc(msg);
      socket.send(JSON.stringify(res));
    };
  }

  /** After a restart the bridge may serve a newer editor build, so reload rather than reconnect with stale code. */
  private async reloadWhenBack(): Promise<void> {
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      try {
        const r = await fetch(new URL("/__loom", this.url.replace(/^ws/, "http")), { cache: "no-store" });
        if (r.ok) {
          location.reload();
          return;
        }
      } catch {
        // Still down.
      }
    }
  }

  private onMessage(msg: BridgeMessage): void {
    if (msg.type === "superseded") this.setState("superseded");
    else if (msg.type === "files_changed") this.onFilesChanged?.(msg.paths ?? []);
    else if (msg.type === "response" && typeof msg.id === "number") {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error ?? "Request failed."));
    }
  }

  private setState(s: ConnectionState): void {
    this.state = s;
    this.onState?.(s);
  }

  get connected(): boolean {
    return this.state === "connected";
  }

  request<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Not connected to the Loom bridge. Start it with `pnpm mcp` (or let your agent start it)."));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.socket!.send(JSON.stringify({ type: "request", id, method, params }));
    });
  }

  private editedTimer: ReturnType<typeof setTimeout> | null = null;
  private snapshotFn: (() => unknown) | null = null;

  /**
   * Tells the bridge the editor UI changed the scene, with a snapshot of it (debounced), so the
   * bridge can hand the scene to its headless engine if this tab closes.
   */
  edited(snapshot: () => unknown): void {
    this.snapshotFn = snapshot;
    if (this.editedTimer) return;
    this.editedTimer = setTimeout(() => this.flushEdited(), 250);
  }

  /** Sends a pending snapshot now (also called when the page is closing). */
  flushEdited(): void {
    if (this.editedTimer) clearTimeout(this.editedTimer);
    this.editedTimer = null;
    const fn = this.snapshotFn;
    this.snapshotFn = null;
    if (!fn || this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify({ type: "edited", snapshot: fn() }));
  }
}

interface BridgeMessage {
  type: string;
  id?: number;
  ok?: boolean;
  result?: unknown;
  error?: string;
  paths?: string[];
}
