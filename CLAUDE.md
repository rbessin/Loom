# Loom

Loom is a browser-based 2D game engine built to be driven by AI agents (over MCP) as well as humans (web editor). The architecture is defined in `docs/engine-model.md`. Read it before any design or structural change; it wins over anything you infer from the code.

## Rules that are not negotiable

1. **Godot as reference, not template.** Default to Godot 4 semantics and names in camelCase (lifecycle order, signals, groups, `moveAndSlide`); if unsure how something should behave, start from what Godot does. Diverge when a different design is clearer for agents and humans, deliberately, and list it in `docs/engine-model.md` §13. One name per concept everywhere.
2. **Runtime purity.** `packages/runtime` has no React, no DOM and no `pixi.js` imports. It must run in Node with the null renderer. If you need a platform capability, add it to an adapter interface.
3. **No engine state in React.** The editor subscribes to `CommandStack`/tree events. Entity transforms never go through React state.
4. **All edits go through commands.** Editor UI, MCP tools and tests that edit scenes use `EditorSession` → `Command` → `CommandStack`. Never mutate the edited tree directly from the editor or the MCP bridge.
5. **Stable IDs in files, paths everywhere else.** Scene files reference nodes by `id`. Every message a human or agent reads uses node paths.
6. **Errors are UX.** Every thrown or returned error says what failed, what exists instead (closest match by edit distance, sibling list, valid values) and what to do. Example: `No node at "/Level/Plyer". Did you mean "/Level/Player"?`
7. **No allocation in the hot loop.** Frame-loop, transform propagation and physics sync code use in-place math and pooled temporaries.
8. **Determinism.** Engine code uses `tree.rng`, never `Math.random`. `step(n)` must give identical results for identical seed and inputs. There must be a test for this.
9. **Scope.** Do not start anything on the MVP deferral list in `docs/engine-model.md` §12 unless asked. If a task seems to need one, stop and say so. Do keep the seams listed there intact.
10. **Git.** Never push to `main`. Work on a branch, commit in small conventional commits (`feat(editor): ...`), and open a PR into `main`; merge only with green CI and Raphael's OK. Never rewrite history that is already pushed.

## Stack

- TypeScript (strict, `exactOptionalPropertyTypes`, ES2022 target), pnpm workspaces.
- Vite for the player and editor, Vitest for tests, ESLint + Prettier.
- PixiJS v8 (only in `packages/render-pixi`), Rapier 2D (`@dimforge/rapier2d-compat`) behind `PhysicsServer2D`.
- React 19 for `packages/editor` (no UI library; plain CSS).
- MCP via the official TypeScript SDK (`@modelcontextprotocol/sdk`), WebSocket via `ws`.
- Before adding any other dependency, say why.

## Layout

```
packages/runtime       @loom/runtime      node tree, loop, signals, math, physics server, scene I/O, null renderer
packages/render-pixi   @loom/render-pixi  Renderer implementation
packages/commands      @loom/commands     Command, CommandStack, EditorSession, JSON-RPC handler
packages/mcp           @loom/mcp          MCP server + WebSocket bridge + headless host + exportWeb
packages/player        @loom/player       bare browser host page (/play/); game.html is the standalone export player
packages/editor        @loom/editor       React editor (the bridge serves it at /; also runs bridge-less on a local folder)
packages/desktop       @loom/desktop      Electron app; embeds the Bridge from @loom/mcp/dist
bench/                 @loom/bench: agent benchmark (games an agent builds over MCP, graded by scripted checks)
examples/              sample projects (each a valid Loom project folder)
docs/                  engine-model.md (architecture), tutorial/, guide/, recipes/, project/, reference/ (generated), llms.txt, llms-full.txt (generated); .vitepress/ builds the docs website
.claude/skills/loom/   Claude skill that teaches agents the Loom MCP workflow
```

## Conventions

