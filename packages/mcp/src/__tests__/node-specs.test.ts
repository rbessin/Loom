import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Bridge } from "../bridge";
import { createMcpServer } from "../tools";

let dir: string;
let bridge: Bridge;
let client: Client;

async function call(
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ text: string; isError: boolean }> {
  const r = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text?: string }[];
    isError?: boolean;
  };
  return { text: r.content.map((c) => c.text ?? "").join("\n"), isError: r.isError === true };
}
async function tool(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const r = await call(name, args);
  if (r.isError) throw new Error(r.text);
  return r.text;
}
async function toolError(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const r = await call(name, args);
  if (!r.isError) throw new Error(`expected ${name} to fail but got: ${r.text}`);
  return r.text;
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "loom-specs-"));
  bridge = new Bridge({ projectDir: dir, serve: false, watch: false });
  const server = createMcpServer(bridge);
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  await bridge.whenReady();
  await tool("new_scene", { path: "res://scenes/Main.scene.json", rootName: "Main" });
});

afterAll(async () => {
  await client.close();
  await bridge.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("node specs and tool arguments", () => {
  test("add_node and its children take groups, saved with the scene", async () => {
    const out = await tool("add_node", {
      parent: ".",
      type: "StaticBody2D",
      name: "Brick",
      groups: ["bricks", "solid"],
      children: [
        { type: "CollisionShape2D", props: { size: [40, 16] } },
        { type: "Area2D", name: "Hitbox", groups: ["hurtboxes"], children: [{ type: "CollisionShape2D" }] },
      ],
    });
    expect(out).toContain("Brick (StaticBody2D) groups=[bricks,solid]");
    expect(out).toContain("Hitbox (Area2D) groups=[hurtboxes]");
    expect(await tool("add_node", { parent: ".", type: "Node2D", name: "Marker", groups: ["markers"] })).toBe(
      "Added /Main/Marker (Node2D, groups markers).",
    );
    await tool("save_scene");
    const file = JSON.parse(readFileSync(path.join(dir, "scenes", "Main.scene.json"), "utf8")) as {
      nodes: { name: string; groups?: string[] }[];
    };
    expect(file.nodes.find((n) => n.name === "Brick")!.groups).toEqual(["bricks", "solid"]);
    // One undo step removes the node and its groups.
    await tool("undo");
    await tool("undo");
    expect(await tool("get_tree")).not.toContain("Brick");
  });

  test("instance_scene takes groups", async () => {
    await tool("new_scene", {
      path: "res://scenes/Coin.scene.json",
      rootType: "Area2D",
      rootName: "Coin",
      discardChanges: true,
    });
    await tool("save_scene");
    await tool("open_scene", { path: "res://scenes/Main.scene.json" });
    await tool("instance_scene", {
      parent: ".",
      scene: "res://scenes/Coin.scene.json",
      name: "Coin1",
      groups: ["coins"],
    });
    expect(await tool("get_tree")).toMatch(
      /Coin1 \(instance res:\/\/scenes\/Coin\.scene\.json\).*groups=\[coins\]/,
    );
  });

  test("unknown keys are errors that list what's valid", async () => {
    expect(await toolError("add_node", { parent: ".", type: "Node2D", grups: ["x"] })).toBe(
      'add_node has no argument "grups". Did you mean "groups"? add_node takes: parent, type, name, props, script, groups, index, children.',
    );
    expect(await toolError("get_tree", { depht: 1 })).toMatch(
      /get_tree has no argument "depht"\. Did you mean "depth"\?/,
    );
    expect(await toolError("get_status", { verbose: true })).toBe(
      'get_status has no argument "verbose". get_status takes no arguments.',
    );
    expect(
      await toolError("add_node", {
        parent: ".",
        type: "Node2D",
        children: [{ type: "ColorRect", position: [1, 2] }],
      }),
    ).toBe(
      'Unknown key "position" in the node spec for ColorRect under /Main/Node2D. "position" is a prop of ColorRect: put it inside "props", e.g. "props": {"position": ...}. A node spec takes: type, name, props, script, groups, children.',
    );
    expect(
      await toolError("add_node", {
        parent: ".",
        type: "Node2D",
        children: [{ type: "ColorRect", chidlren: [] }],
      }),
    ).toMatch(/Unknown key "chidlren" .* Did you mean "children"\?/);
    expect(await toolError("add_node", { parent: ".", type: "Node2D", groups: [""] })).toMatch(
      /"groups" of \/Main\/Node2D must be a list of group names/,
    );
    // Nothing was added by the failed calls.
    expect(await tool("get_tree")).not.toMatch(/Node2D \(Node2D\)/);
  });
});
