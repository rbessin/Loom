import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { Project } from "../project";
import { ScriptTypeChecker } from "../typecheck";

test("describeApi lists methods with signatures", () => {
  const c = new ScriptTypeChecker(new Project(mkdtempSync(path.join(tmpdir(), "loom-api-"))));
  const out = c.describeApi("CharacterBody2D")!;
  expect(out).toContain("moveAndSlide(): boolean");
  expect(out).toContain("getFloorCollider(): CollisionObject2D");
  expect(out).toContain('also has everything from CollisionObject2D');
  expect(out).not.toContain("_afterPhysicsStep");
});
