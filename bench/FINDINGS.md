# Benchmark findings

Prioritized agent-UX and engine gaps. Each benchmark run should update this file: add new gaps, move fixed ones to the bottom, and keep the ordering honest.

## 2026-12-14: first model run (Claude Code subagents, claude-opus-5-5)

Report: [reports/2026-12-14.md](reports/2026-12-14.md). Seven fresh subagents, one per game, run in parallel through `bench/bin/loom` with screenshots on (see RUNBOOK.md).

**7/7 games passed every check** (66/66 checks), using 69-123 tool calls each (717 in total) in 1-2.5 minutes. Only 6 calls failed (<1%), there were no stuck points, and no agent used `Math.random`.

What this run says:

- **The benchmark is too easy to rank engine changes.** With every task passing, it can only catch regressions. The next tasks should push into what's missing: multiple scenes (title, levels, game over), sprites and animation, tilemaps, UI with buttons and pointer input, audio, save/load. Failing tasks are what will order the engine-depth work.
- **Groups cost the most calls.** `add_to_group` was 101 of 717 calls (14%), more than `add_node` (64). Four of seven agents raised it unprompted. Confirms gap 3 below, now the cheapest big win.
- **Agents route around the physics engine when spawning things.** The shooter, flyer and breakout agents all wrote their own distance or box-overlap collision checks instead of Area2D signals, and none instanced a scene (there's no API for it). Only the platformer used `bodyEntered`. Building a physics node in code means hand-assembling body + shape + look, so they skip physics. Confirms gap 1.
- **The runtime API beyond node types is undiscoverable.** Five agents guessed at `Color` (`fromHex`? `html`? constructor?), `Vector2`, `tree.rng` / `RandomNumberGenerator`, `SceneTree.getNodesInGroup` or `uniqueChildName`. `list_node_types` covers node types only, and one agent wrote a throwaway script just to probe what type-checks. New gap 5.
- **`print` must be imported**, but the instructions read like it's a global. The type check catches it (new, P3).
- **Collision layers/masks surprised a Godot-trained agent.** Loom's symmetric layer/mask rule (a deliberate divergence, engine-model §13) let a player on layer 2 pass through walls, with nothing pointing at the cause (new, P2).
- **Testing setups:** `set_prop` with source "game" can't set arrays (blackjack couldn't stage a short deck), `watch` can't read `.deck.length`, and there's no tool to delete a project file (a probe script stayed behind). New, P2/P3.
- **Execution order is unclear.** Two agents couldn't tell whether a parent's `physicsProcess` runs before its children's and added workarounds (a frame-delay flag, moving logic to the root). The engine model defines the order; the server instructions don't say it (P3).
- **Harness bug, fixed:** `bench/bin/loom` read stdin synchronously, so chained calls in one shell sometimes failed with EAGAIN before reaching the bridge (3 agents hit it). Those calls are missing from the logs.

Caveats: one run per task, and the subagents could in principle read the repository (the prompt forbids it; none of their reports suggest they did).

## Prioritized gaps (as of 2026-12-14)

### P1: blocks a genre, or silently wrong

1. **Scripts can't instance a scene file or change scenes.** No `load("res://...").instantiate()`, `changeScene(path)` or `reloadCurrentScene()`. Spawning bullets, enemies and pipes means building node trees in code, so agents skip physics nodes and hand-roll collisions (seen in 3 of 7 runs). Restarts reset every field by hand, and multi-scene games aren't possible. First in engine depth.
2. **Scripts are lost when the browser tab disconnects.** Repro: with the player tab connected, `write_script` + `attach_script` + `play`, then close the tab. The bridge logs `Replay on the new host failed (Script "res://scripts/Main.ts" is not loaded...)`, the headless engine reports `scripts loaded: (none)`, and the running game is gone. The handoff should load all project scripts into the new host before replaying.
3. **`add_node` silently ignores keys it doesn't know, and can't set groups.** `add_node {..., groups: ["coins"]}` succeeds and drops the groups. In the model run `add_to_group` was 14% of all calls (gap confirmed by 4 agents). Accept `groups` in node specs and reject unknown keys with the valid list (rule 6).
4. **Agents can't send pointer input.** `send_input` only takes actions, although `Input` supports mouse buttons and motion. Click-driven card games, puzzles and menus can't be driven or tested over MCP. Needs a pointer form of `send_input` and a Button-like node.

### P2: workarounds and extra calls

