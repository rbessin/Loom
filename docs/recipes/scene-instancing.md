# Scene instancing and spawning
<!-- summary: Reusable scenes, per-instance overrides, spawning scenes from scripts, restarting and switching scenes. -->
<!-- agent: Spawning: build the prefab as its own saved scene, then in a script: const Bullet = load("res://scenes/Bullet.scene.json") (top level is fine); const b = Bullet.instantiate<Area2D>(); b.position = ...; this.addChild(b). Restart: this.getTree().reloadCurrentScene(). Switch: this.getTree().changeSceneToFile(path). Scene changes happen at the end of the frame. -->
<!-- order: 50 -->

Make something once as its own scene (a coin, an enemy, a door), then place copies of it. Each copy is an **instance**: it stays linked to the scene file, and only the props you change on it (overrides) are saved in the level. Editing the coin scene later updates every coin.

## A coin scene

```ts
// res://scripts/Coin.ts
import { Area2D, Node2D, print, prop } from "@loom/runtime";

/** Bobs up and down; the player collects it on contact. */
export class Coin extends Area2D {
  @prop value = 1;
  @prop bobHeight = 4;
  private t = 0;
  private baseY = 0;

  ready() {
    this.baseY = this.position.y;
    this.bodyEntered.connect(this.onBody);
  }

  process(delta: number) {
    this.t += delta;
    this.position.y = this.baseY + Math.sin(this.t * 4) * this.bobHeight;
  }

  onBody = (body: Node2D) => {
    if (!body.isInGroup("player")) return;
    print("collected", this.name, "worth", this.value);
    this.queueFree();
  };
}
```

Build it as its own scene file. The root's type must be the script's base type (`Area2D`).

```mcp
new_scene {"path": "res://scenes/Coin.scene.json", "rootType": "Area2D", "rootName": "Coin"}
attach_script {"path": ".", "script": "res://scripts/Coin.ts"}
add_node {"parent": ".", "type": "CollisionShape2D", "name": "Shape", "props": {"shape": "circle", "radius": 10}}
add_node {"parent": ".", "type": "ColorRect", "name": "Look", "props": {"size": [20, 20], "cornerRadius": 10, "color": "#ffd54f"}}
save_scene {}
```

## Placing instances

`instance_scene` adds a copy. `props` override the instance root; `set_prop` on a node inside the instance stores an override for that node (here, a red coin worth more).

```mcp
new_scene {"path": "res://scenes/Coins.scene.json", "rootName": "Level"}
instance_scene {"parent": ".", "scene": "res://scenes/Coin.scene.json", "name": "Coin1", "props": {"position": [200, 300]}}
instance_scene {"parent": ".", "scene": "res://scenes/Coin.scene.json", "name": "Coin2", "props": {"position": [260, 300]}}
instance_scene {"parent": ".", "scene": "res://scenes/Coin.scene.json", "name": "RedCoin", "props": {"position": [320, 300], "value": 10}}
set_prop {"path": "RedCoin/Look", "prop": "color", "value": "#ef5350"}
save_scene {}
```

`get_tree` shows instances as one line with their overrides:

```text
/Level (Node2D)
  Coin1 (instance res://scenes/Coin.scene.json) pos=(200,300)
  ...
```

In the scene file an instance is a single entry with `instance` and `overrides` (keyed by path inside the instance, `"."` for its root). Instances don't expose their children for structural edits (adding or deleting nodes inside them): change the coin scene for that.

## Spawning at runtime

Scripts spawn copies of a scene with `load(path).instantiate()` (Godot's `PackedScene`). Build the prefab once, as above, and every spawned copy has its script, children, groups and saved signal connections.

A crate scene:

```mcp
new_scene {"path": "res://scenes/Crate.scene.json", "rootType": "RigidBody2D", "rootName": "Crate"}
add_node {"parent": ".", "type": "CollisionShape2D", "name": "Shape", "props": {"size": [24, 24]}}
add_node {"parent": ".", "type": "ColorRect", "name": "Look", "props": {"size": [24, 24], "color": "#8d6e63"}}
save_scene {}
```

A spawner that drops one every `interval` seconds:

```ts
// res://scripts/CrateSpawner.ts
import { Node2D, RigidBody2D, Timer, load, prop, randfRange } from "@loom/runtime";

// load() is fine at the top of a module: the file is looked up when you instantiate.
const Crate = load("res://scenes/Crate.scene.json");

/** Drops a crate from a random x every `interval` seconds. */
export class CrateSpawner extends Node2D {
  @prop interval = 0.5;
  @prop spread = 200;

  ready() {
    const timer = new Timer();
    timer.waitTime = this.interval;
    timer.autostart = true;
    timer.timeout.connect(this.spawn);
    this.addChild(timer);
  }

  spawn = () => {
    const crate = Crate.instantiate<RigidBody2D>();
    crate.position.set(randfRange(-this.spread, this.spread), 0);
    this.addChild(crate); // names stay unique: Crate, Crate2, ...
  };
}
```

```mcp
open_scene {"path": "res://scenes/Coins.scene.json"}
add_node {"parent": ".", "type": "Node2D", "name": "Spawner", "script": "res://scripts/CrateSpawner.ts", "props": {"position": [576, 50]}}
save_scene {}
```

`instantiate()` returns the new root outside the tree; set its props, then `addChild` it. Each copy gets fresh node ids, and `get_tree {"source": "game"}` shows spawned copies as `Crate2 (instance res://scenes/Crate.scene.json)`. A path that doesn't exist throws with the closest match (`load` checks right away when called inside a running game).

`randfRange` uses the scene tree's seeded random number generator, so a run with the same inputs spawns crates in the same places every time. `Math.random()` works too, but isn't reproducible.

Nodes added while the game runs are runtime state: they're never saved into the scene, and `stop` discards them. Building nodes in code (`new RigidBody2D()`, `addChild`) also works when there's no scene for it.

## Restarting and switching scenes

`this.getTree().reloadCurrentScene()` rebuilds the current scene from its file, which resets all runtime state (a restart after game over). `changeSceneToFile("res://scenes/Level2.scene.json")` switches to another scene (title screen to level, level to level), and `changeSceneToPacked(load(...))` takes a PackedScene. Like Godot, both happen at the end of the current frame: the old scene is freed, then the new one is built and added, and `get_logs` records `Scene changed: ...`. When you play an unsaved scene, reloading restarts from the state it was played with.

```ts
// res://scripts/Restart.ts
import { Input, Node2D } from "@loom/runtime";

/** Press ui_accept (Enter or Space) to restart the level. */
export class Restart extends Node2D {
  process() {
    if (Input.isActionJustPressed("ui_accept")) this.getTree().reloadCurrentScene();
  }
}
```

```mcp
attach_script {"path": ".", "script": "res://scripts/Restart.ts"}
save_scene {}
```
