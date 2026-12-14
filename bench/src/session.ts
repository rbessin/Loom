/**
 * Claude Code mode: no API key. `prepare` makes a run folder with an empty project and a prompt per task,
 * `serve` exposes each project's Loom MCP tools on a local port (logging every call), a fresh Claude Code
 * subagent per task builds the game by calling the tools through bench/bin/loom, and `grade` runs the
 * checks on the saved projects and writes the report. See bench/RUNBOOK.md.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { parseFriction, ZERO_USAGE } from "./agent.ts";
import { openWorkspaceWithBrowser } from "./browser.ts";
import type { CallRecord } from "./metrics.ts";
import { findStuckPoints, summarizeInput } from "./metrics.ts";
import type { RunRecord } from "./run.ts";
import { gradeProject } from "./run.ts";
import { ALL_TASKS as TASKS } from "./tasks/index.ts";
import type { BenchTask } from "./types.ts";
import { Workspace } from "./workspace.ts";

export const REPO = path.resolve(import.meta.dirname, "..", "..");
const LOOM_BIN = path.join(REPO, "bench", "bin", "loom");

export interface RunEntry {
  task: string;
  attempt: number;
  port: number;
  /** All paths relative to the run folder. */
  project: string;
  prompt: string;
  log: string;
  /** Where the orchestrator saves the agent's final message. */
  agentReport: string;
}

export interface RunManifest {
  createdAt: string;
  /** Who played the agent, e.g. "Claude Code subagent (claude-opus-5-5)". Set by the orchestrator. */
  agent: string;
  browser: boolean;
  entries: RunEntry[];
}

/** What the subagent is told. It gets nothing else. */
export function agentPrompt(task: BenchTask, port: number, serverInstructions: string): string {
  const loom = `${LOOM_BIN} ${port}`;
  return `You are building a game with Loom, a 2D game engine controlled through its MCP tools. In this session you call those tools from Bash:

    ${loom} <tool> '<json arguments>'

or, for arguments with quotes or newlines (scripts), with the JSON on stdin:

    ${loom} write_script <<'JSON'
    {"path": "res://scripts/Player.ts", "source": "import { CharacterBody2D } from \\"@loom/runtime\\";\\n..."}
    JSON

\`${loom} tools\` lists every tool with its description and JSON argument schema; read it first. A call prints the tool's result. A failed call prints the error and exits with status 1. \`screenshot\` saves a PNG and prints its path, which you can look at with the Read tool.

Rules:
- Build and test the game only through these tools. Do not read, search or run anything else on this machine: the Loom repository's sources, tests, examples and benchmark files are off limits (reading them would invalidate the benchmark). Don't write the project's files directly either; use the tools (write_script, write_file, edit_file, ...).
- Work autonomously; nobody will answer questions. Test your game yourself with play / step / send_input and the game-state tools, and save everything before you finish.
- When you're done, reply with a short summary, then a section that starts with the line "FRICTION:" listing, one per line starting with "- ", anything about Loom's tools, error messages, engine API or docs that slowed you down, confused you or needed a workaround (or "- none").

# Loom MCP server instructions

${serverInstructions}

# Your task

${task.prompt}
`;
}

