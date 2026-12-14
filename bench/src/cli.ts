/**
 * Loom agent benchmark: a fresh agent builds each game through the Loom MCP tools, then scripted checks grade it.
 *
 *   pnpm build && pnpm bench --model claude-opus-5-5 [--tasks platformer,sokoban] [--runs 2] [--browser]
 *   pnpm bench --dry-run     replays the reference solutions instead of calling a model (no API key needed)
 *
 * Writes results.json, report.md and each finished project to bench/results/<timestamp>-<model>/.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { AgentModel } from "./agent.ts";
import { AnthropicModel, type Effort } from "./anthropic.ts";
import { findChrome, openWorkspaceWithBrowser } from "./browser.ts";
import { renderReport, summarize } from "./report.ts";
import { type RunRecord, runTask } from "./run.ts";
import { ScriptedModel } from "./scripted.ts";
import { TASKS } from "./tasks/index.ts";

const { values } = parseArgs({
  options: {
    model: { type: "string", default: process.env.LOOM_BENCH_MODEL ?? "claude-opus-5-5" },
    effort: { type: "string" },
    tasks: { type: "string" },
    runs: { type: "string", default: "1" },
    "dry-run": { type: "boolean", default: false },
    browser: { type: "boolean", default: false },
    "max-tool-calls": { type: "string" },
    "max-minutes": { type: "string" },
    out: { type: "string" },
    help: { type: "boolean", default: false },
  },
});

if (values.help) {
  process.stdout.write(`pnpm bench [options]
  --model <id>            Claude model (default claude-opus-5-5, or $LOOM_BENCH_MODEL)
  --effort <level>        low | medium | high | xhigh | max (default: the model's default)
  --tasks <a,b>           subset of: ${TASKS.map((t) => t.id).join(", ")}
  --runs <n>              attempts per task (default 1)
  --dry-run               replay the reference solutions instead of calling a model
  --browser               open the player in headless Chrome so screenshot works (needs pnpm build)
  --max-tool-calls <n>    per run (default 250)
  --max-minutes <n>       per run (default 40)
  --out <dir>             results folder (default bench/results/<timestamp>-<model>)
`);
  process.exit(0);
}

const ids = values.tasks ? values.tasks.split(",").map((s) => s.trim()) : TASKS.map((t) => t.id);
const unknown = ids.filter((id) => !TASKS.some((t) => t.id === id));
if (unknown.length) {
  process.stderr.write(
    `Unknown task(s): ${unknown.join(", ")}. Tasks: ${TASKS.map((t) => t.id).join(", ")}.\n`,
  );
  process.exit(1);
}
const tasks = TASKS.filter((t) => ids.includes(t.id));
const runs = Math.max(1, Number(values.runs));
const dry = values["dry-run"];
const efforts = ["low", "medium", "high", "xhigh", "max"];
if (values.effort && !efforts.includes(values.effort)) {
  process.stderr.write(`--effort must be one of ${efforts.join(", ")}.\n`);
  process.exit(1);
}
if (!dry && !process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
  process.stderr.write(
    "Set ANTHROPIC_API_KEY (or run `ant auth login` and set ANTHROPIC_PROFILE), or pass --dry-run to replay the reference solutions.\n",
  );
  process.exit(1);
}

let chrome: string | null = null;
if (values.browser) {
  chrome = findChrome();
  if (!chrome) {
    process.stderr.write("--browser needs Chrome: set CHROME_PATH.\n");
    process.exit(1);
  }
}

const label = dry ? "dry-run" : values.model;
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const outDir = path.resolve(
  values.out ?? path.join(import.meta.dirname, "..", "results", `${stamp}-${label}`),
);
mkdirSync(outDir, { recursive: true });

const records: RunRecord[] = [];
for (const task of tasks) {
  for (let attempt = 1; attempt <= runs; attempt++) {
    const model: AgentModel = dry
      ? new ScriptedModel("reference", task.reference)
      : new AnthropicModel(values.model, values.effort ? { effort: values.effort as Effort } : {});
    process.stdout.write(`\n== ${task.id} #${attempt} (${model.id})\n`);
    const rec = await runTask(task, model, {
      attempt,
      saveProjectsTo: path.join(outDir, "projects"),
      limits: {
        ...(values["max-tool-calls"] ? { maxToolCalls: Number(values["max-tool-calls"]) } : {}),
        ...(values["max-minutes"] ? { maxMinutes: Number(values["max-minutes"]) } : {}),
      },
      ...(chrome ? { openWorkspace: () => openWorkspaceWithBrowser(chrome) } : { hideTools: ["screenshot"] }),
      onCall: (c) =>
        process.stdout.write(
          `${String(c.index).padStart(4)} ${c.isError ? "ERR" : "ok "} ${c.name}${
            c.isError
              ? `: ${c.output
                  .split("\n")
                  .find((l) => l && !l.startsWith("Note:"))
                  ?.slice(0, 140)}`
              : ""
          }\n`,
        ),
    });
    records.push(rec);
    process.stdout.write(
      `-> ${rec.passed ? "PASSED" : "FAILED"} ${rec.checks.filter((c) => c.ok).length}/${rec.checks.length} checks, ${rec.toolCalls} calls, ${rec.toolErrors} errors, ended: ${rec.endReason}\n`,
    );
    for (const c of rec.checks.filter((c) => !c.ok)) process.stdout.write(`   x ${c.name}: ${c.detail}\n`);
    // Keep partial results if a later run crashes.
    writeFileSync(path.join(outDir, "results.json"), JSON.stringify(records, null, 2) + "\n");
  }
}

const notes = [
  dry
    ? "Dry run: the agent is the scripted reference solution, so this checks the harness and graders, not a model."
    : `Effort: ${values.effort ?? "model default"}.`,
  chrome
    ? "Screenshots enabled (headless Chrome player tab)."
    : "Headless: the screenshot tool was hidden (no browser tab).",
];
const report = renderReport(records, {
  title: `Loom agent benchmark, ${new Date().toISOString().slice(0, 10)}`,
  notes,
});
writeFileSync(path.join(outDir, "report.md"), report);
const s = summarize(records);
process.stdout.write(
  `\n${s.passed}/${s.runs} passed, mean score ${Math.round(s.meanScore * 100)}%. Report: ${path.join(outDir, "report.md")}\n`,
);
// A dry run is a harness self-test: every reference solution must pass. A model run always exits 0.
// (Exit explicitly: the bridge leaves timers that would keep Node alive.)
process.exit(dry && s.passed < s.runs ? 1 : 0);
