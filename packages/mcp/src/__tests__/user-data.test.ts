import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, expect, test } from "vitest";
import { Bridge } from "../bridge";
import { createMcpServer } from "../tools";

const open: { bridge: Bridge; client: Client }[] = [];
let dir: string;

async function start(projectDir: string) {
  const bridge = new Bridge({ projectDir, serve: false, watch: false });
  const server = createMcpServer(bridge);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  await bridge.whenReady();
  open.push({ bridge, client });
  return async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text?: string }[]; isError?: boolean };
    const text = r.content.map((c) => c.text ?? "").join("\n");
    return r.isError ? `ERROR: ${text}` : text;
  };
}

afterEach(async () => {
  for (const o of open.splice(0)) {
    await o.client.close();
    await o.bridge.close();
  }
  rmSync(dir, { recursive: true, force: true });
});

const GAME = `import { Node2D, loadData, saveData } from "@loom/runtime";
export class Game extends Node2D {
  runs = 0;
  ready() {
    const s = loadData<{ runs: number }>("user://save.json");
    this.runs = (s?.runs ?? 0) + 1;
    saveData("user://save.json", { runs: this.runs });
  }
}
`;

test("saves persist across plays and bridge restarts; user_data lists, reads, stages and clears them", async () => {
  dir = mkdtempSync(path.join(tmpdir(), "loom-user-"));
  let tool = await start(dir);
  await tool("new_scene", { path: "res://scenes/Main.scene.json", rootName: "Main" });
  expect(await tool("write_script", { path: "res://scripts/Game.ts", source: GAME })).toContain("Type check: OK");
  await tool("attach_script", { path: ".", script: "res://scripts/Game.ts" });
  await tool("save_scene");
  expect(await tool("user_data")).toBe("No user data saved yet (scripts save with saveData).");
  await tool("play");
  await tool("stop");
  await tool("play");
  expect(await tool("step", { frames: 1, watch: [".runs"] })).toContain(".runs = 2");
  await tool("stop");
  expect(await tool("user_data")).toMatch(/^user:\/\/save\.json {2}\(\d+ B\)$/);
  expect(JSON.parse(await tool("user_data", { action: "read", path: "user://save.json" }))).toEqual({ runs: 2 });
  const onDisk = path.join(dir, ".loom", "user", "save.json");
  expect(JSON.parse(readFileSync(onDisk, "utf8"))).toEqual({ runs: 2 });

  // A new bridge on the same folder starts from the saved file.
  for (const o of open.splice(0)) {
    await o.client.close();
    await o.bridge.close();
  }
  tool = await start(dir);
  await tool("play");
  expect(await tool("step", { frames: 1, watch: [".runs"] })).toContain(".runs = 3");
  await tool("stop");

  // Stage a save to test loading, then clear everything to test a first run.
  expect(await tool("user_data", { action: "write", path: "user://save.json", content: '{"runs": 41}' })).toContain("Wrote user://save.json");
  await tool("play");
  expect(await tool("step", { frames: 1, watch: [".runs"] })).toContain(".runs = 42");
  await tool("stop");
  expect(await tool("user_data", { action: "clear" })).toBe("Deleted 1 user file(s): user://save.json.");
  expect(existsSync(onDisk)).toBe(false);

  expect(await tool("user_data", { action: "read", path: "user://sav.json" })).toBe("ERROR: No user data at user://sav.json. Saved files: (none).");
  expect(await tool("user_data", { action: "write", path: "save.json", content: "{}" })).toContain(`"save.json" isn't a user:// path`);
  expect(await tool("user_data", { action: "delete", path: "user://save.json" })).toContain("No user data at user://save.json");
});
