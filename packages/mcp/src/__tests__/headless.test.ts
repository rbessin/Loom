import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Bridge } from "../bridge";
import { createMcpServer } from "../tools";

let dir: string;
let bridge: Bridge;
let client: Client;

async function tool(
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ text: string; isError: boolean }> {
  const r = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text?: string }[];
    isError?: boolean;
  };
  return {
    text: r.content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("\n"),
    isError: r.isError === true,
  };
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "loom-"));
  bridge = new Bridge({ projectDir: dir, serve: false, watch: false, engineTimeoutMs: 1500 });
  const server = createMcpServer(bridge);
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  await bridge.whenReady();
});

afterAll(async () => {
  await bridge.close();
  rmSync(dir, { recursive: true, force: true });
});

const SPIN = `import { Node2D, prop } from "@loom/runtime";

export class Spin extends Node2D {
  @prop hang = false;
  physicsProcess() {
    this.rotation += 0.1;
    while (this.hang) {
      // An endless loop, the classic agent mistake.
    }
  }
}
`;

test("a script stuck in an endless loop restarts the headless engine instead of freezing the bridge", async () => {
  await tool("new_scene", { path: "res://scenes/Main.scene.json", rootName: "Level" });
  expect((await tool("write_script", { path: "res://scripts/Spin.ts", source: SPIN })).isError).toBe(false);
  await tool("add_node", { parent: ".", type: "Node2D", name: "Spinner", script: "res://scripts/Spin.ts" });
  await tool("play");
  expect((await tool("step", { frames: 5 })).isError).toBe(false);

  await tool("set_prop", { path: "Spinner", prop: "hang", value: true, source: "game" });
  const hung = await tool("step", { frames: 1 });
  expect(hung.isError).toBe(true);
  expect(hung.text).toContain('didn\'t answer "step" within 1.5 s, so it was restarted');
  expect(hung.text).toContain("endless loop");

  // The bridge still answers, and the scene, its script and the stepped game came back.
  const status = await tool("get_status");
  expect(status.text).toContain('was restarted after "step" hung');
  expect(status.text).toContain("res://scenes/Main.scene.json");
  expect((await tool("get_tree")).text).toContain("Spinner");
  const tree = await tool("get_tree", { source: "game" });
  expect(tree.isError).toBe(false);
  expect(tree.text).toContain("Spinner");
}, 20000);
