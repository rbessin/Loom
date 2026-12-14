# Scene instancing and spawning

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

Scripts can't load a scene file at runtime yet (there's no `PackedScene`/`preload` equivalent). To spawn things while the game runs, build the nodes in code and `addChild` them. They behave exactly like nodes from a scene.

```ts
// res://scripts/CrateSpawner.ts
import { CollisionShape2D, Color, ColorRect, Node2D, RigidBody2D, Timer, prop, randfRange } from "@loom/runtime";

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
    const crate = new RigidBody2D();
    crate.name = "Crate"; // addChild makes it unique: Crate, Crate2, ...
    crate.position.set(randfRange(-this.spread, this.spread), 0);
    const shape = new CollisionShape2D();
    shape.size.set(24, 24);
    const look = new ColorRect();
    look.size.set(24, 24);
    look.color = Color.fromHex("#8d6e63");
    crate.addChild(shape);
    crate.addChild(look);
    this.addChild(crate);
  };
}
```

```mcp
add_node {"parent": ".", "type": "Node2D", "name": "Spawner", "script": "res://scripts/CrateSpawner.ts", "props": {"position": [576, 50]}}
```

`randfRange` uses the scene tree's seeded random number generator, so a run with the same inputs spawns crates in the same places every time. `Math.random()` works too, but isn't reproducible.

Nodes added while the game runs are runtime state: they're never saved into the scene, and `stop` discards them.
