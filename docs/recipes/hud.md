# HUD with a CanvasLayer
<!-- summary: Score display with `CanvasLayer` and `Label`; signals, groups and unique names. -->
<!-- agent: HUDs and menus go under a CanvasLayer node: its children draw in screen space (0,0 = top-left) and ignore the camera. -->
<!-- order: 40 -->

Children of a `CanvasLayer` draw in screen space: `(0, 0)` is the top-left of the game view and the camera doesn't move them. Put scores, health bars and menus there.

This recipe shows a score that goes up when the player picks up coins. It also shows the usual way to wire things in Loom: coins announce a signal, the level script listens and updates a `Label` it finds by unique name.

## Scripts

```ts
// res://scripts/Coin.ts
import { Area2D, Node2D, prop, signal } from "@loom/runtime";

/** Disappears when the player touches it and emits `collected`. */
export class Coin extends Area2D {
  @prop value = 1;
  collected = signal<[value: number]>();

  ready() {
    this.addToGroup("coins");
    this.bodyEntered.connect(this.onBody);
  }

  onBody = (body: Node2D) => {
    if (!body.isInGroup("player")) return;
    this.collected.emit(this.value);
    this.queueFree();
  };
}
```

```ts
// res://scripts/Level.ts
import { Label, Node2D } from "@loom/runtime";
import type { Coin } from "./Coin";

/** Keeps the score and shows it in the HUD. */
export class Level extends Node2D {
  score = 0;

  ready() {
    for (const coin of this.getTree().getNodesInGroup<Coin>("coins")) coin.collected.connect(this.onCoinCollected);
    this.updateHud();
  }

  onCoinCollected = (value: number) => {
    this.score += value;
    this.updateHud();
  };

  updateHud() {
    this.$<Label>("%Score").text = `Score: ${this.score}`;
  }
}
```

`ready()` runs bottom-up, so by the time the level's `ready()` runs, every coin has run its own and joined the `"coins"` group.

`%Score` finds the node named `Score` whose `uniqueName` prop is true, wherever it is in the scene. Moving the label inside the HUD later doesn't break the script.

## Scene

The player here is a bare body in the `"player"` group, placed so it falls onto the first coin. Use the player from [character movement](character-movement.md) in a real game.

```mcp
new_scene {"path": "res://scenes/Hud.scene.json", "rootName": "Level"}
attach_script {"path": ".", "script": "res://scripts/Level.ts"}
add_node {"parent": ".", "type": "CanvasLayer", "name": "Hud", "children": [{"type": "Label", "name": "Score", "props": {"position": [24, 20], "fontSize": 28, "uniqueName": true}}]}
add_node {"parent": ".", "type": "Area2D", "name": "Coin", "script": "res://scripts/Coin.ts", "props": {"position": [300, 300]}, "children": [{"type": "CollisionShape2D", "props": {"shape": "circle", "radius": 10}}, {"type": "ColorRect", "props": {"size": [20, 20], "cornerRadius": 10, "color": "#ffd54f"}}]}
add_node {"parent": ".", "type": "Area2D", "name": "BigCoin", "script": "res://scripts/Coin.ts", "props": {"position": [600, 300], "value": 5}, "children": [{"type": "CollisionShape2D", "props": {"shape": "circle", "radius": 14}}, {"type": "ColorRect", "props": {"size": [28, 28], "cornerRadius": 14, "color": "#ffb300"}}]}
add_node {"parent": ".", "type": "CharacterBody2D", "name": "Player", "props": {"position": [300, 300]}, "children": [{"type": "CollisionShape2D", "props": {"size": [28, 44]}}]}
add_to_group {"path": "Player", "group": "player"}
save_scene {}
```

```text
play {}
step {"frames": 5, "watch": ["Hud/Score.text"]}       -> "Score: 1"
```

## Notes

- A `CanvasLayer` is a plain `Node`, not a `Node2D`: position its children, not the layer (or use its `offset`). Higher `layer` values draw on top; the world is layer 0.
- Labels are anchored at their top-left by default; `horizontalAlignment: "center"` anchors them at their center (handy for a centered "Game over").
- There's no `Control`/anchor layout yet. Position HUD nodes in pixels against the project's display size (1152×648 by default, in `loom.project.json`).
- A health bar is two `ColorRect`s with `centered: false`: a dark background and a foreground whose `size.x` you set from the health.
- The editor draws `CanvasLayer` content at the game view's place in the world, so you can edit the HUD in place.
