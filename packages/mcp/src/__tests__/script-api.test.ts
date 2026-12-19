import { expect, test } from "vitest";
import { scriptApi } from "../tools";

test("get_script_api lists pages and serves signatures", () => {
  const index = scriptApi();
  for (const n of ["Vector2", "Color", "SceneTree", "Input", "RandomNumberGenerator", "globals"]) expect(index).toContain(`- ${n}:`);
  expect(scriptApi("Color")).toMatch(/static parse\(input: string\): Color \| null/);
  expect(scriptApi("scenetree")).toContain("getNodesInGroup<T extends Node = Node>(group: string)");
  expect(scriptApi("globals")).toContain("randfRange(");
});

test("get_script_api errors point to the right place", () => {
  expect(() => scriptApi("Colour")).toThrow(/No script API page "Colour". Did you mean "Color"\?/);
  expect(scriptApi("CharacterBody2D")).toContain('is a node type: use list_node_types {"type": "CharacterBody2D"}');
});
