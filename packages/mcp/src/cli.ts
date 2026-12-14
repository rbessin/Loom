#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROJECT_FILE } from "@loom/runtime";
import { Bridge } from "./bridge";
import { exportWeb } from "./export";
import { Project } from "./project";
import { createMcpServer } from "./tools";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

if (process.argv.includes("--help")) {
  process.stderr.write(`loom-mcp [--project <dir>] [--port <n>] [--no-serve]
loom-mcp export [--project <dir>] [--out <dir>]

Runs the Loom MCP server over stdio. Agents get tools to build and run games in the project
folder (default: current directory). Open the printed URL in Chrome/Edge to watch the game and
enable screenshots.

"export" writes the game as a static website (default <project>/export/web).
`);
  process.exit(0);
}

if (process.argv[2] === "export") {
  const dir = path.resolve(arg("project") ?? process.cwd());
  if (!existsSync(path.join(dir, PROJECT_FILE))) {
    process.stderr.write(`${dir} has no ${PROJECT_FILE}, so it isn't a Loom project. Pass --project <dir>.\n`);
    process.exit(1);
  }
  try {
    const gameDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../player/dist/game");
    const r = await exportWeb(new Project(dir), gameDir, arg("out"));
    process.stdout.write(`Exported to ${r.outDir} (${r.scenes} scenes, ${r.scripts} scripts, ${r.assets} asset files).\n`);
    process.exit(0);
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    process.exit(1);
  }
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
