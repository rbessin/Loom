import { LoomError } from "./errors";
import type { Node } from "./Node";

export type SignalCallback<Args extends unknown[]> = (...args: Args) => unknown;

export interface ConnectOptions {
  /** Disconnect after the first emission. */
  oneShot?: boolean;
  /** Call at the end of the frame instead of synchronously. */
  deferred?: boolean;
  /**
   * Node that owns this connection; it's removed when that node is freed.
   * Defaults to the node whose lifecycle hook or signal handler is currently running.
   */
  owner?: Node | null;
}

export interface Connection<Args extends unknown[] = unknown[]> {
  readonly callback: SignalCallback<Args>;
  readonly oneShot: boolean;
  readonly deferred: boolean;
  readonly owner: Node | null;
  /** Set for connections made by the editor/MCP (serialized with the scene). */
  readonly target?: { readonly node: Node; readonly method: string };
}

/** Hooks the scene tree installs so signals can find the "current" node and defer calls. */
export const signalContext: {
  currentNode: Node | null;
  defer: ((fn: () => void) => void) | null;
  /** When set, errors thrown by handlers are reported here instead of propagating to the emitter. */
  reportError: ((error: unknown, where: string) => void) | null;
} = { currentNode: null, defer: null, reportError: null };

/**
 * A typed signal. Declare as a field on a node: `died = signal<[cause: string]>()`.
 * Emission is synchronous; the listener list is snapshotted, so connecting or
 * disconnecting while emitting is safe.
 */
export class Signal<Args extends unknown[] = []> {
  private connections: Connection<Args>[] = [];
  /** Set by the owning node when it discovers its signals. */
  name = "";
  emitter: Node | null = null;

  connect(callback: SignalCallback<Args>, options: ConnectOptions = {}): void {
    if (typeof callback !== "function") {
      throw new LoomError(`${this.describe()}.connect() expects a function, got ${typeof callback}.`);
    }
    if (this.isConnected(callback)) {
      throw new LoomError(
        `${this.describe()} is already connected to this callback. Use isConnected() to check first, or disconnect() before reconnecting.`,
      );
    }
    const owner = options.owner === undefined ? signalContext.currentNode : options.owner;
    const conn: Connection<Args> = {
      callback,
      oneShot: options.oneShot ?? false,
      deferred: options.deferred ?? false,
      owner,
    };
    this.connections.push(conn);
    if (owner && owner !== this.emitter) owner._trackIncoming(this);
  }

  /** Internal: connection to a node method by name (editor/MCP connections). */
  _connectTarget(node: Node, method: string, options: Omit<ConnectOptions, "owner"> = {}): void {
    const callback = ((...args: Args) => {
      const fn = (node as unknown as Record<string, unknown>)[method];
      if (typeof fn !== "function") {
        throw new LoomError(
          `${this.describe()} is connected to ${node.getPath()}.${method}, but that node has no method "${method}".`,
        );
      }
      return (fn as (...a: Args) => unknown).apply(node, args);
    }) as SignalCallback<Args>;
    this.connections.push({
      callback,
      oneShot: options.oneShot ?? false,
      deferred: options.deferred ?? false,
      owner: node,
      target: { node, method },
    });
    if (node !== this.emitter) node._trackIncoming(this);
  }

  _disconnectTarget(node: Node, method: string): boolean {
    const i = this.connections.findIndex((c) => c.target?.node === node && c.target.method === method);
    if (i < 0) return false;
    this.connections.splice(i, 1);
    return true;
  }

  disconnect(callback: SignalCallback<Args>): void {
    const i = this.connections.findIndex((c) => c.callback === callback);
    if (i < 0) {
      throw new LoomError(`${this.describe()} is not connected to that callback; nothing to disconnect.`);
    }
    this.connections.splice(i, 1);
  }

  isConnected(callback: SignalCallback<Args>): boolean {
    return this.connections.some((c) => c.callback === callback);
  }

  getConnections(): readonly Connection<Args>[] {
    return this.connections;
  }

  /** Removes every connection owned by `node`. Called when a node is freed. */
  _disconnectOwner(node: Node): void {
    this.connections = this.connections.filter((c) => c.owner !== node);
  }
  _disconnectAll(): void {
    this.connections = [];
  }

  emit(...args: Args): void {
    if (this.connections.length === 0) return;
    const snapshot = this.connections.slice();
    for (const conn of snapshot) {
      if (conn.oneShot) {
        const i = this.connections.indexOf(conn);
        if (i < 0) continue;
        this.connections.splice(i, 1);
      } else if (!this.connections.includes(conn)) {
        continue;
      }
      if (conn.deferred && signalContext.defer) {
        signalContext.defer(() => this.invoke(conn, args));
      } else {
        this.invoke(conn, args);
      }
    }
  }

  private invoke(conn: Connection<Args>, args: Args): void {
    const prev = signalContext.currentNode;
    signalContext.currentNode = conn.owner;
    try {
      conn.callback(...args);
    } catch (error) {
      if (!signalContext.reportError) throw error;
      const where = conn.target
        ? `${conn.target.node.getPath()}.${conn.target.method} (handler of ${this.describe()})`
        : `handler of ${this.describe()}`;
      signalContext.reportError(error, where);
    } finally {
      signalContext.currentNode = prev;
    }
  }

  describe(): string {
    return this.emitter ? `Signal ${this.emitter.getPath()}.${this.name}` : `Signal "${this.name || "(unbound)"}"`;
  }
}

/** Create a typed signal field: `died = signal<[cause: string]>()`. */
export function signal<Args extends unknown[] = []>(): Signal<Args> {
  return new Signal<Args>();
}
