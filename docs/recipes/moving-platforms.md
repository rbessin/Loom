# Moving platforms and conveyors
<!-- summary: `AnimatableBody2D` platforms characters ride; conveyor belts. -->
<!-- agent: Moving platforms: AnimatableBody2D, moved by setting position in its physicsProcess; characters standing on it ride along. Conveyors: StaticBody2D.constantLinearVelocity. -->
<!-- order: 30 -->

Use `AnimatableBody2D` for anything you move from code that characters stand on: platforms, elevators, doors. Set its `position` in `physicsProcess`; a `CharacterBody2D` standing on it rides along, and keeps the platform's velocity when it jumps off (like Godot).

Don't use a `StaticBody2D` and change its position: characters don't ride it. Don't use a `CharacterBody2D` for platforms either.

## Back-and-forth platform

```ts
// res://scripts/MovingPlatform.ts
import { AnimatableBody2D, Vector2, prop } from "@loom/runtime";

/** Moves by `travel` and back, easing at both ends. */
export class MovingPlatform extends AnimatableBody2D {
  /** Offset of the far end from the start position, in pixels. */
  @prop travel = new Vector2(240, 0);
  /** Seconds for a full round trip. */
  @prop({ min: 0.1 }) duration = 3;

  private start = new Vector2();
  private t = 0;

  ready() {
    this.start = this.position.clone();
  }

  physicsProcess(delta: number) {
    this.t += delta;
    const k = 0.5 - 0.5 * Math.cos((this.t / this.duration) * Math.PI * 2);
    this.position.set(this.start.x + this.travel.x * k, this.start.y + this.travel.y * k);
  }
}
```

The player only needs a normal `moveAndSlide()` script; this one is the minimum:

```ts
// res://scripts/Player.ts
import { CharacterBody2D, Input, prop } from "@loom/runtime";

export class Player extends CharacterBody2D {
  @prop speed = 240;
  @prop gravity = 1500;
  @prop jumpVelocity = 620;

  physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }
}
```

```mcp
new_scene {"path": "res://scenes/Platforms.scene.json", "rootName": "Level"}
add_node {"parent": ".", "type": "AnimatableBody2D", "name": "Platform", "script": "res://scripts/MovingPlatform.ts", "props": {"position": [400, 500], "travel": [300, 0], "duration": 4}, "children": [{"type": "CollisionShape2D", "props": {"size": [160, 20]}}, {"type": "ColorRect", "props": {"size": [160, 20], "color": "#8d6e63"}}]}
add_node {"parent": ".", "type": "CharacterBody2D", "name": "Player", "script": "res://scripts/Player.ts", "props": {"position": [400, 460]}, "children": [{"type": "CollisionShape2D", "props": {"size": [28, 44]}}, {"type": "ColorRect", "props": {"size": [28, 44], "color": "#4fc3f7"}}]}
save_scene {}
```

Check that the player rides it with no input:

```text
play {}
step {"frames": 30, "watch": ["Player.isOnFloor"]}       -> true
step {"frames": 60, "watch": ["Player", "Platform"]}     -> both moved right by about the same amount
```

An elevator is the same script with `"travel": [0, -200]`. A door that opens once: move toward a target with `moveToward` instead of the cosine.

## Conveyor belt

A `StaticBody2D` with `constantLinearVelocity` doesn't move, but carries what stands on it at that velocity:

```mcp
add_node {"parent": ".", "type": "StaticBody2D", "name": "Conveyor", "props": {"position": [800, 600], "constantLinearVelocity": [150, 0]}, "children": [{"type": "CollisionShape2D", "props": {"size": [300, 20]}}, {"type": "ColorRect", "props": {"size": [300, 20], "color": "#607d8b"}}]}
add_node {"parent": ".", "type": "CharacterBody2D", "name": "Rider", "script": "res://scripts/Player.ts", "props": {"position": [720, 560]}, "children": [{"type": "CollisionShape2D", "props": {"size": [28, 44]}}]}
```

## Notes

- `getPlatformVelocity()` on the character tells you how fast the floor is moving; `getFloorCollider()` returns the platform itself.
- `getRealVelocity()` includes the ride; `velocity` doesn't.
- Bouncy or slippery surfaces: `bounce` (0..1) and `friction` on `StaticBody2D` and `RigidBody2D`. They affect rigid bodies, not characters, whose movement is up to their script.
