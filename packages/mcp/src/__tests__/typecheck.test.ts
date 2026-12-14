import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { Project } from "../project";
import { SCRIPT_STRICTNESS, ScriptTypeChecker } from "../typecheck";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const options = (rel: string) => (JSON.parse(readFileSync(path.join(repo, rel), "utf8")) as { compilerOptions: Record<string, unknown> }).compilerOptions;

test("script strictness matches the repo's tsconfig, minus noImplicitOverride (examples/tsconfig.json)", () => {
  const merged = { ...options("tsconfig.base.json"), ...options("examples/tsconfig.json") };
  for (const [flag, value] of Object.entries(SCRIPT_STRICTNESS)) expect([flag, merged[flag]]).toEqual([flag, value]);
  expect(merged.noImplicitOverride).toBe(false);
});

function check(source: string): string[] {
  const root = mkdtempSync(path.join(tmpdir(), "loom-tc-"));
  mkdirSync(path.join(root, "scripts"));
  writeFileSync(path.join(root, "scripts", "S.ts"), source);
  return new ScriptTypeChecker(new Project(root)).check("res://scripts/S.ts");
}

test("lifecycle methods need no override; strict null and index checks apply", () => {
  expect(
    check(`import { Node2D } from "@loom/runtime";
export default class S extends Node2D {
  ready() {}
  process(delta: number) { this.position.x += delta; }
}
`),
  ).toEqual([]);
  const errors = check(`import { Node2D } from "@loom/runtime";
export default class S extends Node2D {
  items: number[] = [];
  ready() {
    const first: number = this.items[0];
    this.getNodeOrNull("Missing").queueFree();
  }
}
`);
  expect(errors.join("\n")).toMatch(/S\.ts:5:\d+: Type 'number \| undefined' is not assignable to type 'number'/);
  expect(errors.join("\n")).toMatch(/S\.ts:6:\d+: .*possibly 'null'/);
});
