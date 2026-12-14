# Recipes

Short, complete solutions to common game mechanics. Each one has the scripts, the MCP calls that build the scene, and how to test it. They're all run by `packages/mcp/src/__tests__/recipes.test.ts`, so the code works with the current engine.

| Recipe | What it covers |
| --- | --- |
| [Character movement](character-movement.md) | Platformer player with acceleration, coyote time and jump buffering; camera follow; top-down movement. |
| [Stomping enemies](stomp.md) | Defeating enemies by landing on them, side hits that hurt, respawning via a signal. |
| [Moving platforms and conveyors](moving-platforms.md) | `AnimatableBody2D` platforms characters ride; conveyor belts. |
| [HUD](hud.md) | Score display with `CanvasLayer` and `Label`; signals, groups and unique names. |
| [Mouse input and buttons](mouse-and-buttons.md) | A clickable `Button`, dragging a node with the mouse, and driving both over MCP with `send_input` pointer input. |
| [Scene instancing and spawning](scene-instancing.md) | Reusable scenes, per-instance overrides, spawning nodes from code with seeded randomness. |
| [Exporting for the web](export.md) | `export_web`, testing locally, publishing to itch.io and static hosts. |

Not yet possible, so no recipe: saving and loading game state, sound, tweens, animated sprites, tilemaps, loading a scene file from a script at runtime. They're on the engine roadmap.
