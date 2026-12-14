# Stomping enemies
<!-- summary: Defeating enemies by landing on them, side hits that hurt, respawning via a signal. -->
<!-- agent: Stomping: moveAndSlide zeroes velocity on landing, before Area signals fire, so don't test velocity.y in bodyEntered. In the player, after moveAndSlide: for each getSlideCollision(i), if getCollider() is an enemy and getNormal().y < -0.7, it's a stomp. Or compare positions (player's bottom above the enemy's top). -->
<!-- order: 20 -->

Landing on an enemy defeats it and bounces the player; touching it from the side hurts the player. Uses slide collisions for the stomp and an `Area2D` hurtbox for damage.

## Why not check `velocity.y` in `bodyEntered`?

`moveAndSlide()` zeroes `velocity.y` on landing, and it runs before `Area2D` signals fire, so by the time `bodyEntered` arrives the player is no longer "falling". Decide stomps right after `moveAndSlide()` instead, from the collisions it reports: a collision whose normal points up (`getNormal().y < -0.7`) means the player hit the enemy's top.

## Scripts

```ts
// res://scripts/Enemy.ts
import { CharacterBody2D, prop } from "@loom/runtime";

/** Walks back and forth and turns around at walls. Dies when stomped. */
export class Enemy extends CharacterBody2D {
  @prop speed = 60;
  @prop gravity = 1500;
  private dir = -1;

  ready() {
    this.addToGroup("enemies");
  }

  physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    this.velocity.x = this.dir * this.speed;
    this.moveAndSlide();
    if (this.isOnWall()) this.dir = -this.dir;
  }

  stomped() {
    this.queueFree();
  }
}
```

```ts
// res://scripts/Player.ts
import { Area2D, CharacterBody2D, Input, Node2D, prop, signal } from "@loom/runtime";
import type { Enemy } from "./Enemy";

/** Platformer player that stomps enemies and gets hurt touching them from the side. */
export class Player extends CharacterBody2D {
  @prop speed = 240;
  @prop gravity = 1500;
  @prop jumpVelocity = 620;
  @prop stompBounce = 420;

  died = signal<[cause: string]>();

  ready() {
    this.$<Area2D>("Hurtbox").bodyEntered.connect(this.onHurtboxBody);
  }

  physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();

    // Stomp: we hit an enemy's top during this move.
    for (let i = 0; i < this.getSlideCollisionCount(); i++) {
      const c = this.getSlideCollision(i);
      const hit = c.getCollider();
      if (hit && hit.isInGroup("enemies") && c.getNormal().y < -0.7) {
        (hit as Enemy).stomped();
        this.velocity.y = -this.stompBounce;
      }
    }
  }

  onHurtboxBody = (body: Node2D) => {
    if (body.isInGroup("enemies") && !body.isQueuedForDeletion()) this.died.emit("enemy");
  };
}
```

```ts
// res://scripts/Level.ts
import { Node2D, Vector2, print, prop } from "@loom/runtime";
import type { Player } from "./Player";

/** Respawns the player when it dies and counts deaths. */
export class Level extends Node2D {
  @prop spawn = new Vector2(200, 560);
  deaths = 0;

  onPlayerDied(cause: string) {
    this.deaths++;
    const player = this.$<Player>("Player");
    player.globalPosition = this.spawn.clone();
    player.velocity.set(0, 0);
    print("player died:", cause);
  }
}
```

## Scene

The hurtbox is wider than the body (it reaches the enemy on a side touch) but shorter (it stays clear of an enemy the player stands on). Body 28×44, hurtbox 36×36.

```mcp
new_scene {"path": "res://scenes/Stomp.scene.json", "rootName": "Level"}
attach_script {"path": ".", "script": "res://scripts/Level.ts"}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Floor", "props": {"position": [576, 620]}, "children": [{"type": "CollisionShape2D", "props": {"size": [1600, 40]}}, {"type": "ColorRect", "props": {"size": [1600, 40], "color": "#3a3f4b"}}]}
add_node {"parent": ".", "type": "CharacterBody2D", "name": "Player", "script": "res://scripts/Player.ts", "props": {"position": [200, 560]}, "children": [{"type": "CollisionShape2D", "props": {"size": [28, 44]}}, {"type": "ColorRect", "props": {"size": [28, 44], "color": "#4fc3f7"}}, {"type": "Area2D", "name": "Hurtbox", "children": [{"type": "CollisionShape2D", "props": {"size": [36, 36]}}]}]}
add_node {"parent": ".", "type": "CharacterBody2D", "name": "Enemy", "script": "res://scripts/Enemy.ts", "props": {"position": [700, 580]}, "children": [{"type": "CollisionShape2D", "props": {"size": [32, 32]}}, {"type": "ColorRect", "props": {"size": [32, 32], "color": "#ef5350"}}]}
connect_signal {"from": "Player", "signal": "died", "to": ".", "method": "onPlayerDied"}
save_scene {}
```

## Testing it

Put the player above the enemy in the running game instead of editing the scene:

```text
play {}
step {"frames": 20}
get_node {"path": "Enemy", "source": "game"}                     -> note its globalPosition
set_prop {"path": "Player", "prop": "globalPosition", "value": [<enemy x>, 450], "source": "game"}
step {"frames": 40, "watch": ["Player.velocity", "/Level.deaths"]}
get_tree {"source": "game"}                                       -> Enemy is gone, deaths is 0
```

For the side hit, play again and let the enemy walk into the player: `deaths` goes to 1 and the log shows `player died: enemy`.

## Variations

- **Several enemies:** instance an enemy scene (see [scene instancing](scene-instancing.md)); the group test works for all of them.
- **Hold jump for a higher bounce:** `this.velocity.y = -(Input.isActionPressed("jump") ? this.jumpVelocity : this.stompBounce)`.
- **Enemies that can't be stomped:** give them another group (`"spiky"`) and only stomp `"enemies"`.
