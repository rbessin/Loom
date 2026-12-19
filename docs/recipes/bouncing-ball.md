# Bouncing balls and contact signals
<!-- summary: Breakout ball with `moveAndCollide` + `bounce`; `RigidBody2D.contactMonitor` and `bodyEntered`. -->
<!-- agent: Bouncing balls/bullets: CharacterBody2D, const c = this.moveAndCollide(this.velocity.mul(delta)); if (c) this.velocity = this.velocity.bounce(c.getNormal()). c.getCollider(), c.getRemainder(). Takes a motion in pixels, not a velocity. What hit a RigidBody2D: set its contactMonitor prop true, then bodyEntered/bodyExited(body) signals and getCollidingBodies(). -->
<!-- order: 25 -->

A breakout-style ball that bounces off walls, a paddle and bricks, and a crate that reacts when something hits it. Covers `moveAndCollide()` with `Vector2.bounce()`, and `RigidBody2D.contactMonitor` with `bodyEntered`.

## Which tool for which bounce?

- **You control the ball's speed exactly** (breakout, pong, bullets that ricochet): make it a `CharacterBody2D` and call `moveAndCollide(velocity * delta)`. It stops at the first obstacle and returns a `KinematicCollision2D` (or `null`). Reflect with `velocity = velocity.bounce(collision.getNormal())`. Unlike `moveAndSlide()`, it takes a motion in pixels (not a velocity), doesn't slide, and doesn't change `velocity` or `isOnFloor()`.
- **Physics should decide** (crates, debris, a ball that loses energy): use a `RigidBody2D` with `bounce`. Turn on `contactMonitor` to get `bodyEntered(body)` / `bodyExited(body)` and `getCollidingBodies()` when solid bodies start and stop touching it.

## Scripts

```ts
// res://scripts/Ball.ts
import { CharacterBody2D, Vector2, prop } from "@loom/runtime";

/** Moves at a constant speed and bounces off everything; breaks bricks. */
export class Ball extends CharacterBody2D {
  @prop speed = 420;
  score = 0;

  ready() {
    this.velocity = new Vector2(0.6, -1).normalized().mul(this.speed);
  }

  physicsProcess(delta: number) {
    const hit = this.moveAndCollide(this.velocity.mul(delta));
    if (!hit) return;
    const normal = hit.getNormal();
    this.velocity = this.velocity.bounce(normal);
    const other = hit.getCollider();
    if (other?.isInGroup("bricks") && !other.isQueuedForDeletion()) {
      other.queueFree();
      this.score++;
    }
    // Spend the rest of this frame's motion in the new direction.
    this.moveAndCollide(hit.getRemainder().bounce(normal));
  }
}
```

```ts
// res://scripts/Paddle.ts
import { CharacterBody2D, Input, prop } from "@loom/runtime";

/** Slides left and right with the move actions. */
export class Paddle extends CharacterBody2D {
  @prop speed = 500;

  physicsProcess() {
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }
}
```

```ts
// res://scripts/Crate.ts
import { CollisionObject2D, RigidBody2D, print } from "@loom/runtime";

/** Logs every body that lands on or hits it. Needs contactMonitor on (set in the scene). */
export class Crate extends RigidBody2D {
  hits = 0;

  ready() {
    this.bodyEntered.connect(this.onBodyEntered);
  }

  onBodyEntered = (body: CollisionObject2D) => {
    this.hits++;
    print("thud:", body.name);
  };
}
```

## Scene

The walls are a closed box, so the ball never leaves. Bricks are tagged with the `bricks` group.

```mcp
new_scene {"path": "res://scenes/Breakout.scene.json", "rootName": "Breakout"}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Top", "props": {"position": [576, 10]}, "children": [{"type": "CollisionShape2D", "props": {"size": [1152, 20]}}, {"type": "ColorRect", "props": {"size": [1152, 20], "color": "#3a3f4b"}}]}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Bottom", "props": {"position": [576, 638]}, "children": [{"type": "CollisionShape2D", "props": {"size": [1152, 20]}}, {"type": "ColorRect", "props": {"size": [1152, 20], "color": "#3a3f4b"}}]}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Left", "props": {"position": [10, 324]}, "children": [{"type": "CollisionShape2D", "props": {"size": [20, 648]}}, {"type": "ColorRect", "props": {"size": [20, 648], "color": "#3a3f4b"}}]}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Right", "props": {"position": [1142, 324]}, "children": [{"type": "CollisionShape2D", "props": {"size": [20, 648]}}, {"type": "ColorRect", "props": {"size": [20, 648], "color": "#3a3f4b"}}]}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Brick1", "props": {"position": [376, 120]}, "children": [{"type": "CollisionShape2D", "props": {"size": [180, 30]}}, {"type": "ColorRect", "props": {"size": [180, 30], "color": "#ef5350"}}]}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Brick2", "props": {"position": [576, 120]}, "children": [{"type": "CollisionShape2D", "props": {"size": [180, 30]}}, {"type": "ColorRect", "props": {"size": [180, 30], "color": "#ffa726"}}]}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Brick3", "props": {"position": [776, 120]}, "children": [{"type": "CollisionShape2D", "props": {"size": [180, 30]}}, {"type": "ColorRect", "props": {"size": [180, 30], "color": "#66bb6a"}}]}
add_to_group {"path": "Brick1", "group": "bricks"}
add_to_group {"path": "Brick2", "group": "bricks"}
add_to_group {"path": "Brick3", "group": "bricks"}
add_node {"parent": ".", "type": "CharacterBody2D", "name": "Paddle", "script": "res://scripts/Paddle.ts", "props": {"position": [576, 590]}, "children": [{"type": "CollisionShape2D", "props": {"size": [140, 16]}}, {"type": "ColorRect", "props": {"size": [140, 16], "color": "#eceff4"}}]}
add_node {"parent": ".", "type": "CharacterBody2D", "name": "Ball", "script": "res://scripts/Ball.ts", "props": {"position": [576, 540]}, "children": [{"type": "CollisionShape2D", "props": {"shape": "circle", "radius": 8}}, {"type": "ColorRect", "props": {"size": [16, 16], "cornerRadius": 8, "color": "#ffffff"}}]}
add_node {"parent": ".", "type": "RigidBody2D", "name": "Crate", "script": "res://scripts/Crate.ts", "props": {"position": [150, 400], "contactMonitor": true}, "children": [{"type": "CollisionShape2D", "props": {"size": [40, 40]}}, {"type": "ColorRect", "props": {"size": [40, 40], "color": "#a1887f"}}]}
save_scene {}
```

## Testing it

```text
play {}
step {"frames": 600, "watch": ["Ball.score", "Crate.hits"]}   -> score goes up as bricks break; the crate logged "thud: Bottom"
get_tree {"source": "game"}                                    -> broken bricks are gone
get_logs {}
```

## Notes

- `getNormal()` points away from what was hit, toward the ball, so `bounce()` reflects off the surface. `getAngle()` gives the surface's slope (0 for a floor).
- `moveAndCollide(motion, true)` only tests: it returns the collision without moving.
- Paddle "english": tilt the bounce by where the ball hit, e.g. `velocity.x += (this.globalPosition.x - paddle.globalPosition.x) * 4` when `getCollider()` is the paddle.
- `bodyEntered` fires once per touching body (not per contact point), after the physics step. Areas don't trigger it: use an `Area2D` for that.
