# Character movement
<!-- summary: Platformer player with acceleration, coyote time and jump buffering; camera follow; top-down movement. -->
<!-- order: 10 -->

A platformer character that accelerates, jumps with coyote time and a jump buffer, and has a camera that follows it. Then a top-down variant.

Every recipe in this folder is run by `packages/mcp/src/__tests__/recipes.test.ts`: the scripts are written with `write_script` and the `mcp` blocks are sent as tool calls, exactly as shown. If a recipe breaks, the test fails.

## Platformer player

```ts
// res://scripts/Player.ts
import { CharacterBody2D, Input, moveToward, prop } from "@loom/runtime";

/** Runs, jumps and falls. Coyote time and a jump buffer make jumps feel forgiving. */
export class Player extends CharacterBody2D {
  @prop speed = 260;
  @prop acceleration = 2400;
  @prop friction = 2000;
  @prop gravity = 1500;
  @prop({ min: 0 }) jumpVelocity = 620;
  /** Seconds after leaving a ledge during which a jump still works. */
  @prop coyoteTime = 0.1;
  /** Seconds a jump press is remembered before landing. */
  @prop jumpBuffer = 0.12;

  private sinceFloor = 0;
  private sinceJumpPressed = 1;

  physicsProcess(delta: number) {
    // Gravity.
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;

    // Jump: buffered press + coyote time.
    this.sinceFloor = this.isOnFloor() ? 0 : this.sinceFloor + delta;
    this.sinceJumpPressed = Input.isActionJustPressed("jump") ? 0 : this.sinceJumpPressed + delta;
    if (this.sinceJumpPressed <= this.jumpBuffer && this.sinceFloor <= this.coyoteTime) {
      this.velocity.y = -this.jumpVelocity;
      this.sinceJumpPressed = 1;
      this.sinceFloor = 1;
    }
    // Releasing jump early cuts the jump short.
    if (Input.isActionJustReleased("jump") && this.velocity.y < 0) this.velocity.y *= 0.5;

    // Run with acceleration and friction instead of instant speed changes.
    const dir = Input.getAxis("move_left", "move_right");
    const rate = dir !== 0 ? this.acceleration : this.friction;
    this.velocity.x = moveToward(this.velocity.x, dir * this.speed, rate * delta);

    this.moveAndSlide();
  }
}
```

Build the scene. A body needs a `CollisionShape2D` child; a `ColorRect` is a placeholder look. `add_node` with `children` creates the whole subtree as one undo step.

```mcp
new_scene {"path": "res://scenes/Movement.scene.json", "rootName": "Level"}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Floor", "props": {"position": [576, 620]}, "children": [{"type": "CollisionShape2D", "props": {"size": [1600, 40]}}, {"type": "ColorRect", "props": {"size": [1600, 40], "color": "#3a3f4b"}}]}
add_node {"parent": ".", "type": "CharacterBody2D", "name": "Player", "script": "res://scripts/Player.ts", "props": {"position": [200, 560]}, "children": [{"type": "CollisionShape2D", "props": {"size": [28, 44]}}, {"type": "ColorRect", "props": {"size": [28, 44], "color": "#4fc3f7"}}, {"type": "Camera2D", "props": {"positionSmoothingEnabled": true}}]}
save_scene {}
```

Test it without a browser: play, hold an action, step, and watch values.

```text
play {}
step {"frames": 30, "watch": ["Player.isOnFloor"]}          -> true once it has landed
send_input {"action": "move_right"}
step {"frames": 30, "watch": ["Player"]}                    -> position.x has grown
send_input {"action": "move_right", "pressed": false}
send_input {"action": "jump"}
step {"frames": 10, "watch": ["Player.velocity"]}           -> velocity.y < 0 (rising)
stop {}
```

Notes:

- The camera is a child of the player, so it follows it. `positionSmoothingEnabled` eases it. Set `limitLeft`/`limitRight`/`limitTop`/`limitBottom` to keep it inside the level.
- `moveAndSlide()` uses `velocity` in pixels per second and the physics delta itself. Don't multiply by `delta` before calling it.
- After `moveAndSlide()`, `velocity` has the part that pushed into surfaces removed (landing zeroes `velocity.y`).
- Input action names come from `loom.project.json`. New projects have `move_left`, `move_right`, `move_up`, `move_down`, `jump` and the `ui_*` actions.

## Top-down movement

No gravity: read a direction vector and move.

```ts
// res://scripts/TopDownPlayer.ts
import { CharacterBody2D, Input, prop } from "@loom/runtime";

/** Eight-way movement for top-down games. */
export class TopDownPlayer extends CharacterBody2D {
  @prop speed = 220;

  physicsProcess(_delta: number) {
    const dir = Input.getVector("move_left", "move_right", "move_up", "move_down");
    this.velocity.set(dir.x * this.speed, dir.y * this.speed);
    this.moveAndSlide();
  }
}
```

```mcp
new_scene {"path": "res://scenes/TopDown.scene.json", "rootName": "World", "discardChanges": true}
add_node {"parent": ".", "type": "CharacterBody2D", "name": "Hero", "script": "res://scripts/TopDownPlayer.ts", "props": {"position": [576, 324]}, "children": [{"type": "CollisionShape2D", "props": {"shape": "circle", "radius": 14}}, {"type": "ColorRect", "props": {"size": [28, 28], "cornerRadius": 14, "color": "#ffd54f"}}]}
save_scene {}
```

`Input.getVector` returns a vector of length at most 1, so diagonals aren't faster. To face the movement direction, set `rotation = dir.angle()` when `dir.length() > 0`.
