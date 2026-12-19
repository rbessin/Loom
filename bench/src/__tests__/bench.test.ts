import { describe, expect, test } from "vitest";
import { parseFriction } from "../agent.ts";
import { type CallRecord, errorKind, findStuckPoints } from "../metrics.ts";
import { renderReport } from "../report.ts";
import { runTask } from "../run.ts";
import { callList, ScriptedModel } from "../scripted.ts";
import { TASKS } from "../tasks/index.ts";

describe("graders", () => {
  for (const task of TASKS) {
    test(`${task.id}: the reference solution passes every check`, async () => {
      const r = await runTask(task, new ScriptedModel("reference", task.reference), {
        hideTools: ["screenshot"],
      });
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
      expect(r.checks.length).toBeGreaterThanOrEqual(6);
      expect(r).toMatchObject({ passed: true, toolErrors: 0, endReason: "done" });
    });

    test(`${task.id}: an empty project fails with readable reasons`, async () => {
      const r = await runTask(task, new ScriptedModel("idle", callList([])));
      expect(r.passed).toBe(false);
      expect(r.score).toBe(0);
      for (const c of r.checks) expect(c.detail.length).toBeGreaterThan(0);
      expect(r.checks[0]!.detail).toMatch(/main scene/);
    });
  }
});

describe("harness", () => {
  test("records errors, unknown tools and stuck points", async () => {
    const script = callList([
      ["new_scene", { path: "res://scenes/Main.scene.json", rootName: "Level", main: true }],
      ["add_node", { parent: "Nope", type: "Node2D" }],
      ["add_node", { parent: "Nope", type: "Node2D" }],
      ["set_prop", { path: "Missing", prop: "x", value: 1 }],
      ["teleport", {}],
      ["get_tree", {}],
    ]);
    const r = await runTask(TASKS[0]!, new ScriptedModel("errors", script));
    expect(r.toolCalls).toBe(6);
    expect(r.toolErrors).toBe(4);
    expect(r.calls[4]).toMatchObject({ name: "teleport", isError: true, output: 'Unknown tool "teleport".' });
    expect(r.calls[1]!.output).toMatch(/Nope/);
    const kinds = r.stuck.map((s) => s.kind);
    expect(kinds).toContain("error-streak");
    expect(kinds).toContain("repeated-failure");
    expect(r.endReason).toBe("done");
  });

  test("stops at the tool-call budget", async () => {
    const script = callList(
      Array.from({ length: 10 }, () => ["get_status", {}] as [string, Record<string, unknown>]),
    );
    const r = await runTask(TASKS[0]!, new ScriptedModel("loop", script), { limits: { maxToolCalls: 3 } });
    expect(r.toolCalls).toBe(3);
    expect(r.endReason).toBe("max_tool_calls");
    expect(r.stuck.at(-1)).toMatchObject({ kind: "budget" });
  });

  test("report lists the scoreboard, errors and friction", async () => {
    const script = callList([["add_node", { parent: "Nope", type: "Node2D" }]]);
    const r = await runTask(
      TASKS[0]!,
      new ScriptedModel(
        "one",
        script,
        "Gave up.\n\nFRICTION:\n- set_prop docs are thin\n- no way to spawn a scene from a script",
      ),
    );
    const md = renderReport([r], { title: "Test" });
    expect(md).toContain("| platformer | 1 | no |");
    expect(md).toContain("## Errors by kind");
    expect(md).toContain("| 1 | add_node: No scene is open.");
    expect(md).toContain("no way to spawn a scene from a script");
  });
});

describe("metrics", () => {
  const call = (index: number, isError: boolean, output = "", name = "set_prop"): CallRecord => ({
    index,
    turn: index,
    name,
    input: { path: `P${index}` },
    isError,
    output,
    ms: 1,
  });

  test("errorKind blanks names, paths and numbers", () => {
    expect(errorKind("set_prop", 'No node at "/Level/Plyer". Did you mean "/Level/Player"?')).toBe(
      errorKind("set_prop", 'No node at "/Arena/Foo". Did you mean "/Arena/Bar"?'),
    );
    expect(errorKind("step", "Note: x\n\nres://scripts/A.ts:12:4 error")).toBe("step: res://… error");
  });

  test("findStuckPoints: streaks of 3+, and recurring errors", () => {
    const calls = [
      call(1, true, "a"),
      call(2, true, "b"),
      call(3, false),
      call(4, true, "E 1"),
      call(5, true, "E 2"),
      call(6, true, "E 3"),
    ];
    const stuck = findStuckPoints(calls);
    expect(stuck.filter((s) => s.kind === "error-streak")).toEqual([
      expect.objectContaining({ from: 4, to: 6 }),
    ]);
    expect(stuck.filter((s) => s.kind === "recurring-error")).toEqual([
      expect.objectContaining({ summary: "3x set_prop: E N" }),
    ]);
  });

  test("parseFriction reads the FRICTION section", () => {
    expect(parseFriction("Built it.\n\n**FRICTION:**\n- one\n* two\nnot a bullet")).toEqual(["one", "two"]);
    expect(parseFriction("FRICTION:\n- none")).toEqual([]);
    expect(parseFriction("no section")).toEqual([]);
  });
});
