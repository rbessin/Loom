# Loom

A browser-based 2D game engine built to be driven by AI agents over MCP, and by humans in the browser. Godot-style node tree, TypeScript scripts, Rapier physics, PixiJS rendering. Docs: [getting started](docs/guide/getting-started.md), [concepts](docs/guide/concepts.md), [recipes](docs/recipes/README.md), [reference](docs/reference/README.md), [Godot to Loom](docs/guide/godot-to-loom.md), and [`llms.txt`](docs/llms.txt) for agents. Architecture: [`docs/engine-model.md`](docs/engine-model.md). Contributor and agent rules: [`CLAUDE.md`](CLAUDE.md).

Status: M3 (runtime, MCP bridge, editor with a script editor, local folder projects, web export, desktop app).

## Quickstart

Requires Node 22+ and pnpm.

```
pnpm install
pnpm build
```

Then open this folder in Claude Code. `.mcp.json` registers the `loom` MCP server for `examples/platformer`; approve it when asked. Open http://localhost:7357 for the editor (http://localhost:7357/play/ is a game-only view). If 7357 is taken the bridge uses the next free port and says who holds 7357; the URL is printed on stderr and shown by the `get_status` tool. Without a tab open, the agent works against a headless engine; `screenshot` needs a tab.

The agent's edits show up in the editor as it makes them, and yours are part of the scene it sees (tell it "make the selected node bigger": `get_status` reports your selection). Saving writes the scene file through the bridge.

Editor keys: Q/W/E/R select, move, rotate, scale · Ctrl+Z / Ctrl+Shift+Z undo/redo · Ctrl+S save · Ctrl+D duplicate · Del delete · F2 rename · F frame selection · Home frame the game · F5 play · F8 stop. Pan with a two-finger trackpad scroll, middle/right-drag or Space+drag; zoom with the mouse wheel, a pinch or Ctrl+scroll (or the −/%/+ buttons in the viewport corner). Hold Ctrl while dragging a node to toggle snapping. Click selects top-level nodes first; double-click goes one level deeper, Alt+click picks the exact node.

Try: "Using the loom tools, add a moving platform between the second and third ledge and test that the player can ride it."

Double-click a script in the FileSystem panel (or Edit next to the script in the Inspector) to edit it in a tab; Ctrl+S saves and hot-reloads it, and compile errors are marked on their line. New in the Inspector writes a script for the selected node. Drop image or other files from your desktop onto the FileSystem panel to import them into `res://assets/`.

To point the bridge at another project folder: `node packages/mcp/dist/cli.js --project path/to/game` (a folder with `loom.project.json`, or an empty folder for a new project).

## Without an agent: local folders

The built editor also works with no bridge at all. Serve `packages/editor/dist` with any static server (or open the bridge's URL once and keep using it) and, in Chrome or Edge, pick "Open project folder…". The editor then reads and writes the folder itself through the File System Access API, compiles scripts in the browser with esbuild-wasm, and picks up changes made on disk by other programs. "New project in a folder…" starts a project in an empty folder.

## Exporting a game

Export writes a static website to `export/web/` in the project: the standalone player, `game.json` (settings, scenes and precompiled scripts) and asset files. Upload the folder to any static host (itch.io, GitHub Pages, Netlify) or run `npx serve` in it; browsers won't run it from `file://`. Unsaved scene edits aren't included.

- Editor: the Export button (in bridge and folder mode).
- Agents: the `export_web` tool.
- Command line: `node packages/mcp/dist/cli.js export --project path/to/game [--out dir]`, or `pnpm export` for the example.

## Desktop app

`pnpm desktop` opens the editor in an Electron window. It runs the bridge in-process for the folder you open (File > Open Project, Open Recent, New Project; or `--project <dir>`), so it needs no browser and no terminal. If an agent's `loom-mcp` is already running, the app attaches to that session instead, so you and the agent share one editor; File > Attach to Agent Session picks one later. File > Export for Web exports. Installers aren't set up yet, so it runs from the repo.

## Scripts

```
pnpm test          # Vitest: runtime, commands, and the MCP done-check
pnpm test:browser  # player end-to-end in headless Chrome/Edge
pnpm test:editor   # editor UI end-to-end, with an agent editing at the same time, plus folder mode
pnpm test:desktop  # desktop app smoke test (Electron; on Linux run it under xvfb-run)
pnpm export        # export examples/platformer to examples/platformer/export/web
pnpm desktop       # desktop app
pnpm typecheck
pnpm lint
pnpm dev           # editor dev server (add ?ws=ws://localhost:7357/ws to reach a running bridge)
```

## Layout

```
packages/runtime      engine core (no DOM), null renderer, Rapier physics
packages/render-pixi  PixiJS renderer
packages/commands     command/undo layer, EditorSession, JSON-RPC
packages/player       bare browser host page (/play/) and the standalone player for exports
packages/editor       React editor (/)
packages/mcp          MCP server + WebSocket bridge + headless host + web export
packages/desktop      Electron app (embeds the bridge)
examples/platformer   sample game, built entirely through MCP (tools/make-example.mts)
bench                 agent benchmark: games a Claude agent builds over MCP, graded by scripted checks
```
