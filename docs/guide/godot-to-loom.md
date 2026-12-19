# Godot to Loom

Loom follows Godot 4: the node tree, lifecycle order, signals, groups, `moveAndSlide` and most names are the same, in camelCase. This page lists what maps to what, and where Loom differs on purpose. The full list of deliberate differences is §13 of [the engine model](../engine-model.md).

## Names

Godot's `snake_case` becomes `camelCase`; class names are the same.

| Godot 4 (GDScript) | Loom (TypeScript) |
| --- | --- |
| `extends CharacterBody2D` | `export class Player extends CharacterBody2D` (one class per file, named like the file) |
| `@export var speed = 200.0` | `@prop speed = 200;` |
| `@export_range(0, 10) var lives: int = 3` | `@prop({ type: "int", min: 0, max: 10 }) lives = 3;` |
| `@export_enum("left", "right") var facing` | `@prop({ enum: ["left", "right"] }) facing: "left" \| "right" = "left";` |
| `@export var icon: Texture2D` | `@prop({ resource: "Texture" }) icon: string \| null = null;` |
| `var coins = 0` | `coins = 0;` (plain field: runtime state, not saved) |
| `signal died(cause)` | `died = signal<[cause: string]>();` |
| `died.emit("lava")` | `this.died.emit("lava");` |
| `area.body_entered.connect(_on_hit)` | `area.bodyEntered.connect(this.onHit);` with `onHit = (body: Node2D) => {...}` |
| `_ready()`, `_enter_tree()`, `_exit_tree()` | `ready()`, `enterTree()`, `exitTree()` |
| `_process(delta)`, `_physics_process(delta)` | `process(delta)`, `physicsProcess(delta)` |
| `_input(event)`, `_unhandled_input(event)` | `input(event)`, `unhandledInput(event)` |
| `$Hitbox`, `get_node("Hitbox")` | `this.$<Area2D>("Hitbox")`, `this.getNode<Area2D>("Hitbox")` |
| `get_node_or_null("X")` | `this.getNodeOrNull("X")` |
| `%Score` | `this.$<Label>("%Score")` (node has `uniqueName: true`) |
| `queue_free()` | `queueFree()` |
| `add_to_group("enemies")`, `is_in_group(...)` | `addToGroup("enemies")`, `isInGroup(...)` |
| `get_tree().get_nodes_in_group("enemies")` | `this.getTree().getNodesInGroup("enemies")` |
| `get_tree().call_group("enemies", "freeze")` | `this.getTree().callGroup("enemies", "freeze")` |
| `get_tree().paused = true` | `this.getTree().paused = true` |
| `call_deferred("f")` | `this.callDeferred(() => this.f())` |
| `move_and_slide()`, `is_on_floor()` | `moveAndSlide()`, `isOnFloor()` |
| `get_slide_collision(i).get_collider()` | `getSlideCollision(i).getCollider()` |
| `move_and_collide(velocity * delta)` | `moveAndCollide(this.velocity.mul(delta))` |
| `velocity.bounce(collision.get_normal())` | `this.velocity.bounce(collision.getNormal())` |
| `contact_monitor = true`, `max_contacts_reported = 4`, `body_entered` | `contactMonitor = true` (no max needed), `bodyEntered` |
| `global_position`, `to_local()`, `look_at()` | `globalPosition`, `toLocal()`, `lookAt()` |
| `rotation_degrees` | `rotationDegrees` |
| `Input.is_action_just_pressed("jump")` | `Input.isActionJustPressed("jump")` |
| `Input.get_axis("left", "right")` | `Input.getAxis("move_left", "move_right")` |
| `Input.get_vector(...)` | `Input.getVector(...)` |
| `print(...)`, `push_error(...)` | `print(...)`, `pushError(...)` (import them) |
| `FileAccess.open("user://save.json", ...)` + `JSON.stringify` | `saveData("user://save.json", data)`, `loadData("user://save.json")` (plain data; import them) |
| `randf()`, `randf_range()`, `randi_range()` | `randf()`, `randfRange()`, `randiRange()` (seeded) |
| `clamp`, `lerp`, `move_toward`, `deg_to_rad` | `clamp`, `lerp`, `moveToward`, `degToRad` |
| `Vector2(1, 2)`, `.length()`, `.normalized()` | `new Vector2(1, 2)`, `.length()`, `.normalized()` |
| `Color("#ff0000")` | `Color.fromHex("#ff0000")` |
| `$Timer.timeout`, `$Timer.start()` | `this.$<Timer>("Timer").timeout`, `.start()` |

Everything a script uses is imported from `"@loom/runtime"`.

## Node types

