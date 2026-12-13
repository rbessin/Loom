#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Bridge } from "./bridge";
import { createMcpServer } from "./tools";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

if (process.argv.includes("--help")) {
  process.stderr.write(`loom-mcp [--project <dir>] [--port <n>] [--no-serve]

Runs the Loom MCP server over stdio. Agents get tools to build and run games in the project
folder (default: current directory). Open the printed URL in Chrome/Edge to watch the game and
enable screenshots.
`);
  process.exit(0);
}

const bridge = new Bridge({
  projectDir: arg("project") ?? process.cwd(),
  port: Number(arg("port") ?? 7357),
  serve: !process.argv.includes("--no-serve"),
});
const server = createMcpServer(bridge);
await server.connect(new StdioServerTransport());
await bridge.whenReady();

const shutdown = async () => {
  await bridge.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("close", shutdown);