5. **No reference for the script API beyond node types.** `list_node_types` covers nodes, but `Color`, `Vector2`, `RandomNumberGenerator` (`tree.rng`), `SceneTree`, `Input` and the free functions (`print`, `randfRange`) are invisible; agents guess and probe with throwaway scripts (5 of 7 runs). A generated API reference reachable over MCP would fix it (the docs thread's generated reference may cover this).
6. **Watching a field on the scene root by name fails.** `watch: ["Level.moves"]` on root `/Level` fails; `.moves` or `/Level.moves` work. Agents name the root naturally. Resolve the root's own name too. Also `watch` can't read nested values like `.deck.length`.
7. **`set_prop` on the running game can't set arrays or objects**, so agents can't stage test situations (a short deck, a given hand).
8. **Symmetric collision layers surprise Godot-trained agents.** Say it in the server instructions, and have `get_node` (or a debug view) explain why two bodies don't collide.
9. **No contact signals on bodies and no `moveAndCollide`.** Only `Area2D` reports overlaps; a bouncing ball needs `moveAndSlide` + `getSlideCollision` + a hand-written reflect.
10. **`tree.rng` isn't in the server instructions.** Agents found it anyway this time, but determinism (rule 8) shouldn't depend on guessing.
11. **`Bridge.close()` leaves its startup type-check timer running.** If the project folder is removed right after closing, the timer throws an uncaught `ProjectError: Folder res:// doesn't exist` and kills the process. The bench waits 20 ms before deleting temp projects to avoid it.
12. **Nodes created from a script class in code look scriptless.** `new Enemy()` works, but `scriptPath` is `null` and `get_tree` shows a plain `Node2D`.
13. **No tweens.** Grid moves, fades and pop-ins need hand-written interpolation.

### P3

14. **No tool to delete a project file.**
15. **Docs gaps:** `print` must be imported; process order (parent before children, as in Godot) and "no camera = view origin at top-left" aren't in the server instructions.
16. **Draw order of spawned nodes:** nodes added later draw on top (enemies over the player); there's no `zIndex` hint in the instructions.
17. **No UI layout nodes** (Control, anchors, Button, containers), **no tilemap** (the sokoban agent placed 24 walls one by one), **no audio**.

### Suggested engine-depth order

(1) runtime scene instancing and scene switching, (2) `groups` in node specs plus strict node-spec validation (small; saves ~14% of calls), (3) an MCP-reachable API reference for value types and the tree (with the docs thread), (4) pointer input over MCP plus basic Control/Button, (5) tweens, (6) body contact signals / `moveAndCollide`, (7) tilemaps, then sprites/animation with the asset pipeline, then audio. Fix bug 2 independently, soon. Before the next run, add harder tasks that need these, so the benchmark can rank them.

## 2026-12-14: reference builds (before any model run)

Building the seven reference solutions through the MCP tools found gaps 1-4, 6, 9-13 above. Tool calls per reference build, a lower bound for an agent making no mistakes: platformer 22, shooter 14, sokoban 38, blackjack 10, tower 30, breakout 53, flyer 7. The model-run agents used 3-15x more, mostly testing (step 158, send_input 120) and grouping.

### What worked well

- Neither the reference builds nor the model run needed workarounds for movement, gravity, jumping, Area2D pickups, RigidBody2D stacking (12 boxes stand still to 0.1 px for 3 s) or seeded shuffling.
- `add_node` with `children` builds a body + shape + look in one call.
- Manual stepping with `watch` is how agents tested: `step` and `send_input` were 39% of all calls in the model run, and every agent verified its game before finishing.

## 2026-12-14 hard tier (arcade, shop, pinball, idle)

4/4 passed, 645 tool calls (161 per task vs about 100 on the base tier; arcade alone took 271). Pass rate is still at the ceiling, but every pass leaned on a workaround the engine should make unnecessary, so the tool-call count and the friction notes are the signal. Run on PR 5's base (main f0fe00b), so PRs 8, 12 and 15 were not available to the agents. Agent reports in the run were saved condensed (FRICTION lists kept).

Gaps, ranked by cost to the agents:
1. **Scene switching from scripts** (arcade, 271 calls). No `changeSceneToFile`/`load`/`PackedScene`; the agent nested hidden instances and nulled the private `_currentScene` because `changeSceneToNode` frees the outgoing scene. Fixed by open PR 8.
2. **No script API reference reachable over MCP** (all four). Agents discovered SceneTree, Input, InputEvent and Color through deliberate type errors and `Record<keyof X, 0>` tricks with truncated compiler output. `list_node_types` covers only nodes. Highest leverage remaining gap.
3. **No persistence API** (idle). No `user://`, FileAccess or ConfigFile; the agent wrote to `~/` through `process.getBuiltinModule("fs")` headless and localStorage in the browser, which don't share state. New gap: add a storage adapter (Godot `user://` + FileAccess/ConfigFile) to the runtime's platform interface.
4. **Mouse input undocumented and unbindable from tools** (shop). Binding name guessed ("Mouse1"), no mouse-button query, `send_input` can't click at a point. Fixed by open PR 12 (needs the binding syntax in docs).
5. **No body contact signals** (pinball). An Area2D sensor per bumper was needed. Still open (P2-5): RigidBody2D `bodyEntered` with `contactMonitor`.
6. **Cross-script imports go stale** (arcade). A script importing another keeps the compile-time copy after the import is edited, with no warning. New bug.
7. Smaller: no tool to delete a file (3 of 4 agents left probe scripts behind); loom.project.json input bindings not validated; attach_script keeps the old script's props; `print` used unimported in SERVER_INSTRUCTIONS; step watch paths relative to the root contradict the docs example; `Input` throws in `ready()`; script typecheck has no DOM lib.

Grader note: the idle task's "reopen the project" check passes when a script writes outside the project with Node `fs`; tighten it once a `user://` API exists. Hard tasks have no reference solutions yet, so the dry run skips them.