| Godot | Loom | Notes |
| --- | --- | --- |
| `Node`, `Node2D`, `Sprite2D`, `Camera2D`, `CanvasLayer`, `Timer`, `Label` | same | `Label` is a `Node2D` here (see below). Its outline is `outlineSize` + `outlineColor` on the node (Godot's `outline_size` / `font_outline_color`). |
| `StaticBody2D`, `AnimatableBody2D`, `RigidBody2D`, `CharacterBody2D`, `Area2D` | same | |
| `CollisionShape2D` + `RectangleShape2D` / `CircleShape2D` / `CapsuleShape2D` | `CollisionShape2D` with `shape: "rectangle" \| "circle" \| "capsule"` and `size` / `radius` / `height` | No separate shape resource. |
| `ColorRect` (a `Control`) | `ColorRect` (a `Node2D`, centered by default, `cornerRadius`) | Placeholder art: rectangles, circles, pills. |
| `create_tween()`, `tween_property(obj, "position:x", v, t).set_trans(Tween.TRANS_SINE)` | `createTween()`, `tweenProperty(obj, "position:x", v, t).setTrans("sine")` | Transitions and eases are strings (`"sine"`, `"inOut"`). Numbers, `Vector2` and `Color`. |
| `Button` (a `Control`) | `Button` (a `Node2D`, centered by default) | `pressed`, `buttonDown`, `buttonUp`, `mouseEntered`, `mouseExited`; colors per state. |
| `get_global_mouse_position()`, `get_local_mouse_position()`, `Input.is_mouse_button_pressed()` | `getGlobalMousePosition()`, `getLocalMousePosition()`, `Input.isMouseButtonPressed(0)` | Buttons are 0 = left, 1 = middle, 2 = right (DOM order). |
| `Control`, containers, anchors | not yet | Use a `CanvasLayer` with positioned `Label`s, `Button`s and `ColorRect`s. |
| `AnimatedSprite2D` + `SpriteFrames` | `AnimatedSprite2D` + a `.frames.json` file | See [Art and assets](assets.md). A file's frames all come from one image. |
| `AtlasTexture` | `texture: "res://x.frames.json#frame"` on a `Sprite2D` | |
| `AudioStreamPlayer` | same | `stream` is a file path; `loop` is a prop of the player, not the stream. No buses yet. |
| `AudioStreamPlayer2D`, `AnimationPlayer`, `TileMap`, particles | not yet | |
| `PackedScene`, `load()` / `preload("x.tscn")`, `instantiate()` | `load("res://x.scene.json").instantiate()` | One `load`; it is safe at module top level, so it covers `preload` too. |
| `get_tree().change_scene_to_file()`, `change_scene_to_packed()`, `reload_current_scene()` | `getTree().changeSceneToFile()`, `changeSceneToPacked()`, `reloadCurrentScene()` | Deferred to the end of the frame, like Godot 4. |

## Deliberate differences

- **Props, not exports.** `@prop` names the concept (saved configuration) and matches `"props"` in scene files and `set_prop` in MCP. "Prop" is the only name for it.
- **Signals are typed fields**, created with `signal<[...]>()`, and handlers are usually arrow-function fields so `this` stays bound.
- **Scene files are JSON** (`.scene.json`), a flat list of nodes with stable ids, sorted keys, only non-default props. Diffs are clean and agents can read them.
- **A script extends the node's exact type.** Godot allows a less derived base; Loom requires `extends CharacterBody2D` for a `CharacterBody2D`, so every prop and method the script uses exists.
- **Collision layers are 16 bits, and the check is symmetric:** two objects interact only if each one's layer is in the other's mask. In Godot, only the detecting object's mask matters.
- **`CharacterBody2D.moveAndSlide()` uses only the first `CollisionShape2D`.**
- **SpriteFrames and atlas regions are one file.** A `.frames.json` names regions of one image (grid cells or rectangles) and groups them into animations. `Sprite2D.texture` takes `file#frame` where Godot uses an `AtlasTexture`.
- **No `Control` layout yet.** `ColorRect`, `Label` and `Button` are `Node2D`s; HUDs are a `CanvasLayer` with positioned children.
- **Agents step the game manually.** `play` from MCP waits for `step(frames)`, so runs are deterministic. In the editor the game runs in real time.
- **`Math.random()` is allowed but not reproducible.** The seeded helpers (`randf`, `getTree().rng`) are.

## Projects

| Godot | Loom |
| --- | --- |
| `project.godot` | `loom.project.json` (name, `mainScene`, `display`, `input`, `physics`, `seed`) |
| Input Map (project settings) | `"input": { "jump": ["Space", "KeyW"] }` in `loom.project.json`; keys are `KeyboardEvent.code` names |
| `res://` | `res://` (the project folder) |
| `.tscn` / `.gd` | `.scene.json` / `.ts` |
| Export templates | `export_web` / the Export button: a static website |
