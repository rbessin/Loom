# Working on Loom

How to run Loom from source, find your way around the repository, and get a change merged. Read [How Loom works](how-loom-works.md) first if the package names don't mean anything yet. The rules every contributor (human or agent) follows are in [`CLAUDE.md`](../../CLAUDE.md).

## Set up

You need Node.js 22+ and pnpm. pnpm is a package manager like npm; Loom uses its **workspaces** feature so the packages in `packages/` can depend on each other without being published.

```text
pnpm install     # download dependencies for every package
pnpm build       # build the editor, the player, the bridge and the desktop app
```

Rebuild after pulling changes. Most commands below need the build.

## Run it

| Command | What you get |
| --- | --- |
| `pnpm mcp` | The bridge on the example game (`examples/platformer`). Open http://localhost:7357 for the editor, `/play/` for the game alone. Claude Code starts this for you through `.mcp.json`. |
| `node packages/mcp/dist/cli.js --project <folder>` | The bridge on any project folder. An empty folder becomes a new project. |
| `pnpm desktop` | The desktop app. File > Open Project. |
| `pnpm dev` | The editor with live reload while you change the editor's code. Add `?ws=ws://localhost:7357/ws` to the URL to connect it to a running bridge. |
| `pnpm export` | Exports the example game as a website to `examples/platformer/export/web/`. |

## Find your way around

```text
packages/runtime      the engine (no browser code)
packages/render-pixi  drawing with PixiJS
packages/commands     undoable edits, EditorSession, the JSON-RPC protocol
packages/mcp          the bridge: MCP tools, WebSocket, export, docs generator
packages/editor       the React editor
packages/player       the bare game page, and the player for exported games
packages/desktop      the Electron app
examples/platformer   the sample game
bench/                the agent benchmark
docs/                 these docs
tools/                end-to-end test scripts and the example generator
.claude/skills/loom/  the skill that teaches Claude Code to use Loom
```

Some starting points for common questions:

- **A node type** (like `Timer`): `packages/runtime/src/nodes/` or `packages/runtime/src/physics/`, one file per type.
- **An MCP tool** (like `add_node`): defined in `packages/mcp/src/tools.ts`; the actual work happens in `packages/commands/src/EditorSession.ts`.
- **An editor panel**: `packages/editor/src/components/`.

## Test

Loom has two kinds of tests.

**Unit tests** use Vitest and live next to the code as `*.test.ts` (or in `__tests__/` folders). They run in Node.js with no browser, which is possible because the runtime has no browser code. They're fast.

```text
pnpm test                              # every unit test
pnpm vitest run packages/runtime       # one package
pnpm vitest run -t "moving-platforms"  # tests whose name matches
```

**End-to-end (E2E) tests** start the real thing and drive it in a headless Chrome (a browser with no window), checking what a user would see. They're slower and need a build first.

```text
pnpm test:browser   # the game player
pnpm test:editor    # the editor, with an agent editing at the same time
pnpm test:desktop   # the desktop app (on Linux: xvfb-run -a pnpm test:desktop)
```

Also run `pnpm typecheck` (TypeScript errors) and `pnpm lint` (style and common mistakes) before pushing.

### The docs website

The docs website (https://rbessin.github.io/Loom/) is built with [VitePress](https://vitepress.dev) straight from the Markdown in `docs/`, so there's one copy of every page: the same files are read on GitHub, packed into `llms-full.txt` for agents, and run by the recipe tests.

```text
pnpm docs:dev      # the site with live reload at http://localhost:5173/Loom/
pnpm docs:build    # build it to docs/.vitepress/dist; fails on a broken link
```

The sidebar is in `docs/.vitepress/config.mts`; a new page needs a line there. Images go in `docs/images/` and are linked with relative paths, so they show on GitHub too. CI's "Docs site" job builds the site on every PR, and the Docs workflow publishes it to GitHub Pages when `main` changes.

Some tests check the docs:

- `docs.test.ts` fails if the generated reference (`docs/reference/`, `docs/llms-full.txt`) is out of date. Fix it with `pnpm docs:gen`. Run it after changing a node type, a public API, an MCP tool, or any guide, recipe or tutorial page.
- `recipes.test.ts` runs the code in `docs/recipes/` and `docs/tutorial/` like an agent would and checks the result, so the examples in the docs can't silently break.

## Make a change

Every change goes through a pull request (PR) on GitHub, and nothing is pushed to `main` directly.

1. Make a branch: `git checkout -b fix-timer-pause`.
2. Make the change, with a test that would have caught the bug or that shows the feature works.
3. Commit in small steps with [conventional commit](https://www.conventionalcommits.org) messages: `fix(runtime): pause stops timers`, `feat(editor): ...`, `docs: ...`. The part in parentheses is the package.
4. Push and open a PR into `main`.
5. **CI** (continuous integration: GitHub runs every check on each push) must be green. The jobs are Typecheck, Lint, Unit (one per package), Build, and E2E (player, editor, desktop). The whole run takes a couple of minutes; click a failed job on the PR to see its log.
6. Merge once CI is green and Raphael has approved.

## Rules worth knowing

The full list is in [`CLAUDE.md`](../../CLAUDE.md). The ones you'll hit first:

- **The runtime stays browser-free.** No React, DOM or PixiJS in `packages/runtime`. If it needs something from the browser, that goes behind an interface that the browser side implements.
- **Every edit goes through a command.** The editor and the bridge never change the scene directly; they call `EditorSession`, which creates undoable commands.
- **Errors explain themselves.** An error says what went wrong, what exists instead (the closest name, the valid values), and what to do.
- **Godot first.** Use Godot's name and behavior unless there's a good reason not to, and record the reason in §13 of the [engine model](../engine-model.md).
- **Determinism.** Engine code uses the seeded random generator, never `Math.random()`.
- **Scope.** The [engine model](../engine-model.md) §12 lists features that are deliberately not built yet (3D, tilemap editor, multiplayer, ...). Don't start one without asking.
