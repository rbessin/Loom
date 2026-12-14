# Tweens: grid moves, fades and pulses
<!-- summary: Grid moves with an ease-out, looping pulses and fades: `createTween`, sequences, `parallel`, loops. -->
<!-- agent: Tweens: const t = this.createTween(); t.tweenProperty(this, "position", new Vector2(300, 100), 0.4).setTrans("sine").setEase("out"); t.tweenCallback(() => ...). Sequential by default, t.parallel() runs the next one alongside, t.setLoops() repeats forever, "modulate:a" tweens one component. -->
<!-- order: 55 -->

A tween animates values over time without code in `process`. `this.createTween()` returns a `Tween` bound to the node. Add tweeners to it right away and it starts on the next frame. It pauses when the node can't process and stops when the node is freed.

## Grid movement

A piece that slides one tile per key press, the usual move in puzzle games. While a move runs, `moving` is true and new presses are ignored.

```ts
// res://scripts/Piece.ts
import { ColorRect, Input, Vector2, prop } from "@loom/runtime";

/** Slides one tile per arrow press, with an ease-out. */
export class Piece extends ColorRect {
  @prop tile = 64;
  @prop moveTime = 0.15;
  moving = false;

  process() {
    if (this.moving) return;
    const dir = Input.getVector("move_left", "move_right", "move_up", "move_down");
    if (dir.x === 0 && dir.y === 0) return;
    this.moving = true;
    const step = Math.abs(dir.x) >= Math.abs(dir.y) ? new Vector2(Math.sign(dir.x), 0) : new Vector2(0, Math.sign(dir.y));
    const t = this.createTween();
    t.tweenProperty(this, "position", step.mul(this.tile), this.moveTime).asRelative().setTrans("quad").setEase("out");
    t.tweenCallback(() => (this.moving = false));
  }
}
```

`asRelative()` makes the final value an offset from where the piece is when the move starts. Without it, the value is absolute.

## A pulsing pickup

`setLoops()` with no argument repeats forever. Tweeners run one after another, and `parallel()` runs the next one alongside the previous one. `"scale:x"` and `"modulate:a"` animate one component of a value.

```ts
// res://scripts/Gem.ts
import { ColorRect, Vector2 } from "@loom/runtime";

/** Grows and fades in a loop. */
export class Gem extends ColorRect {
  ready() {
    const t = this.createTween().setLoops().setTrans("sine");
    t.tweenProperty(this, "scale", new Vector2(1.3, 1.3), 0.4);
    t.parallel().tweenProperty(this, "modulate:a", 0.5, 0.4);
    t.tweenProperty(this, "scale", new Vector2(1, 1), 0.4);
    t.parallel().tweenProperty(this, "modulate:a", 1, 0.4);
  }
}
```

## Scene

```mcp
new_scene {"path": "res://scenes/Board.scene.json", "rootName": "Board"}
add_node {"parent": ".", "type": "ColorRect", "name": "Piece", "script": "res://scripts/Piece.ts", "props": {"position": [96, 96], "size": [56, 56], "color": "#88c0d0"}}
add_node {"parent": ".", "type": "ColorRect", "name": "Gem", "script": "res://scripts/Gem.ts", "props": {"position": [480, 96], "size": [32, 32], "cornerRadius": 16, "color": "#b48ead"}}
save_scene {}
```

Pressing `move_right` for one frame moves the piece from x = 96 to 160 in 0.15 s (9 frames):

```mcp
play {}
send_input {"action": "move_right"}
step {"frames": 1}
send_input {"action": "move_right", "pressed": false}
step {"frames": 10, "watch": ["Piece.position", "Piece.moving"]}
```

## Reference

- Tweeners: `tweenProperty(object, "prop" | "prop:sub", final, seconds)` (numbers, `Vector2`, `Color`), `tweenInterval(seconds)`, `tweenCallback(fn)`, `tweenMethod(fn, from, to, seconds)`.
- Per tweener: `setTrans`, `setEase`, `setDelay`, and for properties `from(value)`, `fromCurrent()`, `asRelative()`.
- Per tween: `parallel()`, `setParallel()`, `chain()`, `setLoops(n)` (0 = forever), `setTrans`, `setEase` (defaults for its tweeners), `setSpeedScale`, `setProcessMode("physics")` to move bodies in step with physics, `pause()`, `play()`, `stop()`, `kill()`, `isRunning()`, and the signals `finished`, `stepFinished` and `loopFinished`.
- Transitions: `linear`, `sine`, `quad`, `cubic`, `quart`, `quint`, `expo`, `circ`, `elastic`, `back`, `bounce`, `spring`. Eases: `in`, `out`, `inOut` (default), `outIn`.
- Stepping with `step` advances tweens by exactly 1/60 s per frame, so tweened games stay deterministic.
