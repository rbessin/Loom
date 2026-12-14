import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, test } from "vitest";
import { grade, prepare, serve } from "../session.ts";
import { platformer } from "../tasks/platformer.ts";
import type { ToolFn } from "../types.ts";

const runDir = mkdtempSync(path.join(tmpdir(), "loom-bench-run-"));
afterAll(() => rmSync(runDir, { recursive: true, force: true }));

test("Claude Code mode: prepare, serve over HTTP, grade", async () => {
  const port = 7900 + Math.floor(Math.random() * 90);
  const m = await prepare(runDir, [platformer], { basePort: port, browser: false, runs: 1 });
  const prompt = readFileSync(path.join(runDir, m.entries[0]!.prompt), "utf8");
  expect(prompt).toContain(`bench/bin/loom ${port} <tool>`);
  expect(prompt).toContain("Acceptance contract");
  expect(prompt).toContain("Loom MCP server instructions");

  const close = await serve(runDir, null);
  // What bench/bin/loom does.
  const call = async (name: string, args: unknown) =>
    (await (
      await fetch(`http://127.0.0.1:${port}/call`, { method: "POST", body: JSON.stringify({ name, args }) })
    ).json()) as { text: string; isError: boolean };
  const t: ToolFn = async (name, args = {}) => {
    const r = await call(name, args);
    if (r.isError) throw new Error(r.text);
    return r.text;
  };
  expect((await call("add_node", { parent: "Nope", type: "Node2D" })).isError).toBe(true);
  expect((await call("screenshot", {})).text).toMatch(/Unknown tool "screenshot"/);
  await platformer.reference(t);
  await close();
  writeFileSync(
    path.join(runDir, m.entries[0]!.agentReport),
    "Built it.\n\nFRICTION:\n- groups need one call per node\n",
  );

  const [r] = await grade(runDir);
  expect(r!.checks.filter((c) => !c.ok)).toEqual([]);
  expect(r).toMatchObject({ passed: true, toolErrors: 2, friction: ["groups need one call per node"] });
  expect(r!.toolCalls).toBe(24);
  expect(r!.calls[0]).toMatchObject({ name: "add_node", isError: true });
});
