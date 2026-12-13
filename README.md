# Loom

A browser-based 2D game engine built to be driven by AI agents over MCP, and by humans in the browser. Godot-style node tree, TypeScript scripts, Rapier physics, PixiJS rendering. Architecture: [`docs/engine-model.md`](docs/engine-model.md). Contributor and agent rules: [`CLAUDE.md`](CLAUDE.md).

Status: M1 (runtime, headless and browser hosts, MCP bridge). The React editor is M2.

## Quickstart

Requires Node 22+ and pnpm.

```
pnpm install
pnpm build
```

Then open this folder in Claude Code. `.mcp.json` registers the `loom` MCP server for `examples/platformer`; approve it when asked. Open http://localhost:7357 to watch the game in the browser player (if 7357 is taken the bridge uses the next free port and says who holds 7357; the URL is printed on stderr and shown by the `get_status` tool). Without the page open, the agent works against a headless engine; `screenshot` needs the page.

Try: "Using the loom tools, add a moving platform between the second and third ledge and test that the player can ride it."

To point the bridge at another project folder: `node packages/mcp/dist/cli.js --project path/to/game` (a folder with `loom.project.json`, or an empty folder for a new project).

## Scripts

```
pnpm test          # Vitest: runtime, commands, and the MCP done-check
pnpm test:browser  # end-to-end in headless Chrome/Edge
pnpm typecheck
pnpm lint
pnpm dev           # player dev server
```

## Layout

```
packages/runtime      engine core (no DOM), null renderer, Rapier physics
packages/render-pixi  PixiJS renderer
packages/commands     command/undo layer, EditorSession, JSON-RPC
packages/player       browser host page
packages/mcp          MCP server + WebSocket bridge + headless host
examples/platformer   sample game, built entirely through MCP (tools/make-example.mts)
```
