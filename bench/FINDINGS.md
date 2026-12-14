# Benchmark findings

Prioritized agent-UX and engine gaps. Each benchmark run should update this file: add new gaps, move fixed ones to the bottom, and keep the ordering honest.

## 2026-12-14: reference builds (no model run yet)

Source: building the seven reference solutions in `src/tasks/` through the MCP tools only, one call at a time, as an agent would, plus small repros. No Claude model has run the benchmark yet (no API key in that session), so there are no pass rates and no agent-reported friction. The first model run should confirm or reorder this list.

Tool calls per reference build, a lower bound for an agent that makes no mistakes: platformer 22, shooter 14, sokoban 38, blackjack 10, tower 30, breakout 53, flyer 7. Most of the sokoban and breakout calls are `add_to_group` (gap 3).

### P1: blocks a genre, or silently wrong

1. **Scripts can't instance a scene file or change scenes.** There is no `load("res://...").instantiate()`, `changeScene(path)` or `reloadCurrentScene()`. Spawning bullets, enemies and pipes (shooter, flyer) means building node trees in code (`new Area2D()`, `new CollisionShape2D()`, `addChild`), which duplicates any prefab an agent built with `instance_scene`. Restart and game-over flows have to reset every field by hand, and multi-scene games (title screen, levels) aren't possible. Every arcade game needs this, so it should come first in engine depth.
2. **Scripts are lost when the browser tab disconnects.** Repro: with the player tab connected, `write_script` + `attach_script` + `play`, then close the tab. The bridge logs `Replay on the new host failed (Script "res://scripts/Main.ts" is not loaded...)`, the headless engine reports `scripts loaded: (none)`, and the running game is gone. An agent that used the browser for screenshots then keeps working against a scene whose scripts silently do nothing. The handoff should load all project scripts into the new host before replaying.
3. **`add_node` silently ignores keys it doesn't know, and can't set groups.** `add_node {..., groups: ["coins"]}` (top level or in `children`) succeeds and drops the groups. Groups are how the engine tags things, so agents will try this, and then the game misbehaves without an error. Accepting `groups` in node specs would also remove most of the calls in grid and brick games (40 bricks = 40 `add_to_group` calls). Unknown keys should be an error that lists the valid ones (rule 6).
4. **Agents can't send pointer input.** `send_input` only takes actions, although `Input` already supports mouse buttons and motion. Card games, puzzles and menus that are naturally click-driven can't be driven or tested over MCP, so the blackjack task had to be keyboard-only. Needs a `send_input` pointer form (click/press/release at x, y) and, with it, a Button-like node.

### P2: workarounds and extra calls

5. **No contact signals on bodies and no `moveAndCollide`.** Only `Area2D` reports overlaps. A bouncing ball (breakout) needs `moveAndSlide`, then `getSlideCollision(i)` plus a hand-written reflect, and brick hits come from the same loop. A RigidBody2D can't report what it hit without an Area2D child. Godot agents will reach for `moveAndCollide` and `bodyEntered` on RigidBody2D (`contactMonitor`).
6. **Watching a field on the scene root by name fails unhelpfully.** `step {watch: ["Main.n"]}` on a scene whose root is `/Main` returns `No node at "Main" (relative to /Main). Children of /Main: (none).` Agents naturally name the root, and every contract here puts state on the root. Resolve the root's own name, or say to use `/Main.n`.
7. **`tree.rng` isn't in the server instructions.** Determinism (rule 8) depends on scripts using `this.getTree().rng`, but nothing tells agents it exists, so they will use `Math.random()` and get non-reproducible runs. Add it to the instructions; consider a type-check warning for `Math.random` in project scripts.
8. **`Bridge.close()` leaves its startup type-check timer running.** If the project folder is removed right after closing, the timer throws `ProjectError: Folder res:// doesn't exist` as an uncaught exception and kills the process. The bench waits 20 ms before deleting temp projects to avoid it. Matters for any host that embeds the bridge (desktop app, tests).
9. **Nodes created from a script class in code look scriptless.** `new Enemy()` (imported from `./Enemy`) works, but its `scriptPath` is `null` and `get_tree` shows a plain `Node2D`, so an agent debugging spawned enemies can't see which script or fields they have.
10. **No tweens.** Grid moves, UI fades and pop-ins need hand-written interpolation in `process`.

### P3: known gaps that real games will hit next

11. **No UI layout nodes** (Control, anchors, Button, containers). HUDs are hand-positioned Labels; the blackjack table is all absolute coordinates.
12. **No tilemap.** The sokoban level is 26 ColorRect walls placed one by one; platformer levels likewise.
13. **No audio.** None of the tasks needs it, but every finished game does.

### Suggested engine-depth order

Based on the gaps above: (1) runtime scene instancing and scene switching, (2) pointer input over MCP plus basic Control/Button, (3) `groups` in node specs and strict node-spec validation (small, big call savings), (4) tweens, (5) body contact signals / `moveAndCollide`, (6) tilemaps, then sprites/animation with the asset pipeline, then audio. Re-rank after the first model run.

### What worked well

- The reference builds needed no workarounds for movement, gravity, jumping, Area2D pickups, RigidBody2D stacking (12 boxes stand still to 0.1 px for 3 s) or seeded shuffling, and every check passed on the first try.
- `add_node` with `children` builds a body + shape + look in one call.
- Manual stepping made every check deterministic; the graders replay identical games on each run.
