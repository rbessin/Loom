# Loom agent benchmark

A fresh Claude agent builds each game below using only the Loom MCP tools, starting from an empty project. Scripted checks then load the saved project headless, play it, drive input and read node fields. This is Loom's north-star metric: how often an agent ships a working game, how many tool calls it takes, and where it gets stuck.

| Task | Genre | What the checks exercise |
|---|---|---|
| `platformer` | platformer | CharacterBody2D movement and jumping, Area2D pickups, win condition, HUD label |
| `shooter` | top-down shooter | custom input action, 8-way movement, spawning enemies and bullets from code, hits and score |
| `sokoban` | grid puzzle | an exact level from ASCII, tile movement, push rules, solved state |
| `blackjack` | card game | game state in script fields, seeded shuffling (`tree.rng`), rules over 30 rounds, determinism |
| `tower` | physics toy | stable RigidBody2D stacking, launching a body, knock-over |
| `breakout` | arcade | bouncing, paddle control, brick removal, lives and game over |
| `flyer` | endless runner | gravity and flapping, spawning and cleaning up obstacles, game over and restart |

Each prompt is a plain request plus an **acceptance contract**: the node names, groups and fields the grader relies on (`Player`, group `coins`, root field `won`, ...). Everything else is up to the agent.

## Running it

```sh
pnpm build                                  # the bench uses the built bridge (packages/mcp/dist) and player
export ANTHROPIC_API_KEY=...                # or `ant auth login`
pnpm bench                                  # all tasks, claude-opus-5-5, model's default effort
pnpm bench --tasks sokoban,tower --runs 3 --model claude-sonnet-5-5 --effort high
pnpm bench --browser                        # headless Chrome player tab, so the screenshot tool works
pnpm bench --dry-run                        # replays the reference solutions: no API key, checks the harness
```

Results go to `bench/results/<timestamp>-<model>/` (git-ignored): `report.md`, `results.json` (every tool call with its arguments, errors and timing) and `projects/<task>-<n>/`, the agent's finished project, which you can open with `loom-mcp --project` or the editor.

On GitHub, run the **Agent benchmark** workflow (Actions tab, manual only). It needs an `ANTHROPIC_API_KEY` repository secret, writes the report to the run summary and uploads the results as an artifact. It never runs on pushes or PRs.

Rough cost: a task takes an agent 40-150 tool calls, so a full run of 7 tasks on Claude Opus 5.5 is in the tens of dollars. The report estimates each run's cost from token usage.

## What gets measured

- **Passed / checks**: a run passes when every check passes; the check score is the fraction that passed. Checks see only what the agent saved.
- **Tool calls, errors, turns, tokens, minutes** per run.
- **Errors by kind**: tool errors grouped by message shape (names, paths and numbers blanked), to find error messages that keep tripping agents.
- **Stuck points**: 3+ failing calls in a row, an identical failing call retried, the same kind of error 3+ times, or hitting a budget (250 tool calls, 250 turns or 40 minutes by default).
- **Agent-reported friction**: the agent ends with a `FRICTION:` list of what slowed it down.

The agent gets the MCP server's own instructions (as an MCP client would show them) plus a short preamble: work autonomously, no human will answer, finish with a summary and the friction list. Without `--browser` the screenshot tool is hidden, since it can't work without a browser tab.

## Adding a task

Add `src/tasks/<id>.ts` exporting a `BenchTask` and list it in `src/tasks/index.ts`:

- `prompt`: the request and its acceptance contract. End with `CONTRACT_NOTE`.
- `check(probe, report)`: one `report.run(name, fn)` per behavior. Inside, `need(cond, message)` fails the check with a message that says what was observed. `Probe` plays the main scene, steps, presses actions, teleports nodes and reads fields.
- `reference(t)`: a known-good build through the MCP tools. `pnpm test` runs it and requires every check to pass, and requires an empty project to fail every check, so a broken grader can't hide.

Keep checks robust to reasonable designs: drive behavior through input and teleports, read only contract fields, and allow some slack in timings and distances.

## Layout

```
src/cli.ts          argument parsing, runs tasks, writes results
src/run.ts          one run: agent loop over the MCP tools, budgets, grading
src/anthropic.ts    Claude via the Messages API (manual tool loop, prompt caching)
src/scripted.ts     scripted agent for dry runs and tests
src/workspace.ts    temp project + the real MCP server, connected in-process
src/probe.ts        headless game access for checks
src/metrics.ts      stuck-point detection and error grouping
src/report.ts       report.md
src/tasks/          the games
```
