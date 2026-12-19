# Mouse input and buttons
<!-- summary: A clickable `Button`, dragging a node with the mouse, and driving both over MCP with `send_input` pointer input. -->
<!-- agent: Mouse: Button nodes (under a CanvasLayer for menus) emit pressed on click. Scripts read getGlobalMousePosition()/getLocalMousePosition(), Input.isMouseButtonPressed(0), or mouse events in input(event). Test with send_input {"pointer": "click", "at": "Hud/Start"} then step 2 frames. -->
<!-- order: 45 -->

Click-driven games (cards, puzzles, menus) use the pointer. This recipe builds a menu `Button` and a card you drag with the mouse, then drives both over MCP with `send_input`.

## Scripts

A `Button` emits `pressed` when it's clicked (pressed and released over it). The level script listens and updates a label:

```ts
// res://scripts/Table.ts
import { Button, Label, Node2D } from "@loom/runtime";

/** Counts clicks on the Deal button. */
export class Table extends Node2D {
  deals = 0;

  ready() {
    this.$<Button>("Hud/Deal").pressed.connect(this.onDeal);
  }

  onDeal = () => {
    this.deals++;
    this.$<Label>("Hud/Status").text = `Deals: ${this.deals}`;
  };
}
```

For dragging, a node reads mouse events in `input(event)`. `getLocalMousePosition()` gives the pointer in the node's own coordinates (through the camera), so the hit test is a rectangle check:

```ts
// res://scripts/Card.ts
import { ColorRect, InputEvent, Vector2 } from "@loom/runtime";

/** A card you can pick up and drop with the left mouse button. */
export class Card extends ColorRect {
  dragging = false;
  private grab = new Vector2();

  input(event: InputEvent) {
    if (event.kind === "mouseButton" && event.button === 0) {
      const local = this.getLocalMousePosition();
      const inside = Math.abs(local.x) <= this.size.x / 2 && Math.abs(local.y) <= this.size.y / 2;
      if (event.pressed && inside) {
        this.dragging = true;
        this.grab = this.globalPosition.sub(this.getGlobalMousePosition());
        this.getTree().setInputAsHandled(event); // cards underneath don't pick it up too
      } else if (!event.pressed) {
        this.dragging = false;
      }
    } else if (event.kind === "mouseMotion" && this.dragging) {
      this.globalPosition = this.getGlobalMousePosition().add(this.grab);
    }
  }
}
```

`Input.isMouseButtonPressed(0)` and `Input.getMousePosition()` (screen pixels) are there for polling in `process` instead.

## Scene

The button goes under a `CanvasLayer`, so it stays put on screen whatever the camera does.

```mcp
new_scene {"path": "res://scenes/Table.scene.json", "rootName": "Table"}
attach_script {"path": ".", "script": "res://scripts/Table.ts"}
add_node {"parent": ".", "type": "CanvasLayer", "name": "Hud"}
add_node {"parent": "Hud", "type": "Button", "name": "Deal", "props": {"text": "Deal", "position": [576, 600], "size": [160, 48]}}
add_node {"parent": "Hud", "type": "Label", "name": "Status", "props": {"text": "Deals: 0", "position": [24, 24], "fontSize": 24}}
add_node {"parent": ".", "type": "ColorRect", "name": "Card", "script": "res://scripts/Card.ts", "props": {"position": [300, 300], "size": [80, 120], "color": "#eceff4"}}
save_scene {}
```

## Driving it over MCP

`send_input` with `pointer` sends mouse input. `"at"` is a node path (it aims at the node's center) or `[x, y]` in world coordinates; add `"space": "screen"` for viewport pixels. A click presses on the next frame and releases on the one after, so step at least 2 frames; the reply says how many.

```mcp
play {}
send_input {"pointer": "click", "at": "Hud/Deal"}
step {"frames": 2}
send_input {"pointer": "drag", "at": "Card", "to": [700, 250], "frames": 10}
step {"frames": 11}
```

After that, `Hud/Status.text` is `"Deals: 1"` and the card sits at (700, 250). Other pointer kinds: `press` and `release` (hold a button across steps), `move` (hover), and `"button": "right"` or `"middle"`.

The `Button` has `color`, `hoverColor`, `pressedColor`, `textColor`, `fontSize`, `cornerRadius` and `disabled`, and signals `buttonDown`, `buttonUp`, `mouseEntered` and `mouseExited` besides `pressed`. A pressed button marks the click as handled, so `unhandledInput` doesn't see it. When buttons overlap, the one on the highest `CanvasLayer`, then the last in the tree, gets the click.
