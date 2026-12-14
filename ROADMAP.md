# Loom roadmap: the road to 1.0

Loom is a browser-based 2D game engine built to be driven by AI agents over MCP, with a web editor for humans. It is also an experiment in orchestration: almost all of it was written by Claude sessions working in parallel, each on its own branch and pull request, coordinated by one lead session and gated by CI and the agent benchmark in `bench/`.

This file is the finish line. It says what 1.0 claims, what is already done, what is left, and how we'll know we're finished. Agents working on Loom read this file first and pick work from it.

## The 1.0 claim

> An agent can build any classic 2D game from a one-paragraph prompt, through MCP alone, and ship it as a web page.

"Classic 2D game" means these genres, each backed by a working example and a benchmark task:

| Genre                                | Needs                                           | Today                                        |
| ------------------------------------ | ----------------------------------------------- | -------------------------------------------- |
| Platformer                           | bodies, `moveAndSlide`, camera, scenes          | Ready (`examples/platformer`, bench)         |
| Arcade / collect-and-avoid           | Area2D, spawning scenes, tweens, sound          | Ready (`examples/bumble-haul`)               |
| Breakout, pinball, physics toys      | rigid bodies, contact signals, `moveAndCollide` | Ready (bench breakout, pinball)              |
| Card and board games, clickers, idle | pointer input, `Button`, save files             | Works; menus need hand-placed coordinates    |
| Grid puzzles (sokoban, match-3)      | tweens, grid logic, tilemap for levels          | Works; levels are built node by node         |
| Top-down shooter, shmup              | top-down motion, particles, camera shake        | Partly: no floating motion mode or particles |
| Top-down adventure, simple RPG       | tilemaps with collision, UI layout, save files  | Blocked on tilemaps and UI layout            |
| Tower defense                        | tilemap paths, spawning, UI layout              | Works with a hand-built map; tilemaps needed |

**Out of scope for 1.0:** 3D, networking and multiplayer, shaders and lighting, a plugin system, scene inheritance, mobile editing, and the editors listed in `docs/engine-model.md` §12 (animation timeline, full tilemap terrain editor, particle editor). The seams for them stay intact.

## What's done

