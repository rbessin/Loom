import { cpSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { AgentModel, ToolOutcome, Usage } from "./agent.ts";
import { addUsage, parseFriction, systemPrompt, ZERO_USAGE } from "./agent.ts";
import type { CallRecord, StuckPoint } from "./metrics.ts";
import { findStuckPoints, summarizeInput } from "./metrics.ts";
import { Probe } from "./probe.ts";
import type { BenchTask, CheckItem } from "./types.ts";
import { CheckReport } from "./types.ts";
import { Workspace } from "./workspace.ts";

export interface RunLimits {
  /** Stop after this many tool calls. */
  maxToolCalls: number;
  /** Stop after this many model turns. */
  maxTurns: number;
  /** Wall-clock limit for the agent (grading not included). */
  maxMinutes: number;
}

export const DEFAULT_LIMITS: RunLimits = { maxToolCalls: 250, maxTurns: 250, maxMinutes: 40 };

export type EndReason =
  | "done"
  | "max_tool_calls"
  | "max_turns"
  | "timeout"
  | "refusal"
  | "max_tokens"
  | "model_error"
  | "script_error";

export interface RunRecord {
  task: string;
  model: string;
  /** 1-based repeat number. */
  attempt: number;
  startedAt: string;
  agentMs: number;
  turns: number;
  endReason: EndReason;
  endDetail: string;
  calls: CallRecord[];
  toolCalls: number;
  toolErrors: number;
  usage: Usage;
  finalText: string;
  friction: string[];
  stuck: StuckPoint[];
  passed: boolean;
  score: number;
  checks: CheckItem[];
  /** Where the agent's project was copied, relative to the results folder. */
  projectCopy: string | null;
}

export interface RunOptions {
  limits?: Partial<RunLimits>;
  attempt?: number;
  /** Copy the finished project here (a subfolder per run). */
  saveProjectsTo?: string;
  /** Hide tools from the agent (screenshot without a browser). */
  hideTools?: string[];
  /** Called after every tool call (progress output). */
  onCall?: (c: CallRecord) => void;
  /** Opens the workspace (lets the CLI attach a browser for screenshots). */
  openWorkspace?: () => Promise<Workspace>;
}

/** Runs a task's checks against a saved project folder. Never throws: a project that can't load fails a check. */
export async function gradeProject(task: BenchTask, dir: string): Promise<CheckReport> {
  const report = new CheckReport();
  let probe: Probe | null = null;
  try {
    probe = await Probe.open(dir);
    await task.check(probe, report);
  } catch (e) {
    report.fail("grader could load the project", (e as Error).message.split("\n")[0] ?? "");
  } finally {
    await probe?.close().catch(() => undefined);
  }
  return report;
}

/** Has one agent build one task through the Loom MCP tools, then grades the saved project. */
export async function runTask(
  task: BenchTask,
  model: AgentModel,
  options: RunOptions = {},
): Promise<RunRecord> {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const ws = options.openWorkspace ? await options.openWorkspace() : await Workspace.open();
  const tools = ws.tools.filter((t) => !options.hideTools?.includes(t.name));
  const allowed = new Set(tools.map((t) => t.name));
  const startedAt = new Date();
  const deadline = startedAt.getTime() + limits.maxMinutes * 60_000;
  const calls: CallRecord[] = [];
  let usage = ZERO_USAGE;
  let turns = 0;
  let endReason: EndReason = "done";
  let endDetail = "";
  let finalText = "";
  let results: ToolOutcome[] = [];

  try {
    const session = model.start({ system: systemPrompt(ws.instructions), prompt: task.prompt, tools });
    for (;;) {
      if (turns >= limits.maxTurns) {
        endReason = "max_turns";
        break;
      }
      if (Date.now() > deadline) {
        endReason = "timeout";
        break;
      }
      let turn;
      try {
        turn = await session.next(results);
      } catch (e) {
        endReason = "model_error";
        endDetail = (e as Error).message;
        break;
      }
      turns++;
      usage = addUsage(usage, turn.usage);
      if (turn.text) finalText = turn.text;
      if (turn.done) {
        if (
          turn.stopReason === "refusal" ||
          turn.stopReason === "max_tokens" ||
          turn.stopReason === "script_error"
        ) {
          endReason = turn.stopReason;
          endDetail = turn.text.slice(0, 500);
        }
        break;
      }
      results = [];
      for (const call of turn.calls) {
        const t0 = Date.now();
        const r = allowed.has(call.name)
          ? await ws.call(call.name, call.input)
          : { text: `Unknown tool "${call.name}".`, isError: true };
        const rec: CallRecord = {
          index: calls.length + 1,
          turn: turns,
          name: call.name,
          input: summarizeInput(call.input),
          isError: r.isError,
          output: r.isError ? r.text.slice(0, 1500) : r.text.slice(0, 300),
          ms: Date.now() - t0,
        };
        calls.push(rec);
        options.onCall?.(rec);
        results.push({
          id: call.id,
          name: call.name,
          text: r.text,
          isError: r.isError,
          ...("image" in r && r.image ? { image: r.image } : {}),
        });
      }
      if (calls.length >= limits.maxToolCalls) {
        endReason = "max_tool_calls";
        break;
      }
    }
  } finally {
    await ws.close();
  }
  const agentMs = Date.now() - startedAt.getTime();

  const report = await gradeProject(task, ws.dir);
  let projectCopy: string | null = null;
  if (options.saveProjectsTo) {
    const name = `${task.id}-${options.attempt ?? 1}`;
    const dest = path.join(options.saveProjectsTo, name);
    mkdirSync(options.saveProjectsTo, { recursive: true });
    cpSync(ws.dir, dest, { recursive: true });
    projectCopy = path.join("projects", name);
  }
  // Bridge.close() doesn't cancel its startup type-check timer, which throws if the folder is gone: let it run first.
  await new Promise((r) => setTimeout(r, 20));
  rmSync(ws.dir, { recursive: true, force: true });

  const stuck = findStuckPoints(calls);
  if (endReason !== "done")
    stuck.push({
      kind: "budget",
      from: calls.length,
      to: calls.length,
      tools: [],
      summary: `run ended: ${endReason}${endDetail ? ` (${endDetail.slice(0, 200)})` : ""}`,
    });
  return {
    task: task.id,
    model: model.id,
    attempt: options.attempt ?? 1,
    startedAt: startedAt.toISOString(),
    agentMs,
    turns,
    endReason,
    endDetail,
    calls,
    toolCalls: calls.length,
    toolErrors: calls.filter((c) => c.isError).length,
    usage,
    finalText,
    friction: parseFriction(finalText),
    stuck,
    passed: report.passed,
    score: report.score,
    checks: report.items,
    projectCopy,
  };
}
