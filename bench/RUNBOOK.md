# Runbook: run the agent benchmark from a Claude Code session

No API key needed: the Claude Code session you're in plays the agent, with one fresh subagent per game. Follow these steps when asked to "run the benchmark". A full run (7 games in parallel) took about 15 minutes end to end on 2026-12-14; each agent finished in 1-3 minutes.

## 1. Build

```sh
pnpm install
pnpm --filter @loom/player build && pnpm --filter @loom/mcp build   # or pnpm build
```

The bench serves the built bridge (`packages/mcp/dist`) and, for screenshots, the built player.

## 2. Prepare a run

```sh
pnpm bench prepare --browser                 # all tasks; --tasks a,b for a subset, --runs n for repeats
```

It prints the run folder (`bench/results/<timestamp>/`, git-ignored) and, per task, its port, prompt file and where its final message goes. Drop `--browser` if there's no Chrome (set `CHROME_PATH` otherwise); the screenshot tool is then hidden from agents.

## 3. Serve the tools

Start this as a **background** command and keep it running for the whole run:

```sh
pnpm bench serve <runDir>
```

Wait for the `Serving ...` line. Each task's project gets its own Loom bridge on its own port, and every tool call is appended to `logs/<task>-<n>.jsonl`.

## 4. Spawn one fresh subagent per prompt

For each entry, start a new general-purpose subagent with the Agent tool. Give it only the task: either the **entire contents** of `prompts/<task>-<n>.md` verbatim, or just this line (what the 2026-12-14 run used):

> Your whole task is in `<runDir>/prompts/<task>-<n>.md`. Read that file first and follow it exactly. It is the only file outside the Loom tools you may read.

No hints, no repo context, no summary of these notes. Start them all in one message so they run in parallel (each has its own port).

The prompt tells the subagent to call the tools through `bench/bin/loom <port> <tool> '<json>'` and to stay out of the repository. It ends with a `FRICTION:` list.

When each subagent returns, save its final message to `agents/<task>-<n>.md`, unedited and complete (at least its `FRICTION:` list verbatim; `grade` parses it, and a missing file counts as an agent that never finished). Don't answer a subagent's questions or fix its game; a stuck agent is a result.

Then set `"agent"` in `run.json` to what played the agent, e.g. `"Claude Code subagent (claude-opus-5-5)"`.

## 5. Stop the server and grade

Stop the background `serve` command, then:

```sh
pnpm bench grade <runDir>
```

It runs every task's checks against the saved projects and writes `report.md` and `results.json` in the run folder. A project that wasn't saved fails, as it would for a human opening it.

## 6. Record the results

- Copy `report.md` to `bench/reports/<YYYY-MM-DD>.md` (create the folder if needed) and commit it on a branch.
- Update `bench/FINDINGS.md`: add a dated section with the pass rate, then merge the run's failed checks, stuck points, recurring errors and friction notes into the prioritized gap list. Mark gaps the run confirmed, add new ones, and move fixed ones down.
- To see what an agent built, open `projects/<task>-<n>/` with `loom-mcp --project <dir>` or the editor. `logs/` has every call with its arguments and errors.

Don't fix engine issues in the same PR as a benchmark run; report them and let the findings drive separate PRs.

## Notes

- The subagents use Bash to reach the tools, not native MCP tool calls, because a running Claude Code session can't attach a new MCP server. The tools, arguments, results and errors are the same; only the transport differs. Agents in this mode can also read the repository, so the prompt forbids it; if a subagent's final message shows it read Loom's sources, note that in the findings and discount the run.
- `pnpm bench dry-run` replays the reference solutions through the same harness; use it to check the graders after changing a task. `pnpm test` covers it too.
- `pnpm bench api --model <id>` runs agents through the Messages API instead (needs `ANTHROPIC_API_KEY`). It's optional; the Claude Code mode above is the default.
