# Concepts

The ideas you need to build a Loom game. If you know Godot, most of this will be familiar; [Godot to Loom](godot-to-loom.md) lists the differences.

## Project

A project is a folder:

```text
my-game/
  loom.project.json   name, main scene, display size, input map, physics, random seed
  scenes/             *.scene.json
  scripts/            *.ts, one class per file
  assets/             images, fonts, anything else
```

`res://` means the project root: `res://scripts/Player.ts`, `res://assets/hero.png`.

## Nodes and the scene tree

A game is a tree of **nodes**. Each node has a type (`Sprite2D`, `CharacterBody2D`, `Timer`, ...), a name unique among its siblings, children, and props. The [reference](../reference/README.md) lists every type.

Nodes are addressed by **path**: `/Level/Player/Hitbox` from the root, or relative from a node: `Hitbox`, `../Enemy`. In MCP tools, a path without a leading `/` is relative to the scene root, and `.` (or the root's own name, such as `Level`) is the root itself. A node with `uniqueName: true` can be found from anywhere in its scene as `%Name`.

Composition means children: a player is a `CharacterBody2D` with a `CollisionShape2D` (its shape), a `Sprite2D` or `ColorRect` (its look), maybe an `Area2D` (a hurtbox) and a `Camera2D`.

## Scenes

A **scene** is a saved tree of nodes: a `.scene.json` file. A level is a scene; so is a coin or an enemy you reuse. Placing a scene inside another makes an **instance**: it stays linked to its file, and only the props you change on it are saved (see [scene instancing](../recipes/scene-instancing.md)).

The project's `mainScene` is what runs first and what an export starts with.

Scene files are plain JSON, sorted and indented for clean diffs. Nodes are listed flat with stable ids; only non-default props are written. You rarely need to read them, but you can.

## Props

A **prop** is a node's saved configuration: `position`, `texture`, a player's `speed`. Props are saved in the scene, can be overridden per instance, show in the editor's Inspector, can be set by agents with `set_prop`, and keep their values across script hot reloads.

Values in JSON: numbers, strings, booleans, `[x, y]` for vectors, `"#rrggbb"` or `"#rrggbbaa"` for colors, `"res://..."` for resources.

In a script, `@prop` declares one. The type comes from the initializer; hints are optional:

```ts
@prop speed = 200;                                    // float
@prop({ type: "int", min: 0, max: 9 }) lives = 3;     // int with limits
@prop({ enum: ["left", "right"] }) facing: "left" | "right" = "left";
@prop({ resource: "Texture" }) icon: string | null = null;
@prop spawn = new Vector2(100, 400);                  // vector2
@prop tint = new Color(1, 0.5, 0.5, 1);               // color
```

Fields without `@prop` are runtime state: not saved and not settable from the editor. Use them for things like `coins = 0` or timers.

## Scripts

A script gives one node behavior. It's a TypeScript file exporting one class, named like the file, that extends the node's exact type (a `CharacterBody2D` gets a script that `extends CharacterBody2D`). Everything comes from `"@loom/runtime"`.

```ts
// res://scripts/Spinner.ts
import { Node2D, prop } from "@loom/runtime";

export class Spinner extends Node2D {
  @prop({ degrees: true }) speed = Math.PI; // radians per second; the Inspector shows degrees

  process(delta: number) {
    this.rotation += this.speed * delta;
  }
}
```

Saving a script compiles and type-checks it, and nodes using it hot-reload with their props kept. Compile and type errors come back with `file:line:column`.

**Lifecycle hooks** are optional methods, called in the same order as Godot:

| Hook | When |
| --- | --- |
| `enterTree()` | The node was added to the running tree. Parents before children. |
| `ready()` | Once, after the node and all its children entered. Children before parents, so a parent's `ready()` can use its children. |
| `physicsProcess(delta)` | Every physics step, 60 times a second by default. Movement and game logic go here. |
| `process(delta)` | Every rendered frame. Visual-only things (bobbing, blinking). |
| `input(event)`, `unhandledInput(event)` | Input events. Most games poll `Input` in `physicsProcess` instead. |
| `exitTree()` | The node is being removed. |

Useful calls on any node: `this.$<T>("Path")` (or `getNode`) finds a node and throws an error naming the closest match if it's missing; `getNodeOrNull` returns `null` instead. `queueFree()` deletes a node at the end of the frame. `getTree()` gives the `SceneTree` (groups, `rng`, `paused`, time, `changeSceneToFile`, `reloadCurrentScene`). `load("res://scenes/X.scene.json").instantiate()` builds a copy of a scene to `addChild`. `print(...)` writes to the log that `get_logs` and the editor's Output panel show. `createTween()` animates props over time (see [tweens](../recipes/tweens.md)).

## Signals

A **signal** is an event a node announces. Declare it as a typed field and emit it:

```ts
died = signal<[cause: string]>();
// ...
this.died.emit("lava");
```

Listen in code with `connect`, usually in `ready()`. Use an arrow-function field as the handler so `this` stays bound:

```ts
ready() {
  this.$<Area2D>("Hitbox").bodyEntered.connect(this.onHit);
}
onHit = (body: Node2D) => { /* ... */ };
```

Or connect in the scene (the editor, or the `connect_signal` tool) to a method of the target's script by name. Those connections are saved with the scene. Connections are removed automatically when either node is freed.

Built-in signals: `Area2D.bodyEntered` / `bodyExited` / `areaEntered` / `areaExited`, `RigidBody2D.bodyEntered` / `bodyExited` (with `contactMonitor` on), `Timer.timeout`, and `treeEntered` / `treeExiting` on every node.

## Groups

A **group** is a tag. `addToGroup("enemies")` in code, or `groups` in `add_node` / `instance_scene`, `add_to_group`, or the Inspector in the editor (saved with the scene). Then `isInGroup("enemies")`, `getTree().getNodesInGroup("enemies")`, or `getTree().callGroup("enemies", "freeze")` to call a method on all of them. Groups replace a global event bus: there isn't one.

## Physics

Physics uses Rapier. Bodies and areas need a `CollisionShape2D` child (rectangle `size`, circle `radius`, or capsule `radius` + `height`).

| Type | Use for |
| --- | --- |
| `StaticBody2D` | Floors, walls. `constantLinearVelocity` makes a conveyor. |
| `AnimatableBody2D` | Things you move from code that others stand on: moving platforms, doors. |
| `RigidBody2D` | Things physics moves: crates, balls. `applyCentralImpulse`, `linearVelocity`. `contactMonitor` + `bodyEntered` to know what hit it. |
| `CharacterBody2D` | Players and enemies: set `velocity`, call `moveAndSlide()`. Then `isOnFloor()`, `isOnWall()`, `getSlideCollision(i)`. Or `moveAndCollide(motion)` to stop at the first hit (bouncing balls, bullets). |
| `Area2D` | Detecting overlaps (pickups, hurtboxes, triggers): `bodyEntered`, `getOverlappingBodies()`. Doesn't block. |

`CharacterBody2D` isn't affected by gravity on its own: add it in your script (`velocity.y += gravity * delta`). Project gravity (`physics.gravity` in `loom.project.json`, default `[0, 980]`) applies to rigid bodies.

`collisionLayer` and `collisionMask` are 16-bit masks. Two objects interact only if each one's layer is in the other's mask (Godot checks one direction; Loom checks both).

## Coordinates and math

Y points down, units are pixels, angles are radians in code (the Inspector shows degrees). The default display is 1152×648; the current `Camera2D` is centered on the screen. Children of a `CanvasLayer` draw in screen space instead (HUDs).

`Vector2`, `Rect2`, `Transform2D` and `Color` use Godot's method names (`length()`, `normalized()`, `distanceTo()`, `lerp()`, `angle()`, `rotated()`). Methods return new values; `...InPlace` variants change the vector itself. Helpers: `clamp`, `lerp`, `moveToward`, `degToRad`, `wrapf`.

## Input

Actions are named in `loom.project.json`:

```json
"input": { "jump": ["Space", "ArrowUp", "KeyW"], "shoot": ["KeyJ", "Mouse0"] }
```

Keys use `KeyboardEvent.code` names (`KeyA`, `Space`, `ArrowLeft`); `Mouse0`, `Mouse1`, `Mouse2` are mouse buttons. For the pointer itself, use `getGlobalMousePosition()` / `getLocalMousePosition()` on a node, `Input.isMouseButtonPressed(0)`, mouse events in `input(event)`, or a `Button` node (see [mouse and buttons](../recipes/mouse-and-buttons.md)). Read them with `Input.isActionPressed("jump")`, `isActionJustPressed`, `isActionJustReleased`, `Input.getAxis("move_left", "move_right")` (-1..1) or `Input.getVector(...)`. New projects have `move_left`, `move_right`, `move_up`, `move_down`, `jump`, and the `ui_*` actions.

## Determinism

Random numbers come from the scene tree's seeded generator: `randf()`, `randfRange(a, b)`, `randiRange(a, b)` or `getTree().rng`. The seed is `seed` in `loom.project.json`. With the same seed and inputs, stepping the game gives the same result every time, which is what lets an agent test a mechanic reliably. `Math.random()` works but isn't reproducible.

## Play mode

Playing copies the edited scene into a fresh running game. Nothing that happens while playing changes the scene; stop discards it. In the editor, the game runs in real time. For agents, `play` waits for `step(frames)`, so every run is deterministic.
