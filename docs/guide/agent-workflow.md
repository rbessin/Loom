# Building games as an agent

How to build and test a Loom game through the `loom` MCP server. This is the long form of the [Loom skill](../../.claude/skills/loom/SKILL.md); the tool list with every argument is in [MCP tools](../reference/mcp-tools.md).

## The loop

1. **Orient.** `get_status`: project folder, open scene, whether a human has the editor open and what they selected, loaded scripts and their errors. `get_tree` for the scene, `list_files` for the project.
2. **Look things up instead of guessing.** `list_node_types` lists every type; `list_node_types {"type": "CharacterBody2D"}` gives its props (type, default, limits), signals and methods. It also works for script classes. For the rest of the script API (`Vector2`, `Color`, `SceneTree`, `Input`, `RandomNumberGenerator`, the free functions) use `get_script_api`: without arguments it lists the pages, with `{"name": "Color"}` it gives every signature.
3. **Write scripts** with `write_script` (whole file) or `edit_file` (find/replace for small fixes). Each save compiles and type-checks; fix errors before moving on. A result without "Type check: OK" needs attention. The check is strict TypeScript, the same as the repository's `pnpm typecheck` for `examples/`: handle `null` from `getNodeOrNull` and `undefined` from an array index. Lifecycle methods (`ready`, `process`, ...) don't need `override`.
4. **Build the scene** with `add_node` (use `children` to create a body + shape + look in one call, and `groups` to tag nodes as you create them), `instance_scene`, `set_prop`, `attach_script`, `connect_signal`, `add_to_group`. Then `save_scene`.
5. **Test by running it.** `play`, then `send_input` and `step` with `watch`, and read the result. Repeat with `stop`, fix, `play`.
6. **Look at it** with `screenshot` when a browser tab is open (`collisions: true` outlines shapes). Positions and sizes that look right in numbers can still look wrong.
7. **Save** (`save_scene`). Scripts are saved by `write_script` itself.

## Testing mechanics

The game only advances when you call `step`, so runs are deterministic: same inputs, same result.

```text
play {}
step {"frames": 30, "watch": ["Player"]}                  -> position, velocity, floor/wall state
send_input {"action": "move_right"}                       -> held until released
step {"frames": 45, "watch": ["Player.velocity", "Hud/Score.text", "Player.isOnFloor"]}
send_input {"action": "move_right", "pressed": false}
send_input {"pointer": "click", "at": "Hud/Start"}        -> mouse click at a node's center; step 2 frames
send_input {"pointer": "drag", "at": "Card", "to": [700, 250]} -> [x, y] is world space unless "space": "screen"
get_logs {"since": 12}                                    -> print() output and errors after entry #12
get_tree {"source": "game"}                               -> the running game's tree, live values
stop {}
```

- `watch` takes node paths (a summary of the node) or `Path.member` for one value: a prop, a script field (`Player.coins`), or an `is*`/`get*`/`has*` method without arguments (`Player.isOnFloor`). Members chain (`Main.deck.length`), and the root works by name (`Main.score`) or as `.score`.
- 60 frames is one second. Physics, timers and `process` all advance together.
- Set up a test situation in the running game instead of editing the scene: `set_prop` with `"source": "game"` changes the live game only (no undo, not saved). `globalPosition`, `velocity`, `linearVelocity` and script fields work too, including arrays and plain objects (`{"prop": "deck", "value": [10, 1, 5]}` stages a short deck). Clean up probe scripts with `delete_file`.
- `get_node {"path": "Player", "source": "game"}` returns every prop and live state as JSON.
- A node freed with `queueFree` is gone from `get_tree {"source": "game"}`; asking for it says when it was freed.
- `write_script` while the game runs updates the running nodes too (state kept).

## Building scenes efficiently

- `add_node` with `children` builds a subtree in one call and one undo step:

  ```text
  add_node {"parent": ".", "type": "StaticBody2D", "name": "Wall", "props": {"position": [40, 300]}, "children": [{"type": "CollisionShape2D", "props": {"size": [40, 600]}}, {"type": "ColorRect", "props": {"size": [40, 600]}}]}
  ```

- `set_prop` takes `props` to set several at once.
- Reused things (coins, enemies, bullets' looks) go in their own scene, placed with `instance_scene`. Change the scene once to change every copy.
- No art? `ColorRect` draws rectangles, and with `cornerRadius` circles and pills. Good enough to make a game playable; swap in `Sprite2D` later.
- Paths: `"Player"` is relative to the scene root, `"/Level/Player"` absolute, `"."` the root.

## Things that trip agents up

- **Every body and area needs a `CollisionShape2D` child.** Without one nothing collides and nothing is detected.
- **`CharacterBody2D` has no built-in gravity.** Add `velocity.y += gravity * delta` when not on the floor.
- **Don't scale `velocity` by `delta` before `moveAndSlide()`.** Velocity is pixels per second; `moveAndSlide` applies the step.
- **Stomps:** `moveAndSlide` zeroes `velocity.y` on landing before `Area2D` signals fire. Detect stomps from `getSlideCollision(i)` right after `moveAndSlide` (see [stomp](../recipes/stomp.md)).
- **Moving platforms are `AnimatableBody2D`** moved by setting `position` in `physicsProcess`. A moved `StaticBody2D` doesn't carry characters.
- **A script's class must extend the node's exact type** and be named like its file. `attach_script` says what's wrong if not.
- **Arrow-function fields for signal handlers** (`onHit = (body: Node2D) => {...}`) so `this` is bound when you `connect` them in code. Methods connected with `connect_signal` are called by name and can be regular methods.
- **`ready()` runs children first.** A parent's `ready()` can use its children; a child's can't rely on its parent's `ready()` having run.
- **HUD nodes go under a `CanvasLayer`**, positioned in screen pixels. Without it they move with the camera.
- **Spawn from scenes.** Build the bullet or enemy as its own scene, then `load("res://scenes/Bullet.scene.json").instantiate()` in a script and `addChild` it. `getTree().reloadCurrentScene()` restarts a level; `changeSceneToFile(path)` switches scenes (see [spawning](../recipes/scene-instancing.md#spawning-at-runtime)). Runtime loading uses the saved scene files, so `save_scene` the prefab first.
- **Use `randf`/`randfRange`/`randiRange`** (seeded) rather than `Math.random()` so tests reproduce.
- **Edits to the scene don't change a running game.** Stop and play again, or use `set_prop` with `"source": "game"`.
- **Save before `export_web`.** Exports use the saved files.

## Working with a human

The human may have the editor open on the same session (`get_status` says so). Your edits appear there live, and theirs are part of the scene you see, including unsaved ones. When they say "this" or "the selected node", `get_status` shows the editor selection. Undo is shared. `screenshot` shows what the game camera sees in their tab.

## When you're stuck

- Error messages name what exists instead (closest match, siblings, valid values) and what to do. Read them fully.
- `get_logs {"level": "error"}` for script errors, with node paths and `file:line`.
- Check the [reference](../reference/README.md) or `list_node_types` for exact names: Loom uses Godot's names in camelCase, with a few [deliberate differences](godot-to-loom.md).
