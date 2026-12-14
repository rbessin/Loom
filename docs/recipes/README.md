# Recipes

Short, complete solutions to common game mechanics. Each one has the scripts, the MCP calls that build the scene, and how to test it. They're all run by `packages/mcp/src/__tests__/recipes.test.ts`, so the code works with the current engine.

| Recipe | What it covers |
| --- | --- |
| [Character movement](character-movement.md) | Platformer player with acceleration, coyote time and jump buffering; camera follow; top-down movement. |
| [Stomping enemies](stomp.md) | Defeating enemies by landing on them, side hits that hurt, respawning via a signal. |
| [Moving platforms and conveyors](moving-platforms.md) | `AnimatableBody2D` platforms characters ride; conveyor belts. |
| [HUD](hud.md) | Score display with `CanvasLayer` and `Label`; signals, groups and unique names. |
| [Bouncing balls and contact signals](bouncing-ball.md) | Breakout ball with `moveAndCollide` + `bounce`; `RigidBody2D.contactMonitor` and `bodyEntered`. |
| [Mouse input and buttons](mouse-and-buttons.md) | A clickable `Button`, dragging a node with the mouse, and driving both over MCP with `send_input` pointer input. |
| [Scene instancing and spawning](scene-instancing.md) | Reusable scenes, per-instance overrides, spawning scenes from scripts, restarting and switching scenes. |
| [Art from the asset library](library-art.md) | `search_assets` and `import_asset`: an animated player and enemy, tiles, a coin and a background from Kenney's CC0 packs. |
| [Tweens](tweens.md) | Grid moves with an ease-out, looping pulses and fades: `createTween`, sequences, `parallel`, loops. |
| [Exporting for the web](export.md) | `export_web`, testing locally, publishing to itch.io and static hosts. |

Animated sprites, sprite sheets and sound are covered in the [Art and assets](../guide/assets.md) guide.

Not yet possible, so no recipe: saving and loading game state, tilemaps. They're on the engine roadmap.
