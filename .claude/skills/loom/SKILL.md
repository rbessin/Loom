---
name: loom
description: Build, test and debug 2D games with the Loom engine through its `loom` MCP server (tools like get_status, add_node, write_script, play, step). Use whenever the user asks to make or change a Loom game, scene, node or script, or when the loom MCP tools are available.
---

# Building games with Loom

Loom is a 2D game engine in the browser. Games are Godot-style node trees saved as `.scene.json` files, with behavior in TypeScript scripts. You drive it through the `loom` MCP tools; a human may watch and edit in the Loom editor at the same time.

Full docs: https://github.com/rbessin/loom/tree/main/docs (one-file version for agents: `docs/llms-full.txt`). When unsure of a name, call `list_node_types` (with `type` for one type's props, signals and methods) instead of guessing.

## Workflow

1. `get_status` first: project, open scene, loaded scripts and script errors, whether the editor is open and what the human selected.
2. Write scripts with `write_script` (whole file) or `edit_file` (find/replace). Read the result: it must say "Type check: OK". Fix errors before going on.
3. Build the scene: `new_scene` (or `open_scene`), `add_node` with `children` to create a body + shape + look in one call (and `groups: ["bricks"]` on any node spec), `instance_scene` for reusable scenes, `set_prop`, `attach_script`, `connect_signal`, `add_to_group`. Then `save_scene`.
4. Test every mechanic by running it, not by reading code: `play`, `send_input`, `step` with `watch`, `get_logs`, `get_tree {"source": "game"}`, `stop`. Fix and repeat.
5. `screenshot` (needs the editor or player tab open) to check the look; `collisions: true` shows shapes.
6. `save_scene` when done. Mention to the human how to play it (F5 in the editor, or `export_web`).

## Testing with step and watch

The game only advances on `step`, 60 frames per second of game time, so runs are deterministic.

```text
play {}
step {"frames": 30, "watch": ["Player.isOnFloor"]}
send_input {"action": "move_right"}              (held until {"pressed": false})
send_input {"pointer": "click", "at": "Hud/Start"} (mouse: click a node's center, or "at": [x, y] world; then step 2+)
step {"frames": 45, "watch": ["Player", "Player.velocity", "Hud/Score.text"]}
stop {}
```

