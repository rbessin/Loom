/**
 * Loom agent benchmark. See bench/README.md and bench/RUNBOOK.md.
 *
 * Claude Code mode (no API key): a Claude Code session plays the agent with one subagent per task.
 *   pnpm bench prepare [--tasks a,b] [--runs n] [--browser]   make a run folder: empty projects + prompts
 *   pnpm bench serve <runDir>                                 serve each project's Loom tools (keep it running)
 *   pnpm bench grade <runDir>                                 check the saved projects, write report.md
 *
 * Other modes:
 *   pnpm bench dry-run [--tasks a,b] [--browser]              replay the reference solutions (harness self-test)
 *   pnpm bench api --model <id> [--effort e] [--tasks] [--runs] [--browser]   Messages API (needs ANTHROPIC_API_KEY)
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
import { grade, prepare, readManifest, serve } from "./session.ts";
import { ALL_TASKS as TASKS } from "./tasks/index.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: "string", default: process.env.LOOM_BENCH_MODEL ?? "claude-opus-5-5" },
    effort: { type: "string" },
    tasks: { type: "string" },
    runs: { type: "string", default: "1" },
    browser: { type: "boolean", default: false },
    "base-port": { type: "string", default: "7700" },
    "max-tool-calls": { type: "string" },
    "max-minutes": { type: "string" },
    out: { type: "string" },
    help: { type: "boolean", default: false },
  },
});
const [command, runDirArg] = positionals;

function fail(message: string): never {
  process.stderr.write(message + "\n");
  process.exit(1);
}

if (values.help || !command) {
  process.stdout.write(`pnpm bench <command> [options]   (see bench/RUNBOOK.md)

Claude Code mode, no API key:
  prepare               make a run folder (bench/results/<timestamp>/) with empty projects and agent prompts
  serve <runDir>        serve each project's Loom tools on its port, logging every call (keep it running)
  grade <runDir>        run the checks on the saved projects, write results.json and report.md

Other:
  dry-run               replay the reference solutions (harness self-test, no model)
  api                   Claude via the Messages API (needs ANTHROPIC_API_KEY; optional)

Options:
  --tasks <a,b>         subset of: ${TASKS.map((t) => t.id).join(", ")}
  --runs <n>            attempts per task (default 1)
  --browser             headless Chrome player tab, so screenshot works (needs pnpm build)
  --base-port <n>       prepare: first port (default 7700)
  --out <dir>           results folder
  --model <id>, --effort <level>, --max-tool-calls <n>, --max-minutes <n>   api only
`);
  process.exit(0);
}

const ids = values.tasks ? values.tasks.split(",").map((s) => s.trim()) : TASKS.map((t) => t.id);
const unknown = ids.filter((id) => !TASKS.some((t) => t.id === id));
if (unknown.length)
  fail(`Unknown task(s): ${unknown.join(", ")}. Tasks: ${TASKS.map((t) => t.id).join(", ")}.`);
const tasks = TASKS.filter((t) => ids.includes(t.id));
const runs = Math.max(1, Number(values.runs));
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const resultsRoot = path.join(import.meta.dirname, "..", "results");

const wantsBrowser =
  values.browser || (command === "serve" && !!runDirArg && readManifest(path.resolve(runDirArg)).browser);
let chrome: string | null = null;
if (wantsBrowser) {
  chrome = findChrome();
  if (!chrome) fail("--browser needs Chrome: set CHROME_PATH.");
}

function writeReport(outDir: string, records: RunRecord[], notes: string[]): void {
  writeFileSync(path.join(outDir, "results.json"), JSON.stringify(records, null, 2) + "\n");
  const report = renderReport(records, {
    title: `Loom agent benchmark, ${new Date().toISOString().slice(0, 10)}`,
    notes,
  });
  writeFileSync(path.join(outDir, "report.md"), report);
  const s = summarize(records);
  process.stdout.write(
    `\n${s.passed}/${s.runs} passed, mean check score ${Math.round(s.meanScore * 100)}%. Report: ${path.join(outDir, "report.md")}\n`,
  );
}

async function prepareCommand(): Promise<void> {
  const runDir = path.resolve(values.out ?? path.join(resultsRoot, stamp));
  const m = await prepare(runDir, tasks, {
    basePort: Number(values["base-port"]),
    browser: values.browser,
    runs,
  });
  process.stdout.write(
    `Prepared ${runDir}\n\nNext: pnpm bench serve ${runDir}   (keep it running), then one fresh subagent per prompt:\n`,
  );
  for (const e of m.entries) {
    process.stdout.write(
      `  ${e.task}#${e.attempt}  port ${e.port}  prompt ${path.join(runDir, e.prompt)}  ->  final message to ${path.join(runDir, e.agentReport)}\n`,
    );
  }
  process.exit(0);
}

async function serveCommand(): Promise<void> {
  if (!runDirArg) fail("Usage: pnpm bench serve <runDir>");
  const runDir = path.resolve(runDirArg);
  const close = await serve(runDir, chrome);
  const m = readManifest(runDir);
  process.stdout.write(
    `Serving ${m.entries.map((e) => `${e.task}#${e.attempt} on ${e.port}`).join(", ")}${chrome ? " (with screenshots)" : ""}. Stop with Ctrl+C.\n`,
  );
  const stop = async () => {
    await close();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}

async function gradeCommand(): Promise<void> {
  if (!runDirArg) fail("Usage: pnpm bench grade <runDir>");
  const runDir = path.resolve(runDirArg);
  const m = readManifest(runDir);
  const records = await grade(runDir);
  for (const r of records) {
    process.stdout.write(
      `${r.task}#${r.attempt}: ${r.passed ? "PASSED" : "FAILED"} ${r.checks.filter((c) => c.ok).length}/${r.checks.length} checks, ${r.toolCalls} calls, ${r.toolErrors} errors\n`,
    );
    for (const c of r.checks.filter((c) => !c.ok)) process.stdout.write(`   x ${c.name}: ${c.detail}\n`);
  }
  writeReport(runDir, records, [
    `Agent: ${m.agent}, one fresh subagent per task, tools called through bench/bin/loom.`,
    m.browser
      ? "Screenshots enabled (headless Chrome player tab)."
      : "Headless: the screenshot tool was hidden.",
  ]);
  process.exit(0);
}

async function modelCommand(dry: boolean): Promise<void> {
  const efforts = ["low", "medium", "high", "xhigh", "max"];
  if (values.effort && !efforts.includes(values.effort))
    fail(`--effort must be one of ${efforts.join(", ")}.`);
  if (!dry && !process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    fail("api mode needs ANTHROPIC_API_KEY. Without a key, use the Claude Code mode (bench/RUNBOOK.md).");
  }
  const outDir = path.resolve(
    values.out ?? path.join(resultsRoot, `${stamp}-${dry ? "dry-run" : values.model}`),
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
        ...(chrome
          ? { openWorkspace: () => openWorkspaceWithBrowser(chrome) }
          : { hideTools: ["screenshot"] }),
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
      writeFileSync(path.join(outDir, "results.json"), JSON.stringify(records, null, 2) + "\n");
    }
  }
  writeReport(outDir, records, [
    dry
      ? "Dry run: the agent is the scripted reference solution, so this checks the harness and graders, not a model."
      : `Messages API, effort: ${values.effort ?? "model default"}.`,
    chrome
      ? "Screenshots enabled (headless Chrome player tab)."
      : "Headless: the screenshot tool was hidden.",
  ]);
  // A dry run is a harness self-test: every reference must pass. Exit explicitly: the bridge leaves timers running.
  const s = summarize(records);
  process.exit(dry && s.passed < s.runs ? 1 : 0);
}

if (command === "prepare") await prepareCommand();
else if (command === "serve") await serveCommand();
else if (command === "grade") await gradeCommand();
else if (command === "dry-run" || command === "api") await modelCommand(command === "dry-run");
else fail(`Unknown command "${command}". Commands: prepare, serve, grade, dry-run, api.`);
