# Tutorial: your first game

In this tutorial you build **Coin Dash**, a tiny platformer: a block that runs and jumps across platforms to collect four coins, with a counter in the corner and a "You win!" message at the end. It takes about 30 minutes. You use the Loom editor in your browser and write three short scripts.

You don't need to know anything about game engines. If you've used Godot, most of it will feel familiar, and the boxes marked **Godot** point out what matches. Every new term is explained the first time it appears, and the [glossary](../guide/glossary.md) collects them all.

What you'll learn along the way: nodes and the scene tree, props, collision shapes, scripts, signals, groups, and a HUD.

## Before you start

You need [Node.js](https://nodejs.org) 22 or newer and [pnpm](https://pnpm.io/installation), and Chrome or Edge.

Get Loom and build it once (this takes a minute or two):

```text
git clone https://github.com/rbessin/loom
cd loom
pnpm install
pnpm build
```

## 1. Create a project and open the editor

A Loom **project** is just a folder that holds your game: its scenes, scripts and images. Make an empty folder and start Loom on it. From the `loom` folder:

```text
node packages/mcp/dist/cli.js --project ../coin-dash
```

The folder is created if it doesn't exist. The command prints an address, usually http://localhost:7357. Open it in Chrome or Edge: that's the **editor**. Keep the terminal running while you work; closing it stops the editor.

The program you just started is called the **bridge**. It reads and writes your project folder and serves the editor to your browser. (It's also what an AI agent talks to, which is why it lives in the `mcp` package, but you don't need an agent for this tutorial.)

Here's the editor with the finished game open, so you know where things are:

![The Loom editor: the Scene tree on the left, the level in the middle, the Inspector showing the Player's settings on the right](../images/tutorial-editor.jpg)

- **Scene** (top left): the list of everything in your level, as a tree.
- **Files** (bottom left): the files in your project folder. Double-click a script to edit it.
- **Viewport** (middle): what your level looks like. The outlined rectangle is the game's screen, 1152×648 pixels.
- **Output** (bottom): messages from your game and from Loom, including errors.
- **Inspector** (right): the settings of whatever you selected.
- **Toolbar** (top): new scene, save, undo and redo, the select/move/rotate/scale tools, Export, and Play.

## 2. Make a scene

Games in Loom are made of **nodes**. A node is one thing in your game: a character, a wall, a piece of text, a timer. Each node has a **type** that decides what it can do (a `Label` shows text, a `Timer` counts down). Nodes go inside other nodes, so a level is a tree of them: the player node holds its shape and its look; the level holds the player and the platforms. This tree is the **scene tree**.

A **scene** is a tree of nodes saved to a file. Your whole level will be one scene.

1. Click **New scene** in the toolbar (the page icon next to the save button).
2. Set the path to `res://scenes/Level.scene.json` and keep the root type `Node2D`. Click **Create**.

`res://` means "the project folder", so the file lands in `coin-dash/scenes/Level.scene.json`. The scene starts with one node, `Level`, of type `Node2D`. `Node2D` is the basic 2D node: it has a position, a rotation and a scale, and everything else in 2D builds on it. Because it's the first scene in the project, Loom makes it the **main scene**, the one that runs when the game starts.

> **Godot:** same idea as a `.tscn` scene with a `Node2D` root. Loom saves it as JSON.

## 3. Add a floor

A floor has to do two things: look like a floor, and stop the player from falling through. In Loom, as in Godot, those are separate nodes.

1. Select `Level` in the Scene panel and click **Add node**. Type `StaticBody2D` in the search box and add it. A **static body** is a physics object that never moves: floors and walls.
2. Press F2 and rename it `Floor`.
3. With `Floor` selected, click **Add node** again and add a `CollisionShape2D`. A **collision shape** is the invisible outline physics uses. A body without one collides with nothing.
4. Select `Floor` again and add a `ColorRect`, a plain colored rectangle. It's how you draw things before you have any art.

Now set their sizes and the floor's position. Click each node and change these fields in the Inspector:

| Node | Field | Value |
| --- | --- | --- |
| `Floor` | position | `576`, `620` |
| `CollisionShape2D` | size | `1152`, `40` |
| `ColorRect` | size | `1152`, `40` |
| `ColorRect` | color | any dark color you like |

These fields are called **props**: a node's saved settings. Changing a prop in the Inspector changes the scene, and saving writes it to the file.

Positions are in pixels, measured from the top-left corner of the game screen, and **y grows downward**. So `576, 620` is the middle of the screen horizontally, near the bottom. The shape and the rectangle are centered on their parent, so they don't need positions of their own.

Press Ctrl+S to save.

## 4. Add the player

The player is a **character body**: a physics object that your code moves, and that slides along floors and stops at walls instead of passing through them.

1. Select `Level`, add a `CharacterBody2D`, and rename it `Player`.
2. Under `Player`, add a `CollisionShape2D` and a `ColorRect`.
3. Set these props:

| Node | Field | Value |
| --- | --- | --- |
| `Player` | position | `150`, `560` |
| `CollisionShape2D` | size | `28`, `44` |
| `ColorRect` | size | `28`, `44` |
| `ColorRect` | color | something bright |

Your scene tree now looks like this:

```text
Level
  Floor
    CollisionShape2D
    ColorRect
  Player
    CollisionShape2D
    ColorRect
```

Press F5 to play. Nothing moves yet: the player doesn't know about gravity or the keyboard. Press F8 to stop.

## 5. Make the player move

Behavior comes from **scripts**. A script is a TypeScript file attached to one node. It describes what that node does, using **lifecycle methods**: functions with special names that Loom calls for you at the right moment.

1. Select `Player`. In the Inspector, next to **Script**, click **New script**, keep the path `res://scripts/Player.ts`, and click **Create and attach**. The script opens in a tab.
2. Replace its contents with this, then press Ctrl+S:

```ts
// res://scripts/Player.ts
import { CharacterBody2D, Input, prop } from "@loom/runtime";

export class Player extends CharacterBody2D {
  @prop speed = 300; // pixels per second
  @prop jumpVelocity = 600;
  @prop gravity = 1500;

  override ready() {
    this.addToGroup("player");
  }

  override physicsProcess(delta: number) {
    // Fall when in the air.
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    // Jump when the jump key is pressed while standing.
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    // Run left and right.
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }
}
```

Saving compiles the script. If you made a typo, the error is marked on its line; fix it and save again.

Press F5, click the game, and use the arrow keys (or A and D) to run and Space to jump. F8 stops.

Here's what each part does:

- `export class Player extends CharacterBody2D` says "this script is for a `CharacterBody2D`". The class name matches the file name, and the type after `extends` must be the node's exact type.
- `@prop speed = 300` declares a prop. It shows up in the Inspector under `Player`, and you can change it there without touching the code. Try `speed` 500 and play again.
- `ready()` runs once, when the node and its children are in the game. Here it puts the player in a group called `player` (more on groups in step 7).
- `physicsProcess(delta)` runs 60 times a second. `delta` is the time since the last call, in seconds (about 0.0167). Movement always goes here.
- `velocity` is how fast the body moves, in pixels per second, as an x and a y. Negative y is up, so a jump sets it to `-600`.
- `Input.getAxis("move_left", "move_right")` is -1 while left is held, 1 for right, and 0 for neither. `move_left`, `move_right` and `jump` are **input actions**: names for keys, defined in your project's `loom.project.json`, so the code doesn't care which key it is.
- `moveAndSlide()` moves the body by its velocity, slides along whatever it hits, and updates `isOnFloor()`.

> **Godot:** this is `_ready` and `_physics_process` in camelCase, `@export` becomes `@prop`, and `move_and_slide` becomes `moveAndSlide`. Like Godot 4, `CharacterBody2D` has no built-in gravity; you add it yourself. The [Godot to Loom](../guide/godot-to-loom.md) page has the full mapping.

## 6. Add platforms

1. Select `Floor` and press Ctrl+D to duplicate it. Rename the copy `Platform1`.
2. Set `Platform1`'s position to `400`, `510`, and both its `CollisionShape2D` and `ColorRect` sizes to `200`, `20`.
3. Duplicate `Platform1` to make `Platform2`, at `750`, `420`.

You can also drag nodes around in the viewport with the move tool (W). Play and check that you can jump onto both platforms. If one is out of reach, move it down a little.

## 7. Add coins

A coin doesn't block anything; it only needs to notice when the player touches it. That's an **area**: a node that detects other objects overlapping it.

1. Select `Level`, add an `Area2D`, and rename it `Coin`. Set its position to `400`, `470` (just above the first platform).
2. Under `Coin`, add a `CollisionShape2D`. Set its **shape** to `circle` and **radius** to `12`.
3. Under `Coin`, add a `ColorRect` with size `24`, `24`, **cornerRadius** `12` (that makes it round) and a gold color.
4. Select `Coin`, click **New script** (path `res://scripts/Coin.ts`), and replace the contents with:

```ts
// res://scripts/Coin.ts
import { Area2D, Node2D, signal } from "@loom/runtime";

export class Coin extends Area2D {
  collected = signal();

  override ready() {
    this.addToGroup("coins");
    this.bodyEntered.connect(this.onBodyEntered);
  }

  onBodyEntered = (body: Node2D) => {
    if (!body.isInGroup("player")) return;
    this.collected.emit();
    this.queueFree();
  };
}
```

![The Coin script open in the editor's script tab](../images/tutorial-script.jpg)

Two new ideas here:

- A **signal** is a message a node sends out when something happens, which other code can listen to. `Area2D` has a built-in one, `bodyEntered`, sent whenever a body starts overlapping it. `connect` means "when that happens, call this function". `collected` is a signal of your own, which the coin sends when the player picks it up. Nobody listens to it yet; the level will, in the next step.
- A **group** is a tag you put on nodes. The player tagged itself `player`, so the coin can check `isInGroup("player")` and ignore the floor. Every coin tags itself `coins`, so the level can find all of them.

`queueFree()` removes the coin from the game at the end of the current frame.

Now make more coins: select `Coin` and press Ctrl+D three times. Put the copies at `750`, `380` (above the second platform), `1000`, `570` and `300`, `570` (on the floor). Copies keep the script, so they all behave the same.

Save, play, and collect them. They disappear when you touch them.

## 8. Show the score

Text that stays in the corner of the screen is a **HUD** (heads-up display). It goes under a `CanvasLayer`, a node that draws its children on the screen itself rather than in the game world, so they don't move if a camera follows the player later.

1. Select `Level`, add a `CanvasLayer`, and rename it `Hud`.
2. Under `Hud`, add a `Label` and rename it `Score`. Set its position to `24`, `24` and **fontSize** to `28`.
3. Select `Level`, click **New script** (path `res://scripts/Level.ts`), and replace the contents with:

```ts
// res://scripts/Level.ts
import { Label, Node2D } from "@loom/runtime";
import type { Coin } from "./Coin";

export class Level extends Node2D {
  coinsLeft = 0;

  override ready() {
    const coins = this.getTree().getNodesInGroup<Coin>("coins");
    this.coinsLeft = coins.length;
    for (const coin of coins) coin.collected.connect(this.onCoinCollected);
    this.updateScore();
  }

  onCoinCollected = () => {
    this.coinsLeft--;
    this.updateScore();
  };

  updateScore() {
    this.$<Label>("Hud/Score").text = this.coinsLeft > 0 ? `Coins left: ${this.coinsLeft}` : "You win!";
  }
}
```

Save and play. The counter starts at 4, goes down with each coin, and says "You win!" when the last one is gone.

![Coin Dash running in the editor, with "Coins left: 4" in the corner](../images/tutorial-playing.jpg)

How it works:

- `getTree()` returns the scene tree, which can list every node in a group. The level counts the coins and connects to each coin's `collected` signal.
- `this.$<Label>("Hud/Score")` finds a node by its **path**, the chain of names from this node down: `Hud`, then `Score`. If you mistype it, the error tells you the closest name that does exist.
- `coinsLeft` has no `@prop`, so it's ordinary game state: it starts at 0 every time you play, and it isn't saved in the scene.
- The level's `ready()` can see the coins because Loom calls `ready()` on children before their parent. By the time the level is ready, every coin has already joined the `coins` group.

## 9. Save and share

Press Ctrl+S. Your project folder now has `scenes/Level.scene.json`, three scripts and `loom.project.json`, all plain text you can open in any editor or put in git.

To share the game, click **Export** in the toolbar. Loom writes a small website to `coin-dash/export/web/`. Upload that folder to any static host such as itch.io or GitHub Pages, or run `npx serve` inside it to try it locally. (Browsers won't run it by double-clicking `index.html`.)

## What you built

You used every core idea in Loom:

- **Nodes** in a **scene tree**, saved as a **scene** file.
- **Props** set in the Inspector, and declared in code with `@prop`.
- **Physics bodies** (static and character) that need a **collision shape**, and an **area** that detects overlaps.
- **Scripts** with `ready()` and `physicsProcess()`.
- **Signals** to react to events, **groups** to find and tag nodes, and a **CanvasLayer** for the HUD.

## Where to go next

- Ask an AI agent to extend it. Open the project in Claude Code with the Loom MCP server ([getting started](../guide/getting-started.md#start-your-own-game)) and try: "Add an enemy that walks back and forth on the floor and sends the player back to the start when touched."
- [Concepts](../guide/concepts.md) explains each idea from this tutorial in more depth.
- [Recipes](../recipes/README.md) are short, working solutions: smoother movement, enemies you can stomp, moving platforms, spawning.
- [How Loom works](../project/how-loom-works.md) explains what's going on behind the editor.

<details>
<summary>The same scene, built by an agent</summary>

An AI agent builds the scene through Loom's MCP tools instead of the editor. These are the calls it would make for this tutorial, after writing the three scripts with `write_script`. Loom's test suite runs them to check that this tutorial keeps working.

```mcp
new_scene {"path": "res://scenes/Level.scene.json", "rootName": "Level"}
attach_script {"path": ".", "script": "res://scripts/Level.ts"}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Floor", "props": {"position": [576, 620]}, "children": [{"type": "CollisionShape2D", "props": {"size": [1152, 40]}}, {"type": "ColorRect", "props": {"size": [1152, 40], "color": "#3a3f4b"}}]}
add_node {"parent": ".", "type": "CharacterBody2D", "name": "Player", "script": "res://scripts/Player.ts", "props": {"position": [150, 560]}, "children": [{"type": "CollisionShape2D", "props": {"size": [28, 44]}}, {"type": "ColorRect", "props": {"size": [28, 44], "color": "#4fc3f7"}}]}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Platform1", "props": {"position": [400, 510]}, "children": [{"type": "CollisionShape2D", "props": {"size": [200, 20]}}, {"type": "ColorRect", "props": {"size": [200, 20], "color": "#3a3f4b"}}]}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Platform2", "props": {"position": [750, 420]}, "children": [{"type": "CollisionShape2D", "props": {"size": [200, 20]}}, {"type": "ColorRect", "props": {"size": [200, 20], "color": "#3a3f4b"}}]}
add_node {"parent": ".", "type": "Area2D", "name": "Coin", "script": "res://scripts/Coin.ts", "props": {"position": [400, 470]}, "children": [{"type": "CollisionShape2D", "props": {"shape": "circle", "radius": 12}}, {"type": "ColorRect", "props": {"size": [24, 24], "cornerRadius": 12, "color": "#ffd54f"}}]}
add_node {"parent": ".", "type": "Area2D", "name": "Coin2", "script": "res://scripts/Coin.ts", "props": {"position": [750, 380]}, "children": [{"type": "CollisionShape2D", "props": {"shape": "circle", "radius": 12}}, {"type": "ColorRect", "props": {"size": [24, 24], "cornerRadius": 12, "color": "#ffd54f"}}]}
add_node {"parent": ".", "type": "Area2D", "name": "Coin3", "script": "res://scripts/Coin.ts", "props": {"position": [1000, 570]}, "children": [{"type": "CollisionShape2D", "props": {"shape": "circle", "radius": 12}}, {"type": "ColorRect", "props": {"size": [24, 24], "cornerRadius": 12, "color": "#ffd54f"}}]}
add_node {"parent": ".", "type": "Area2D", "name": "Coin4", "script": "res://scripts/Coin.ts", "props": {"position": [300, 570]}, "children": [{"type": "CollisionShape2D", "props": {"shape": "circle", "radius": 12}}, {"type": "ColorRect", "props": {"size": [24, 24], "cornerRadius": 12, "color": "#ffd54f"}}]}
add_node {"parent": ".", "type": "CanvasLayer", "name": "Hud", "children": [{"type": "Label", "name": "Score", "props": {"position": [24, 24], "fontSize": 28}}]}
save_scene {}
```

</details>