- **M1, engine core (2026-12-13).** Node tree with Godot's lifecycle, signals and groups; deterministic fixed-step loop with seeded RNG; Rapier 2D physics behind `PhysicsServer2D`; scene files with stable ids; a command stack every edit goes through; a null renderer for Node and a PixiJS renderer for the browser; an MCP bridge with a headless engine. Done-check: an agent built a small platformer through MCP alone.
- **M2, editor (2026-12-13).** React editor with hierarchy, inspector generated from prop schemas, viewport with gizmos, and undo/redo. Agent edits show live while a human edits.
- **M3, tooling (2026-12-14).** In-browser TypeScript compiling with hot reload and a script editor, local project folders without the bridge, asset import, static web export, and an Electron desktop app.
- **Engine depth from the benchmark.** Scene instancing and scene switching, groups in node specs with strict argument checking, pointer input and `Button`, tweens, `moveAndCollide` and body contact signals, save files on `user://`, a script API reference over MCP, test tools (`set_prop` on the running game, `delete_file`), script import tracking, Label outlines.
- **Asset pipeline.** `SpriteFrames` and `AnimatedSprite2D`, audio with `AudioStreamPlayer`, a searchable CC0 art library (Kenney), and procedural tools for pixel sprites, SVG images and sound effects.
- **Docs.** A VitePress site (https://rbessin.github.io/Loom/) with a beginner tutorial, guides, executable recipes that run in CI, a reference generated from the engine, `llms.txt` for agents, and a Claude skill.
- **Agent benchmark.** A base tier (7 games) and a hard tier (4 games), graded by scripted checks. Both pass 100%; the tool-call counts and friction notes in `bench/FINDINGS.md` drive the engine work.
- **Showcase.** Bumble Haul (`examples/bumble-haul`), a complete game with a title screen, art, sound and restart, built entirely through MCP.

## What's left

Work top to bottom inside each section; sections 2 to 5 can run in parallel once section 1 is merged. One pull request per checkbox. Tick the box in the PR that finishes it.

### 1. Architecture stack (open PRs, merge first)

These six PRs fix the weak spots found in the architecture review: the edited scene has no single home, user scripts can freeze the MCP process, each operation is written in four places, and `EditorSession` does too much. They are a straight stack and must merge in this order. Each is about 155 commits behind `main`: merge `main` into the branch, resolve conflicts, take either side of generated files and run `pnpm docs:gen`, then get CI green.

- [ ] **#6** Run the headless engine in a worker thread with a timeout. Needs a new worker message so `userStorage.onChange` (save files, from #26) still persists to `<project>/.loom/user` from inside the worker.
- [ ] **#7** List host methods once, with their effect.
- [ ] **#9** Commands as data, and edit ops to mirror a session.
- [ ] **#14** The bridge owns the edited scene; editor and player tabs mirror it. Expect conflicts in `rpc.ts`, the editor's `engine.ts`, `bridge.ts`, the player's `main.ts` and `tools.ts`. Close **#13** after this merges; #14 makes it unnecessary.
- [ ] **#16** Split `EditorSession` into ScriptHost, GameRunner and the scene document. Expect conflicts in `EditorSession` and the player's `game.ts`.
- [ ] **#17** One project-folder rules set and export pipeline for bridge, CLI and editor. Expect conflicts in the editor's `project.ts`, `bridge.ts` and the MCP export/project files.

### 2. Tilemaps

The biggest gap. Adventures, RPGs, tower defense and puzzle levels all need it; the sokoban benchmark agent placed 24 walls one at a time. §12 defers a "tilemap editor"; 1.0 brings the node and agent tools, and keeps a full terrain editor deferred.

- [ ] `TileSet` resource built from an image atlas (reuse the atlas import from the asset pipeline), with per-tile collision shapes and custom data.
- [ ] `TileMapLayer` node (Godot 4.3's name): cell storage, rendering in both renderers, collision merged into a few static colliders rather than one per tile, `getCellSourceId`/`setCell`/`localToMap`/`mapToLocal`.
- [ ] MCP tools that suit agents: paint a region from rows of characters plus a legend (`"#": wall, ".": floor`), fill a rectangle, and read cells back. Errors list the legend and valid tiles.
- [ ] A basic paint brush and tile palette in the editor (no terrains or autotiling).
- [ ] Recipe, guide update, and a benchmark task that is cheaper with tilemaps (rebuild sokoban levels, a top-down maze).

### 3. UI layout

Menus and HUDs are placed by hand with absolute coordinates today, which breaks on resize and costs agents many calls.

- [ ] `Control` base node with anchors, offsets and size, laid out inside a `CanvasLayer`. Decide whether `Button` becomes a `Control` and record it in engine-model §13 if it diverges from Godot.
- [ ] Containers: `HBoxContainer`, `VBoxContainer`, `MarginContainer`, `CenterContainer`, `GridContainer`.
- [ ] Display nodes: `Panel`, `ProgressBar`, `TextureRect` with tile stretch (also fixes blurry stretched backgrounds from the showcase notes).
- [ ] Recipe for a title menu, a pause menu and a HUD; update the `hud.md` and `mouse-and-buttons.md` recipes.

### 4. Game feel

- [ ] `CharacterBody2D.motionMode` (`"grounded"` or `"floating"`) for top-down games, as in Godot.
- [ ] `CPUParticles2D`-style emitter: deterministic through `tree.rng`, pooled so the hot loop doesn't allocate, props only (the particle editor stays deferred).
- [ ] Camera shake on `Camera2D` (trauma-style, decays over time) and a recipe for screen effects. Smoothing and limits already exist.
- [ ] Recipe for damage, knockback and invulnerability (the `bodyEntered`-fires-once trap from the showcase notes).

### 5. Shipping

- [ ] Single-file HTML export: one `.html` with the game manifest, scripts and assets inlined (§12 defers this; 1.0 promotes it).
- [ ] itch.io-ready zip export (`index.html` at the root, relative paths) from the MCP tool, the CLI and the editor.
- [ ] Packaged desktop app with installers (electron-builder; say why before adding it, per `CLAUDE.md`).
- [ ] Playable builds of every example published on the docs site.

### 6. Small fixes from the findings

Verify each is still open before starting; several may be one-line fixes.

- [ ] The first scene created silently becomes the main scene.
- [ ] `create_sound` reports "peak 100%" for everything; normalize loudness and report RMS.
- [ ] `loom.project.json` input bindings aren't validated; `Input` throws in `ready()`.
- [ ] `Bridge.close()` leaves its startup type-check timer running.
- [ ] `attach_script` keeps the previous script's props.

### 7. Proof

- [ ] A "1.0" benchmark tier with tasks for the genres above that the current tiers don't cover: top-down adventure with a tilemap, a menu-heavy game, a shmup with particles, tower defense.
- [ ] Every tier passes in one run, recorded in `bench/reports/`, with no open P1 gaps in `bench/FINDINGS.md`.
- [ ] Three or four new showcase games in different genres, built through MCP like Bumble Haul: a top-down adventure or RPG with tilemaps, a grid puzzle or card game, a physics game, and a shmup or tower defense. Each gets a README with screenshots and a playable build on the docs site.
- [ ] A newcomer finishes the docs-site tutorial without help, and the tutorial gets a second part that uses tilemaps and UI layout.

## Exit criteria

Loom is 1.0 when all of these hold:

1. Every box above is ticked or explicitly dropped in this file with a reason.
2. Every genre in the table has a working example or benchmark task, and its row says "Ready".
3. All benchmark tiers pass in a single run, and `bench/FINDINGS.md` has no open P1 gaps.
4. The showcase games are playable on the docs site.
5. CI is green on `main`, and the docs site builds with no dead links.

When they hold, stop, tag `v1.0.0`, and write a short retrospective in `docs/project/` on how the orchestration went: what parallel threads did well, where they collided, and what the benchmark caught.

## Working from this file

- Read `CLAUDE.md` and `docs/engine-model.md` too; their rules still apply.
- Pick the next unticked item in a section that isn't blocked. One branch and one PR per item, with tests, `pnpm docs:gen` when the API changes, and a recipe when it adds a way to build games.
- When an item changes what agents can do, update `bench/FINDINGS.md`, the README's Status line, and the genre table above.
- Anything not in this file is out of scope until Raphael adds it here.
