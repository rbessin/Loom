# Loom documentation

Loom is a browser-based 2D game engine built to be driven by AI agents over MCP as well as by people in a web editor.

## Using Loom

- [Getting started](guide/getting-started.md): install, run the example with Claude Code, start your own game, the editor.
- [Concepts](guide/concepts.md): nodes, scenes, props, scripts, signals, groups, physics, input, determinism.
- [Recipes](recipes/README.md): movement, stomping, moving platforms, HUD, instancing and spawning, export.
- [Godot to Loom](guide/godot-to-loom.md): name mapping and deliberate differences.
- [Building games as an agent](guide/agent-workflow.md): the MCP workflow, testing with `step`, common mistakes.

## Reference

- [Reference index](reference/README.md): every node type (props, signals, methods), the script API and the MCP tools. Generated from the engine with `pnpm docs:gen`; `pnpm test` fails when it's out of date.
- [llms.txt](llms.txt) and [llms-full.txt](llms-full.txt): the docs for language models, as an index or as one file.
- [Claude skill](../.claude/skills/loom/SKILL.md): teaches Claude Code the Loom workflow.

## Engine internals

- [Engine model](engine-model.md): the architecture and the source of truth for design decisions.
