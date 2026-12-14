# Glossary

Every Loom term in one place, in plain words. Where Godot uses the same idea, its name is in parentheses.

## Making games

**Action** (input action): a name for one or more keys or buttons, like `jump` for Space, Up and W. Scripts ask about actions (`Input.isActionPressed("jump")`) instead of keys. Defined under `input` in `loom.project.json`.

**Animated sprite** (`AnimatedSprite2D`): a node that plays frame-by-frame animations, like a character walking, from a SpriteFrames file. See [Art and assets](assets.md).

**Area** (`Area2D`): a node that detects other objects overlapping it, without blocking them. Used for coins, hurtboxes and triggers.

**Body**: a node that takes part in physics. A **static body** (`StaticBody2D`) never moves (floors, walls). An **animatable body** (`AnimatableBody2D`) is moved by your code and carries whatever stands on it (moving platforms). A **rigid body** (`RigidBody2D`) is moved by physics (crates, balls). A **character body** (`CharacterBody2D`) is moved by your code with `moveAndSlide()` (players, enemies).

**CanvasLayer**: a node whose children are drawn on the screen itself rather than in the game world, so they stay put when the camera moves. Used for HUDs and menus.

**Collision shape** (`CollisionShape2D`): the invisible outline that physics uses for a body or area: a rectangle, circle or capsule. Without one, a body collides with nothing.

**`delta`**: the time since the last frame or physics step, in seconds. Multiply speeds by it to get distances.

**Export**: turning a project into a website that anyone can play, without Loom installed.

**Frame**: one update of the game. Physics runs 60 frames a second by default.

**Group**: a tag you give nodes (`addToGroup("enemies")`), so code can check for it (`isInGroup`) or find every node with it (`getTree().getNodesInGroup`).

**HUD** (heads-up display): text and icons fixed to the screen, like a score or health bar.

**Instance**: a copy of one scene placed inside another, still linked to its file. Change the coin scene once and every coin instance changes.

**Lifecycle methods**: methods with special names that Loom calls on your script at the right time: `enterTree()`, `ready()`, `physicsProcess(delta)`, `process(delta)`, `exitTree()` (Godot's `_ready()` and so on, in camelCase).

**Main scene**: the scene that runs first when the game starts. Set as `mainScene` in `loom.project.json`.

**Node**: one thing in the game: a sprite, a body, a label, a timer. Each has a type, a name, props, and children.

**Path**: how you point at a node, by the chain of names to it. `/Level/Player/Hitbox` from the top, or `Hitbox` and `../Enemy` from another node. `%Score` finds a node marked `uniqueName` anywhere in its scene.

**Play mode**: running the game. It runs a copy of the scene, so nothing that happens while playing changes the scene you're editing.

**Project**: the folder that holds a game: `loom.project.json`, `scenes/`, `scripts/` and `assets/`.

**Prop** (`@export` in Godot): a node's saved setting, like `position`, `color` or a player's `speed`. Props are saved in the scene file, shown in the Inspector, and can differ per instance. In a script, `@prop` declares one. Loom always calls this a "prop".

**`res://`**: the project folder. `res://scripts/Player.ts` is `scripts/Player.ts` inside your project.

**Scene**: a tree of nodes saved as a `.scene.json` file. A level is a scene; so is a reusable coin or enemy (Godot's `.tscn`).

**Scene tree** (`SceneTree`): all the nodes of the running game, arranged parent and child. Also the object that runs the game loop, returned by `getTree()`.

**Script**: a TypeScript file that gives one node its behavior. It exports one class, named like the file, that extends the node's type.

**Signal**: a message a node sends when something happens (`bodyEntered`, `timeout`, or your own like `died`). Other code connects a function to it, which then runs each time the signal is sent.

**Sound player** (`AudioStreamPlayer`): a node that plays a WAV, OGG or MP3 file when its script calls `play()`.

**SpriteFrames file** (`*.frames.json`, `SpriteFrames` in Godot): a small file that says where each frame sits in a sprite sheet image and groups frames into named animations.

**Velocity**: speed and direction, in pixels per second, as an x and a y. Positive y is down.

## Inside Loom

**Bridge**: the Node.js program (`packages/mcp`) that owns the project folder, serves the editor, compiles scripts and talks to AI agents over MCP. Started by Claude Code, by `pnpm mcp`, or by the desktop app.

**Command**: one undoable edit, like adding a node or setting a prop. Every edit, from a person or an agent, is a command on the shared **command stack**, which is what undo and redo walk through.

**Determinism**: the same starting state and inputs always give the same result. Loom uses a seeded random generator and fixed physics steps so an agent's tests are repeatable.

**`EditorSession`**: the object that every edit goes through. It finds nodes by path, checks the request, creates commands, and runs play, stop and step.

**Folder mode**: the editor working on a folder on your computer by itself, with no bridge. Chrome and Edge only.

**Headless**: running without a screen. When no editor tab is open, the bridge runs the engine headless so an agent can still build and test.

**Hot reload**: when you save a script, nodes using it switch to the new code right away and keep their props.

**MCP** (Model Context Protocol): the standard way AI agents call tools in other programs. Loom's bridge is an MCP server with tools like `add_node`, `write_script`, `play` and `step`.

**Node registry** (`NodeRegistry`): the list of every node type and its props. The Inspector, scene loading and the agent's `list_node_types` tool all read it.

**Renderer**: the part that draws the game. The browser uses PixiJS (`packages/render-pixi`); tests and the headless bridge use a **null renderer** that draws nothing.

**Runtime**: the engine itself (`packages/runtime`): nodes, the scene tree, the game loop, physics, input and scene files. It runs in the browser and in Node.js.

**`step`**: advancing the game by an exact number of physics frames. Agents use it instead of real time to test the game deterministically.
