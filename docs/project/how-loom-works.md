# How Loom works

This page explains what Loom is made of and how the pieces fit together, for someone who has used a game engine like Godot but never looked inside one. It's an overview: the precise rules live in the [engine model](../engine-model.md), which is the source of truth for the architecture.

## What Loom is

A **game engine** is the software a game runs on. It keeps track of everything in the game, runs the game's code 60 times a second, simulates physics, reads the keyboard and draws the result. Godot, Unity and Unreal are engines. You build a game *on* an engine by describing your objects and writing scripts; the engine does the rest.

Loom is a 2D game engine that runs in a web browser, with two unusual goals:

1. **AI agents can build games with it as well as people can.** An agent like Claude Code can add objects, write scripts, run the game frame by frame and check the result, all without a screen. Most engines are built for a human looking at an editor; Loom is built for both.
2. **It feels like Godot.** Loom copies Godot 4's ideas and names (nodes, scenes, signals, `moveAndSlide`), because they're good, many people know them, and AI models have seen a lot of Godot code. Where Loom differs, it's on purpose, and [Godot to Loom](../guide/godot-to-loom.md) lists every difference.

Games are written in TypeScript, and a finished game exports as a small website anyone can play.

## The big picture

```text
   You (browser)                      AI agent (Claude Code)
        │                                      │
        ▼                                      ▼
   ┌──────────┐    WebSocket    ┌─────────────────────────┐
   │  Editor  │◄───────────────►│         Bridge          │
   │ (React)  │                 │  (Node.js program, MCP) │
   └────┬─────┘                 └────────────┬────────────┘
        │ runs                               │ reads and writes
        ▼                                    ▼
   ┌──────────┐                   ┌─────────────────────┐
   │ Runtime  │                   │   Project folder    │
   │ (engine) │                   │ scenes and scripts  │
   └──────────┘                   └─────────────────────┘
```

- The **project folder** is the game: scene files (JSON), scripts (TypeScript) and assets (images). Everything else is a way to view or change that folder.
- The **runtime** is the engine itself: the code that holds the scene tree, runs scripts, steps physics and asks a renderer to draw. It runs inside the editor's browser tab, inside the exported game, and inside the bridge when no browser is open.
- The **editor** is the web app you see at http://localhost:7357: scene tree, Inspector, viewport, script editor.
- The **bridge** is a small Node.js program running on your computer. It owns the project folder, serves the editor to your browser, and speaks **MCP**, the protocol AI agents use to call tools. It connects the agent and the editor so both work on the same scene at the same time.

Godot has all of this in one desktop program. Loom splits it because an agent doesn't need a window, and a browser can't read your disk or speak MCP by itself.

## The packages

The code is split into **packages**, separate folders under `packages/` that each build into one piece. Each has a strict job, which keeps the engine testable and lets an agent run it without a browser.

| Package | What it is | Godot equivalent |
| --- | --- | --- |
| `runtime` | The engine: nodes, the scene tree, the game loop, signals, physics, input, math, loading and saving scenes. Pure TypeScript with no browser code, so it also runs in Node.js for tests and agents. | The core engine (C++) |
| `render-pixi` | Draws the game using [PixiJS](https://pixijs.com), a fast 2D drawing library for the browser. The runtime only talks to a `Renderer` interface, so this could be swapped out. | The rendering server |
| `commands` | Every edit (add a node, set a prop, rename) as an undoable **command**. The editor and agents both make changes through this one layer, which is why they share an undo history. | `UndoRedo` in the editor |
| `editor` | The web editor, built with React. | The Godot editor |
| `mcp` | The bridge: MCP server for agents, WebSocket server for the editor, file access, script compiling, and web export. | No equivalent |
| `player` | A bare page that runs a game with no editor around it. Exported games use it. | Export templates |
| `desktop` | The editor in a desktop window (Electron), with the bridge built in, so you don't need a terminal. | The Godot app |

Rapier (`@dimforge/rapier2d-compat`) does the physics math. The runtime wraps it in a `PhysicsServer2D`, like Godot's physics server, so game code never touches Rapier directly.

## What happens in one frame

A game is a loop. Every frame (about 60 per second), the runtime does the same steps, in the same order as Godot:

1. **Input.** Read which keys and mouse buttons changed, and pass them to scripts that handle input events.
2. **Physics.** Call every node's `physicsProcess(delta)`, where movement code lives. Then Rapier moves the bodies and works out collisions, and areas send signals like `bodyEntered`. Physics always advances in fixed steps of 1/60 s, even if the screen draws faster or slower.
3. **Process.** Call every node's `process(delta)`, for visual things that don't affect gameplay.
4. **Clean up.** Run deferred calls and delete nodes that called `queueFree()`.
5. **Transforms.** Work out every node's final position on screen from its parents' positions.
6. **Draw.** The renderer draws the frame.

**Determinism** means that the same starting state and the same inputs always give exactly the same result. Loom guarantees it: random numbers come from a seeded generator (`randf()`), and agents advance the game with `step(frames)` instead of real time. That's what lets an agent test "if I hold right for 30 frames and jump, does the player land on the platform?" and get the same answer every time.

## How an edit reaches your screen

Say an agent asks for a red box while you have the editor open:

1. The agent calls the MCP tool `add_node` on the bridge.
2. The bridge forwards the call over the WebSocket to your editor tab, which runs the engine.
3. The editor's `EditorSession` checks the request (does the parent exist? is `ColorRect` a real type?) and runs an `AddNode` command on the **command stack**, the list of edits that undo and redo walk through.
4. The node appears in the scene tree, the Inspector and the viewport. The agent gets back a short text answer, or an error that names what's wrong and what exists instead.
5. When someone saves, the bridge writes the scene file to the project folder.

If no editor tab is open, the bridge runs the same engine inside itself (**headless**, meaning without a screen) and the same steps happen there. When you open a tab later, it picks up where the agent left off.

Your own edits in the editor go through the same command stack, so the agent sees them too, and Ctrl+Z undoes either side's last edit.

## Playing versus editing

Pressing Play copies the scene into a fresh, separate running game. Nothing that happens while playing changes the scene you're editing, and Stop throws the running copy away. This is the same as Godot. In the editor the game runs in real time; for an agent it waits for `step` calls.

## Scripts and hot reload

When you save a script, it's compiled from TypeScript to JavaScript (by esbuild, a fast compiler) and type-checked. Nodes that use it swap to the new code immediately and keep their props: that's **hot reload**. If the code has an error, you get the file, line and column.

With the bridge, compiling happens in Node.js. In folder mode (the editor opened on a local folder with no bridge), it happens in the browser with esbuild's WebAssembly build.

## Files on disk

A project folder looks like this:

```text
my-game/
  loom.project.json   name, main scene, screen size, input actions, physics, random seed
  scenes/             Level.scene.json, Coin.scene.json, ...
  scripts/            Player.ts, Coin.ts, ...
  assets/             images and other files
```

Scene files are JSON, with keys sorted and only non-default props written, so changes show up as clean diffs in git. Each node in a file has a short random **id** that never changes, so renaming a node doesn't break links to it. Everything a person or agent reads (errors, tree dumps) uses **paths** like `/Level/Player` instead.

## Where to read next

- [Working on Loom](working-on-loom.md): running the tests, the repo layout, and how changes get merged.
- [Engine model](../engine-model.md): the full architecture, every rule, and the list of deliberate differences from Godot.
- [Glossary](../guide/glossary.md): every term on one page.