- `watch` takes node paths or `Path.member` (a prop, a script field, or an `is*`/`get*`/`has*` method with no arguments). Members chain (`Main.deck.length`); the root works by its name or as `.score`.
- Set up situations in the running game with `set_prop` plus `"source": "game"` (e.g. the player's `globalPosition` above an enemy, or a short `deck` array). It doesn't touch the saved scene. Remove throwaway probe scripts with `delete_file`.
- Write down the expected result before stepping, then check it. Test the failure case too (walking into the enemy, missing the platform).

## Script shape

```ts
// res://scripts/Player.ts (class name = file name; extends the node's exact type)
import { Area2D, CharacterBody2D, Input, Node2D, prop, signal } from "@loom/runtime";

export class Player extends CharacterBody2D {
  @prop speed = 240;                 // prop: saved, per-instance overridable, set_prop-able
  @prop({ min: 0 }) jumpVelocity = 620;
  @prop gravity = 1500;
  coins = 0;                         // plain field: runtime state
  died = signal<[cause: string]>();  // typed signal

  ready() {
    this.$<Area2D>("Hurtbox").bodyEntered.connect(this.onHurt);
  }

  physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }

  onHurt = (body: Node2D) => {
    if (body.isInGroup("enemies")) this.died.emit("enemy");
  };
}
```

Names are Godot 4's in camelCase. Everything comes from `"@loom/runtime"`. Lifecycle: `enterTree` (parents first), `ready` (children first), `physicsProcess(delta)` (60 Hz, put movement and logic here), `process(delta)` (per frame), `exitTree`. `print(...)` writes to `get_logs`.

## Rules that prevent most bugs

- Every physics body and `Area2D` needs a `CollisionShape2D` child (`shape`: `"rectangle"` with `size`, `"circle"` with `radius`, `"capsule"` with `radius` + `height`).
- `CharacterBody2D` has no gravity of its own. `velocity` is pixels/second; don't multiply it by `delta` before `moveAndSlide()`.
- Stomps: `moveAndSlide` zeroes `velocity.y` on landing before `Area2D` signals fire. Check `getSlideCollision(i)` right after `moveAndSlide()`: collider in `"enemies"` and `getNormal().y < -0.7` means a stomp.
- Bouncing balls and ricochets: a `CharacterBody2D` with `const c = this.moveAndCollide(this.velocity.mul(delta))`, then `if (c) this.velocity = this.velocity.bounce(c.getNormal())`. To know what hit a `RigidBody2D`, set `contactMonitor: true` and connect `bodyEntered`.
- Moving platforms are `AnimatableBody2D` with `position` set in `physicsProcess`; characters ride them. Conveyors: `StaticBody2D.constantLinearVelocity`.
- HUD and menus go under a `CanvasLayer` (screen space, 0,0 = top-left, ignores the camera). `uniqueName: true` + `$("%Score")` finds a node anywhere in the scene.
- Collision layers are symmetric (unlike Godot): two bodies collide only if each one's layer is in the other's mask. Leave both at 1 unless you need filtering.
- Signal handlers connected in code are arrow-function fields, so `this` is bound.
- Reuse with scenes: build a coin or enemy as its own scene, `instance_scene` it, override props per instance. Spawn at runtime with `const Bullet = load("res://scenes/Bullet.scene.json")` (module top level is fine) and `Bullet.instantiate<Area2D>()` + `addChild`. Restart with `getTree().reloadCurrentScene()`, switch with `getTree().changeSceneToFile(path)` (both at end of frame). They read saved scene files: `save_scene` first.
- Animation without `process` code: `this.createTween().tweenProperty(this, "position", target, 0.3).setTrans("quad").setEase("out")`; chain more tweeners, `parallel()`, `setLoops()`, `tweenCallback(fn)`. Grid games move pieces this way.
- Don't settle for ColorRects when the user wants a real-looking game: `search_assets` finds free CC0 Kenney art (look at the numbered thumbnails, keep one style/pack), `import_asset` copies it in, or packs animation frames into a `.frames.json` with `name` + `animations`. Recipe: `docs/recipes/library-art.md`.
- No library art that fits? Make it: `create_pixel_sprite` (text rows, `.` transparent, palette pico8/sweetie16/endesga32/gameboy or your own; several frames + `animations` give a `.frames.json`), `create_image_from_svg` (clean shapes, UI, icons), `create_sound` (preset pickup/laser/explosion/powerup/hit/jump/blip/click, `seed` for variations). Look at what they return.
- Art: `Sprite2D` (`texture`) and `AnimatedSprite2D` (`spriteFrames` + `animation`/`autoplay`, `play("run")`, `animationFinished`). Turn a sprite sheet PNG into a `.frames.json` with `create_sprite_frames` (grid, Kenney XML atlas or named rects, plus animations), and look at it with `preview_asset` before using it. One frame on a `Sprite2D`: `texture: "res://x.frames.json#3"`. Details: `docs/guide/assets.md`.
- Sound: `AudioStreamPlayer` (`stream`, `play()`, `volumeDb`, `loop`, `finished`), one per overlapping sound. Prefer OGG/WAV (MP3s never emit `finished`). Headless `step` output lists `Sounds played:`, which is how you check a sound is wired up.
- Placeholder art: `ColorRect` (centered, `cornerRadius` for circles). Y points down; angles are radians; default display 1152×648.
- Don't guess APIs: `list_node_types {"type": ...}` for node types, `get_script_api {"name": "Color"}` (or `SceneTree`, `Input`, `Vector2`, `globals`, ...) for everything else.
- Saving: `saveData("user://save.json", data)` and `loadData<T>("user://save.json")` (null on first run), plain JSON only. Test a first run with `user_data {"action": "clear"}` and a returning player by writing a save with `user_data {"action": "write", ...}`.
- Randomness: `randf()`, `randfRange()`, `randiRange()` (seeded, imported from `@loom/runtime`) or `this.getTree().rng`. Avoid `Math.random()` so tests reproduce.
- Scene edits don't change a running game: `stop` and `play` again. Script changes do hot-reload into it.
- Paths in tools: `"Player"` (relative to the scene root), `"/Level/Player"`, `"."` (root). Error messages list what exists and what to do; read them.

## Not available yet

Positional audio, tilemaps, `Control` layout. Say so and propose a workaround rather than inventing an API.

## Recipes

Tested, complete examples (scripts + tool calls) are in `docs/recipes/`; `docs/recipes/README.md` lists them.