- `@prop` declares a prop (Godot's `@export`): saved, per-instance overridable, in the type schema. Use "prop" for this concept everywhere; never call props "exports", "exposed fields" or "properties".
- Public API names: Godot names in camelCase (`physicsProcess`, `moveAndSlide`, `globalPosition`, `queueFree`).
- One node type per file in `packages/runtime/src/nodes/`, registered with its prop schema in the `NodeRegistry`.
- Value types (`Vector2`, `Rect2`, `Transform2D`, `Color`) are classes with Godot method names plus `InPlace` variants for internal use.
- Scene JSON is written with sorted keys, 2-space indent and a trailing newline. Only non-default props are saved.
- Tests live beside source as `*.test.ts`. Every node type gets lifecycle and serialization round-trip tests. Every MCP tool gets a test that checks its success output and at least one error message.
- Prefer small, explicit code over clever abstractions. No `any` in public APIs.

## Commands

```
pnpm install
pnpm build         # player, editor, MCP bridge bundle and desktop main (needed before pnpm mcp / .mcp.json)
pnpm test          # all Vitest suites (runtime, commands, bridge done-check, docs freshness, recipes)
pnpm docs:gen      # regenerate docs/reference and docs/llms-full.txt from the engine
pnpm docs:dev      # docs website (VitePress, built from docs/) with live reload; docs:build fails on dead links
pnpm test:browser  # E2E of the bare player in headless Chrome (needs a Chrome install, see tools/e2e-browser.mts)
pnpm test:editor   # E2E of the editor UI with an agent editing at the same time (tools/e2e-editor.mts)
pnpm typecheck
pnpm lint
pnpm dev           # editor dev server (Vite; pass ?ws=ws://localhost:7357/ws to reach a running bridge)
pnpm mcp           # MCP bridge on stdio for examples/platformer; editor at http://localhost:7357, player at /play/
pnpm export        # static web export of examples/platformer (loom-mcp export --project <dir> [--out <dir>])
pnpm bench         # agent benchmark, run by a Claude Code thread (no API key): see bench/RUNBOOK.md; `pnpm bench dry-run` replays reference solutions
pnpm desktop       # Electron app
pnpm test:desktop  # Electron smoke test (xvfb-run on Linux)
```

CI (`.github/workflows/ci.yml`) has one job per slice: Typecheck, Lint, Unit (runtime / commands / mcp / bench), Build, and E2E (player / editor / desktop) on Build's output. A new package with tests gets its own Unit slice. Work happens on branches with PRs into `main`; CI must be green before merging. Every feature or fix comes with a test that would have caught it (unit test first, e2e check when it's UI or browser-only), but keep tests fast and focused: no sleeps where a wait-for works, no snapshotting large outputs.

Decorators: Vite 8/Vitest use Oxc, which only lowers legacy decorators, so `tools/esbuild-decorators.ts` pre-transforms files that use `@prop` with esbuild. Keep it in any new Vite/Vitest config.

Docs: `docs/reference/` and `docs/llms-full.txt` are generated (`packages/mcp/src/reference.ts`) from the node registry, the runtime's TypeScript sources and the MCP tool schemas; `pnpm test` fails when they're stale, so run `pnpm docs:gen` after changing a node type, a public runtime API, an MCP tool, or any guide/recipe (llms-full.txt inlines them). Doc comments on props and public methods end up in the reference. Recipes in `docs/recipes/` are executable: ```ts blocks starting with `// res://...` and ```mcp blocks (`tool_name {json}` per line) are run by `recipes.test.ts`; keep them working and add a test case for a new recipe (named `"<recipe-file>: ..."`). Recipe indexes (docs/recipes/README.md, docs/llms.txt) and recipe-specific MCP server instructions are generated from each recipe's `<!-- summary: ... -->` / `<!-- agent: ... -->` / `<!-- order: N -->` lines, so a new recipe edits no shared list. When a merge conflicts only in generated files (docs/reference, llms-full.txt, the generated regions, `*.generated.ts`), take either side and run `pnpm docs:gen`. Update the guides and the skill when a change alters how games are built. The docs website (https://rbessin.github.io/Loom/) is VitePress over the same Markdown (`docs/.vitepress/config.mts` holds the sidebar; add new pages there); CI's Docs site job fails on dead links or Markdown that Vue can't compile (a bare `<word>` outside backticks), and `.github/workflows/docs.yml` deploys it from `main`.

`examples/platformer` is generated through MCP by `tools/make-example.mts`; regenerate it rather than hand-editing when the API changes.

## Milestones

- **M0:** this file and `docs/engine-model.md`.
- **M1:** runtime, null + Pixi renderers, Rapier physics, scene I/O, commands, player page, MCP bridge with headless mode. Done when an agent can build a small platformer through MCP alone.
- **M2:** React editor (hierarchy, inspector from schemas, viewport + gizmos, undo/redo). MCP edits show live. Done 2026-12-13; File System Access folders moved to M3, where in-browser compiling makes a bridge-less editor complete.
- **M3:** in-browser esbuild-wasm scripting with hot reload and a script editor, File System Access project folders (editor without the bridge), asset import, static export, Electron wrapper. Done 2026-12-14. Not done: desktop installers (electron-builder), single-file HTML export.

Work on the current milestone only. When a milestone's done-check passes, stop and report.
