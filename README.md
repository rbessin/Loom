# Loom

A browser-based 2D game engine built to be driven by AI agents over MCP, and by humans in the browser. Godot-style node tree, TypeScript scripts, Rapier physics, PixiJS rendering. Architecture: [`docs/engine-model.md`](docs/engine-model.md). Contributor and agent rules: [`CLAUDE.md`](CLAUDE.md).

Status: M2 (runtime, MCP bridge, and the browser editor). M3 adds in-browser scripting, export and Electron.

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

To point the bridge at another project folder: `node packages/mcp/dist/cli.js --project path/to/game` (a folder with `loom.project.json`, or an empty folder for a new project).

## Scripts

```
pnpm test          # Vitest: runtime, commands, and the MCP done-check
pnpm test:browser  # player end-to-end in headless Chrome/Edge
pnpm test:editor   # editor UI end-to-end, with an agent editing at the same time
pnpm typecheck
pnpm lint
pnpm dev           # editor dev server (add ?ws=ws://localhost:7357/ws to reach a running bridge)
```

## Layout

```
packages/runtime      engine core (no DOM), null renderer, Rapier physics
packages/render-pixi  PixiJS renderer
packages/commands     command/undo layer, EditorSession, JSON-RPC
packages/player       bare browser host page (/play/)
packages/editor       React editor (/)
packages/mcp          MCP server + WebSocket bridge + headless host
examples/platformer   sample game, built entirely through MCP (tools/make-example.mts)
```
