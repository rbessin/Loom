import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Bridge, createMcpServer, SERVER_INSTRUCTIONS } from "@loom/mcp/dist";
import type { ToolFn } from "./types.ts";

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolResult {
  text: string;
  /** Base64 PNG (screenshot). */
  image?: string;
  isError: boolean;
}

export interface WorkspaceOptions {
  /** Project folder; a fresh temp folder by default. */
  dir?: string;
  /** Serve the player over HTTP on this port so a browser tab can attach (needed for screenshots). */
  port?: number;
}

/**
 * A fresh Loom project with the real MCP server in front of it, connected in-process.
 * This is exactly what `loom-mcp --project <dir>` gives an agent, minus stdio.
 */
export class Workspace {
  private readonly closers: (() => Promise<void>)[] = [];

  readonly dir: string;
  readonly bridge: Bridge;
  private readonly client: Client;
  readonly tools: McpToolDef[];
  readonly instructions: string;

  private constructor(
    dir: string,
    bridge: Bridge,
    client: Client,
    tools: McpToolDef[],
    instructions: string,
  ) {
    this.dir = dir;
    this.bridge = bridge;
    this.client = client;
    this.tools = tools;
    this.instructions = instructions;
  }

  static async open(options: WorkspaceOptions = {}): Promise<Workspace> {
    const dir = options.dir ?? mkdtempSync(path.join(tmpdir(), "loom-bench-"));
    const bridge = new Bridge({
      projectDir: dir,
      serve: options.port !== undefined,
      ...(options.port !== undefined ? { port: options.port } : {}),
      watch: false,
    });
    const server = createMcpServer(bridge);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "loom-bench", version: "0" });
    await Promise.all([server.connect(a), client.connect(b)]);
    await bridge.whenReady();
    const listed = await client.listTools();
    const tools = listed.tools.map((tl) => ({
      name: tl.name,
      description: tl.description ?? "",
      inputSchema: tl.inputSchema as Record<string, unknown>,
    }));
    return new Workspace(dir, bridge, client, tools, client.getInstructions() ?? SERVER_INSTRUCTIONS);
  }

  async call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    try {
      const r = (await this.client.callTool({ name, arguments: args })) as {
        content: { type: string; text?: string; data?: string }[];
        isError?: boolean;
      };
      const text = r.content
        .filter((c) => c.type === "text")
        .map((c) => c.text ?? "")
        .join("\n");
      const image = r.content.find((c) => c.type === "image")?.data;
      return { text, isError: r.isError === true, ...(image ? { image } : {}) };
    } catch (e) {
      // Protocol-level failures (unknown tool, schema validation) arrive as exceptions.
      return { text: (e as Error).message, isError: true };
    }
  }

  /** ToolFn that throws on tool errors (for reference solutions). */
  get t(): ToolFn {
    return async (name, args = {}) => {
      const r = await this.call(name, args);
      if (r.isError) throw new Error(`${name} ${JSON.stringify(args).slice(0, 200)}: ${r.text}`);
      return r.text;
    };
  }

  /** Runs `fn` when the workspace closes (e.g. close an attached browser). */
  onClose(fn: () => Promise<void>): void {
    this.closers.push(fn);
  }

  async close(): Promise<void> {
    for (const fn of this.closers) await fn().catch(() => undefined);
    await this.client.close();
    await this.bridge.close();
  }
}
