# Loom

Loom is a 2D game engine that runs in your web browser, built so that AI agents like Claude can make games with it just as well as people can.

You can build a game three ways, and mix them freely:

- **In the editor**, a web app with a scene tree, an inspector, a viewport and a script editor.
- **By asking an AI agent.** Claude Code connects to Loom, adds objects, writes scripts, plays the game and checks that it works. If the editor is open, you watch its changes appear live.
- **By editing files.** A game is a folder of plain text files you can open in any editor or put in git.

If you know Godot, Loom will feel familiar: it uses the same ideas (nodes, scenes, signals) and the same names. Scripts are written in TypeScript, and finished games export as a website anyone can play.

## Try it

You need [Node.js](https://nodejs.org) 22 or newer and [pnpm](https://pnpm.io/installation).

```text
git clone https://github.com/rbessin/loom
cd loom
pnpm install
pnpm build
pnpm mcp
```

Open http://localhost:7357 in Chrome or Edge to see the example platformer in the editor, and press F5 to play it.

To have Claude build with it, open this folder in [Claude Code](https://claude.com/claude-code) instead of running `pnpm mcp`, approve the `loom` server when asked, and try: *"Using the loom tools, add a moving platform between the second and third ledge and test that the player can ride it."*

## Learn

The docs are a website: **[rbessin.github.io/Loom](https://rbessin.github.io/Loom/)**, with search and dark mode. The same pages are readable here on GitHub:

- **New to Loom?** Start with the [tutorial](docs/tutorial/first-game.md): make a small platformer in about 30 minutes.
- **Making a game:** [getting started](docs/guide/getting-started.md), [concepts](docs/guide/concepts.md), [recipes](docs/recipes/README.md), and [Godot to Loom](docs/guide/godot-to-loom.md) if you know Godot.
- **Understanding the project:** [how Loom works](docs/project/how-loom-works.md) and [working on Loom](docs/project/working-on-loom.md).
- **Looking something up:** the [reference](docs/reference/README.md) and the [glossary](docs/guide/glossary.md).

All docs are listed in [docs/](docs/README.md).

## Status

Loom is young. It has the engine, physics, the editor, the AI agent connection, web export and a desktop app, plus sprite animation, sound, tweens, mouse input with buttons, save files, a library of free (CC0) art, and tools that make pixel sprites, vector images and sound effects. It doesn't have tilemaps or `Control` layout yet.

## Contributing

Read [working on Loom](docs/project/working-on-loom.md) and [`CLAUDE.md`](CLAUDE.md). Changes go through pull requests with passing checks.
