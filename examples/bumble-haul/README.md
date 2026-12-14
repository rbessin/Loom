# Bumble Haul

A small, complete Loom game built entirely through the Loom MCP tools, the way an agent (or you, through an agent) would build one.

You are a bumblebee. Fly to the flowers to pick up pollen (you can carry three), bring it back to the hive, and fill it with 12 honey. Every few deliveries another wasp joins the meadow. Three stings and the round is over.

![Title](../../docs/showcase/bumble-haul-title.png)
![Playing](../../docs/showcase/bumble-haul-play.png)

## Controls

Arrows or WASD to fly. Click Start (or press Enter) on the title screen; Play again and Menu on the end panel.

## Run it

```
pnpm build
node packages/mcp/dist/cli.js --project examples/bumble-haul   # editor at http://localhost:7357, press F5
node packages/mcp/dist/cli.js export --project examples/bumble-haul   # static site in examples/bumble-haul/export/web
```

## What it shows

| Feature                                                                               | Where                                 |
| ------------------------------------------------------------------------------------- | ------------------------------------- |
| Title screen, scene switching and restart (`changeSceneToFile`, `reloadCurrentScene`) | `scripts/Title.ts`, `scripts/Main.ts` |
| Spawning a saved scene at runtime (`load(...).instantiate()`)                         | `Main.spawnWasp`                      |
| Clickable `Button`s in a `CanvasLayer` HUD                                            | `scenes/Main.scene.json` (Hud/Panel)  |
| Tweens: flower sway, pollen pulse, pop on delivery, screen shake, panel entrance      | `Flower.ts`, `Main.ts`, `Title.ts`    |
| `AnimatedSprite2D` from CC0 Kenney art (`import_asset`)                               | bee and wasp                          |
| Art drawn with `create_image_from_svg` (flowers, hive, pollen, honey icon)            | `assets/art/`                         |
| Sound effects made with `create_sound`, played by `AudioStreamPlayer`                 | `assets/sfx/`                         |
| Reusable scenes with per-instance overrides (flower colors)                           | `scenes/Flower.scene.json`            |

## Credits

Bee, hearts, hills, grass and mushrooms: Kenney's New Platformer Pack (CC0), see `CREDITS.md`. Everything else was generated for this project.
