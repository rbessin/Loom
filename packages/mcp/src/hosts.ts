import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import * as Loom from "@loom/runtime";
import { NullRenderer, RapierPhysicsServer2D } from "@loom/runtime";
import { createRpcHandler, EditorSession, type EditOp, type HostMethod, type RpcResponse, type RpcResult, type TabSceneMessage } from "@loom/commands";
import type { WebSocket } from "ws";

/** Something that runs an EditorSession and answers RPC calls: a worker thread (headless) or a browser tab. */
export interface Host {
  readonly kind: "headless" | "browser";
  readonly label: string;
  call(method: HostMethod, params?: Record<string, unknown>): Promise<RpcResult>;
  close(): void;
}

export class HostCallError extends Error {}

/** What the bridge needs from its headless engine, whichever thread it runs on. */
export interface HeadlessEngine extends Host {
  readonly kind: "headless";
  /** Called after a hung engine was replaced by an empty one; `method` is the call that hung. */
  onRestart: ((method: string) => void) | null;
  /** Called when the game writes (text) or deletes (null) a user:// file. */
  onUserFile: ((path: string, text: string | null) => void) | null;
  /** Called with the edit ops a call made, before the call returns; `origin` is what was passed to call. */
  onOps: ((ops: EditOp[], origin: unknown) => void) | null;
  call(method: HostMethod, params?: Record<string, unknown>, origin?: unknown): Promise<RpcResult>;
  close(): void;
}

/**
 * Runs the engine on the calling thread with the null renderer. A hung script freezes the caller,
 * so the bridge uses this only when asked (`engine: "inProcess"`), for tools such as the benchmark
 * grader that inspect the live game tree through `session`.
 */
export class InProcessHost implements HeadlessEngine {
  readonly kind = "headless" as const;
  readonly label = "headless (in the MCP process, no rendering)";
  readonly session: EditorSession;
  onRestart: ((method: string) => void) | null = null;
  onUserFile: ((path: string, text: string | null) => void) | null = null;
  onOps: ((ops: EditOp[], origin: unknown) => void) | null = null;
  private handler: ReturnType<typeof createRpcHandler>;
  private nextId = 1;

  constructor() {
    this.session = new EditorSession({
      modules: { "@loom/runtime": Loom },
      createPhysics: (g) => RapierPhysicsServer2D.create(g),
      renderer: new NullRenderer(),
    });
    this.session.userStorage.onChange((p, t) => this.onUserFile?.(p, t));
    this.handler = createRpcHandler(this.session, { kind: "headless" });
  }

  async call(method: HostMethod, params: Record<string, unknown> = {}, origin: unknown = null): Promise<RpcResult> {
    const r = await this.handler({ id: this.nextId++, method, params });
    if (r.ops?.length) this.onOps?.(r.ops, origin);
    if (!r.ok) throw new HostCallError(r.error);
    return r.result;
  }

  close(): void {
    this.session.stopGame();
  }
}

export interface HeadlessHostOptions {
  /** A call that takes longer than this is treated as a hung script: the worker is restarted. Default 20 s. */
  timeoutMs?: number;
}

let bundledWorker: Promise<string> | null = null;

/**
 * Path of the worker script. The built bridge ships dist/headless-worker.js next to itself; from
 * source (tests), the TypeScript entry is bundled once per process with esbuild.
 */
function workerScript(): Promise<string> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const built = path.join(here, "headless-worker.js");
  if (existsSync(built)) return Promise.resolve(built);
  bundledWorker ??= (async () => {
    const { build } = await import("esbuild");
    const out = await build({
      entryPoints: [path.join(here, "headless-worker.ts")],
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node20",
      write: false,
      external: ["esbuild", "typescript"],
      logLevel: "silent",
    });
    const file = path.join(mkdtempSync(path.join(tmpdir(), "loom-worker-")), "headless-worker.mjs");
    writeFileSync(file, out.outputFiles[0]!.text);
    return file;
  })();
  return bundledWorker;
}

/**
 * Runs the engine in a worker thread with the null renderer (no screenshots). User scripts run
 * there, so a script stuck in an endless loop can't freeze the MCP server: a call that takes
 * longer than `timeoutMs` terminates the worker, starts a fresh one and calls `onRestart`, which
 * the bridge uses to load the project and scene into it again.
 */
export class HeadlessHost implements HeadlessEngine {
  readonly kind = "headless" as const;
  readonly label = "headless (in a worker of the MCP process, no rendering)";
  readonly timeoutMs: number;
  /** Called after a hung worker was replaced by an empty one; `method` is the call that hung. */
  onRestart: ((method: string) => void) | null = null;
  /** Called with the edit ops a call made, before the call returns; `origin` is what was passed to call. */
  onOps: ((ops: EditOp[], origin: unknown) => void) | null = null;
  /** Called when the game writes (text) or deletes (null) a user:// file in the worker. */
  onUserFile: ((path: string, text: string | null) => void) | null = null;
  private worker: Promise<Worker>;
  private nextId = 1;
  private pending = new Map<number, { resolve: (r: RpcResult) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; origin: unknown }>();
  private closed = false;

  constructor(options: HeadlessHostOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 20000;
    this.worker = this.start();
  }

  private async start(): Promise<Worker> {
    const w = new Worker(await workerScript());
    w.on("message", (msg: RpcResponse | { type: string; path?: string; text?: string | null }) => {
      if (!("id" in msg)) {
        if (msg.type === "user_file" && typeof msg.path === "string") this.onUserFile?.(msg.path, msg.text ?? null);
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ops?.length) this.onOps?.(msg.ops, p.origin);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new HostCallError(msg.error));
    });
    w.on("error", (e) => this.failAll(`The headless engine crashed: ${e.message}`));
    await new Promise<void>((resolve, reject) => {
      const onReady = (m: { type?: string }) => {
        if (m.type !== "ready") return;
        w.off("message", onReady);
        resolve();
      };
      w.on("message", onReady);
      w.once("error", reject);
    });
    if (this.closed) await w.terminate();
    return w;
  }

  private failAll(message: string): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new HostCallError(message));
    }
    this.pending.clear();
  }

  /** `origin` is handed back with the ops this call makes (see onOps). */
  async call(method: HostMethod, params: Record<string, unknown> = {}, origin: unknown = null): Promise<RpcResult> {
    if (this.closed) throw new HostCallError("The headless engine is shut down.");
    const worker = await this.worker;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.hung(method), this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer, origin });
      worker.postMessage({ id, method, params });
    });
  }

  /** A call didn't come back in time: a script is most likely in an endless loop. */
  private hung(method: string): void {
    const old = this.worker;
    this.failAll(
      `The headless engine didn't answer "${method}" within ${this.timeoutMs / 1000} s, so it was restarted. ` +
        "A script is probably stuck in an endless loop (check while/for loops and recursion in process, physicsProcess, ready and signal handlers). " +
        "The project and scene are being reloaded from before this call; fix the script before calling it again.",
    );
    void old.then((w) => w.terminate());
    this.worker = this.start();
    this.onRestart?.(method);
  }

  close(): void {
    this.closed = true;
    this.failAll("The headless engine is shut down.");
    void this.worker.then((w) => w.terminate(), () => {});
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
  /** Scene sync messages from the tab (its UI's edits, resync requests). */
  onScene: ((msg: TabSceneMessage) => void) | null = null;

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
    if (msg.type === "scene_ops" || msg.type === "scene_resync") {
      this.onScene?.(msg as unknown as TabSceneMessage);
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
}
