# Getting started

Loom is a 2D game engine that runs in the browser. New to it? The [tutorial](../tutorial/first-game.md) builds a small game step by step; this page is the quick setup reference. Unfamiliar words are in the [glossary](glossary.md).

You build games in one of three ways, and can mix them freely in the same session:

- **With an agent.** Claude Code (or any other app that speaks MCP, the protocol AI agents use to call tools) edits the game through Loom's `loom` MCP server: adds nodes, writes scripts, plays the game step by step and checks the result.
- **In the editor.** A web editor (scene tree, inspector, viewport, script editor) for the same project. When an agent is connected, its edits show up live, and yours are part of what it sees.
- **As files.** A project is a folder of JSON scenes and TypeScript scripts. Any editor or tool can change them; the bridge reloads them.

## Install

You need Node 22+ and pnpm.

```text
git clone https://github.com/rbessin/loom
cd loom
pnpm install
pnpm build
```

`pnpm build` builds the editor, the player and the **bridge** (`packages/mcp/dist/cli.js`), the small Node.js program that serves the editor, reads and writes your project folder, and is the MCP server agents talk to. Rerun it after pulling.

## Try the example with Claude Code

The repo's `.mcp.json` registers the `loom` server for `examples/platformer`. Open the repo folder in Claude Code and approve the server when asked. Then open http://localhost:7357 to watch (the editor) or http://localhost:7357/play/ (just the game).

Ask for something:

> Using the loom tools, add a moving platform between the second and third ledge and test that the player can ride it.

When no tab is open, the agent works against a headless engine (one running inside the bridge, with no screen); `screenshot` needs the editor or player tab. If port 7357 is taken, the bridge uses the next free one and `get_status` says which.

## Start your own game

Make an empty folder and point the bridge at it. It creates `loom.project.json`, `scenes/`, `scripts/` and `assets/` on first run.

```text
mkdir ~/games/my-game
cd ~/games/my-game
claude mcp add --scope project loom -- node /path/to/loom/packages/mcp/dist/cli.js
claude
```

The bridge uses the current folder as the project (`--project <dir>` picks another). With `--scope project`, Claude Code saves the server in the game folder's `.mcp.json`, so it starts every time you open that folder.

For the agent to work well, also copy the Loom skill into the game folder: `.claude/skills/loom/` from this repo (see [the agent workflow](agent-workflow.md)).

## Without an agent

- **Editor with the bridge:** `node packages/mcp/dist/cli.js --project path/to/game` and open the printed URL.
- **Editor on a local folder:** serve `packages/editor/dist` with any static server (or use a bridge URL once), choose "Open project folder…" in Chrome or Edge. The editor reads and writes the folder itself and compiles scripts in the browser.
- **Desktop app:** `pnpm desktop` (File > Open Project). If an agent's bridge is running, the app attaches to it so you share one session.

## Your first scene in the editor

1. Click **New scene** in the toolbar. Keep the root type `Node2D` and set the path to `res://scenes/Level.scene.json`; the root is named after the file (`Level`).
2. With `Level` selected, click **+ Add node** and add a `StaticBody2D`; rename it `Floor` (F2). Add a `CollisionShape2D` and a `ColorRect` under the floor, set both sizes to `[1000, 40]` in the Inspector, and drag the floor near the bottom of the game frame.
3. Add a `CharacterBody2D` named `Player` under `Level`, with a `CollisionShape2D` and a `ColorRect` (28×44).
4. Select `Player` and click **New** next to Script in the Inspector. Paste the player from [character movement](../recipes/character-movement.md) into the script tab; Ctrl+S saves and hot-reloads it.
5. Press F5 to play. Arrow keys or A/D move, Space jumps. F8 stops.

Editor keys: Q/W/E/R select, move, rotate, scale · Ctrl+Z / Ctrl+Shift+Z undo/redo · Ctrl+S save · Ctrl+D duplicate · Del delete · F2 rename · F frame selection · Home frame the game · F5 play · F8 stop. Pan with middle or right drag, Space+drag or a two-finger scroll; zoom with the wheel or a pinch. Hold Ctrl while dragging to toggle snapping. Clicking selects top-level nodes first; double-click goes one level deeper and Alt+click picks the exact node.

## Next

- [Concepts](concepts.md): nodes, scenes, scripts, props, signals, groups, physics.
- [Recipes](../recipes/README.md): movement, stomping, moving platforms, HUD, instancing, export.
- [Godot to Loom](godot-to-loom.md) if you know Godot.
- [Reference](../reference/README.md): every node type, prop, signal, method and MCP tool.