/** Creates the run folder: run.json, an empty project, a log path and a prompt per task. */
export async function prepare(
  runDir: string,
  tasks: readonly BenchTask[],
  options: { basePort: number; browser: boolean; runs: number },
): Promise<RunManifest> {
  mkdirSync(runDir, { recursive: true });
  // The server instructions are what an MCP client shows the agent; read them from a throwaway workspace.
  const probe = await Workspace.open();
  const instructions = probe.instructions;
  await probe.close();
  const entries: RunEntry[] = [];
  let port = options.basePort;
  for (const task of tasks) {
    for (let attempt = 1; attempt <= options.runs; attempt++) {
      const name = `${task.id}-${attempt}`;
      const e: RunEntry = {
        task: task.id,
        attempt,
        port: port++,
        project: `projects/${name}`,
        prompt: `prompts/${name}.md`,
        log: `logs/${name}.jsonl`,
        agentReport: `agents/${name}.md`,
      };
      for (const d of ["projects", "prompts", "logs", "agents"])
        mkdirSync(path.join(runDir, d), { recursive: true });
      mkdirSync(path.join(runDir, e.project), { recursive: true });
      writeFileSync(path.join(runDir, e.prompt), agentPrompt(task, e.port, instructions));
      entries.push(e);
    }
  }
  const manifest: RunManifest = {
    createdAt: new Date().toISOString(),
    agent: "Claude Code subagent",
    browser: options.browser,
    entries,
  };
  writeFileSync(path.join(runDir, "run.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

export function readManifest(runDir: string): RunManifest {
  const file = path.join(runDir, "run.json");
  if (!existsSync(file)) throw new Error(`${file} doesn't exist. Create the run with: pnpm bench prepare`);
  return JSON.parse(readFileSync(file, "utf8")) as RunManifest;
}

interface LoggedCall extends CallRecord {
  at: string;
}

/**
 * Serves every project of a run: one Loom workspace per entry, each answering `POST /call {name, args}` on its
 * own port (what bench/bin/loom talks to) and appending each call to the entry's log. Resolves once all listen.
 */
export async function serve(runDir: string, chromePath: string | null): Promise<() => Promise<void>> {
  const manifest = readManifest(runDir);
  const closers: (() => Promise<void>)[] = [];
  for (const e of manifest.entries) {
    const dir = path.join(runDir, e.project);
    const ws = chromePath ? await openWorkspaceWithBrowser(chromePath, dir) : await Workspace.open({ dir });
    const hidden = chromePath ? [] : ["screenshot"];
    const tools = ws.tools.filter((t) => !hidden.includes(t.name));
    const logFile = path.join(runDir, e.log);
    const shots = path.join(runDir, "screenshots");
    let n = 0;
    const server: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        void (async () => {
          const reply = (status: number, body: unknown) => {
            res.writeHead(status, { "content-type": "application/json" });
            res.end(JSON.stringify(body));
          };
          if (req.url === "/tools") return reply(200, { tools, instructions: ws.instructions });
          if (req.url !== "/call") return reply(404, { error: "POST /call or GET /tools" });
          let body: { name?: unknown; args?: unknown };
          try {
            body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          } catch (err) {
            return reply(400, {
              text: `The arguments aren't valid JSON: ${(err as Error).message}`,
              isError: true,
            });
          }
          const name = String(body.name ?? "");
          const args = (body.args && typeof body.args === "object" ? body.args : {}) as Record<
            string,
            unknown
          >;
          const t0 = Date.now();
          const known = tools.some((t) => t.name === name);
          const r = known
            ? await ws.call(name, args)
            : {
                text: `Unknown tool "${name}". Tools: ${tools.map((t) => t.name).join(", ")}.`,
                isError: true,
              };
          const rec: LoggedCall = {
            index: ++n,
            turn: n,
            name,
            input: summarizeInput(args),
            isError: r.isError,
            output: r.isError ? r.text.slice(0, 1500) : r.text.slice(0, 300),
            ms: Date.now() - t0,
            at: new Date(t0).toISOString(),
          };
          appendFileSync(logFile, JSON.stringify(rec) + "\n");
          let imagePath: string | undefined;
          if ("image" in r && r.image) {
            mkdirSync(shots, { recursive: true });
            imagePath = path.join(shots, `${e.task}-${e.attempt}-${n}.png`);
            writeFileSync(imagePath, Buffer.from(r.image, "base64"));
          }
          reply(200, { text: r.text, isError: r.isError, ...(imagePath ? { imagePath } : {}) });
        })();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(e.port, "127.0.0.1", () => resolve());
    });
    closers.push(async () => {
      await new Promise<void>((r) => server.close(() => r()));
      await ws.close();
    });
  }
  return async () => {
    for (const c of closers) await c();
  };
}

function readLog(file: string): LoggedCall[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as LoggedCall);
}

/** Grades every project of a run from its saved files, its call log and the agent's final message. */
export async function grade(runDir: string): Promise<RunRecord[]> {
  const manifest = readManifest(runDir);
  const records: RunRecord[] = [];
  for (const e of manifest.entries) {
    const task = TASKS.find((t) => t.id === e.task);
    if (!task) throw new Error(`run.json names unknown task "${e.task}".`);
    const calls = readLog(path.join(runDir, e.log));
    const agentFile = path.join(runDir, e.agentReport);
    const finalText = existsSync(agentFile) ? readFileSync(agentFile, "utf8") : "";
    const report = await gradeProject(task, path.join(runDir, e.project));
    // The bridge's startup type-check timer must run before anything else touches the folder (see FINDINGS.md).
    await new Promise((r) => setTimeout(r, 20));
    const first = calls[0] ? Date.parse(calls[0].at) : 0;
    const last = calls.at(-1);
    const stuck = findStuckPoints(calls);
    const endReason = finalText ? "done" : "model_error";
    if (!finalText)
      stuck.push({
        kind: "budget",
        from: calls.length,
        to: calls.length,
        tools: [],
        summary: `no agent report at ${e.agentReport}`,
      });
    records.push({
      task: e.task,
      model: manifest.agent,
      attempt: e.attempt,
      startedAt: calls[0]?.at ?? manifest.createdAt,
      agentMs: last ? Date.parse(last.at) + last.ms - first : 0,
      turns: 0,
      endReason,
      endDetail: "",
      calls: calls.map(({ at: _at, ...c }) => c),
      toolCalls: calls.length,
      toolErrors: calls.filter((c) => c.isError).length,
      usage: ZERO_USAGE,
      finalText,
      friction: parseFriction(finalText),
      stuck,
      passed: report.passed,
      score: report.score,
      checks: report.items,
      projectCopy: e.project,
    });
  }
  return records;
}
