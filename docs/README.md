# Loom documentation

Loom is a 2D game engine that runs in the browser, built so AI agents can make games with it as well as people can. These docs are organized by what you're trying to do, following the [Diátaxis](https://diataxis.fr) framework. They're easiest to read on the website, [rbessin.github.io/Loom](https://rbessin.github.io/Loom/), which is built from these same files.

## Learn: tutorials

Start here if you're new. A tutorial walks you through building something, one step at a time.

- [Your first game](tutorial/first-game.md): make Coin Dash, a small platformer, in the editor. About 30 minutes, no engine experience needed.

## Do: how-to guides and recipes

For when you know what you want to make and need the steps.

- [Getting started](guide/getting-started.md): install Loom, connect Claude Code, start your own project, use the editor without an agent.
- [Recipes](recipes/README.md): working solutions for common mechanics: movement, stomping enemies, moving platforms, a HUD, spawning, exporting.
- [Building games as an agent](guide/agent-workflow.md): the workflow for AI agents using the MCP tools, and the mistakes to avoid.

## Understand: explanations

For when you want to know how and why things work.

- [Concepts](guide/concepts.md): nodes, scenes, props, scripts, signals, groups, physics, input and determinism, in depth.
- [Godot to Loom](guide/godot-to-loom.md): what maps to what if you know Godot, and where Loom differs on purpose.
- [How Loom works](project/how-loom-works.md): the pieces of Loom (editor, bridge, runtime), how they fit together, and what happens in a frame.
- [Engine model](engine-model.md): the full architecture and the source of truth for design decisions. Written for engine contributors.

## Look up: reference

- [Glossary](guide/glossary.md): every term in plain words.
- [Reference](reference/README.md): every node type with its props, signals and methods, the script API, and the MCP tools. Generated from the engine, so it's always current.
- [llms.txt](llms.txt) and [llms-full.txt](llms-full.txt): the docs packaged for AI models, as an index or as one file.

## Contribute

- [Working on Loom](project/working-on-loom.md): running from source, the repo layout, tests, CI, and the pull request workflow.
- [`CLAUDE.md`](../CLAUDE.md): the rules every contributor and agent follows.
- [Claude skill](../.claude/skills/loom/SKILL.md): what teaches Claude Code the Loom workflow.
