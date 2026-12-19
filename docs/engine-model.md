# Loom engine model

Status: M1 implemented (runtime, headless + browser hosts, MCP bridge). This document is the source of truth for Loom's architecture. When code and this document disagree, one of them is a bug; fix the code or update this document deliberately, never silently.

Loom is a browser-based 2D game engine designed to be driven by AI agents as well as humans. Agents build and test games through an MCP server; humans use a web editor; both go through the same command layer and see the same state.

## 1. Guiding principles

1. **Familiar by default, designed on purpose.** Godot 4 is the reference, not the template. Where its semantics and names are good (node tree, lifecycle order, signals, groups, `moveAndSlide`), keep them: agents have seen a lot of Godot code and will write correct Loom code with little prompting. Where a different design is clearer for agents and humans, choose it deliberately and list it in §13. One name per concept everywhere (API, scene files, MCP tools, docs).
2. **The structure you see is the structure that runs.** A scene is a tree of nodes addressed by path. Behavior lives in the script attached to a node. No hidden systems act on nodes by query.
3. **One door for mutations.** Every change to an open scene, from the editor UI, an MCP tool or a test, is a `Command` executed through the `CommandStack`. Nothing mutates the edited tree through a side door.
4. **Files are the truth.** A project is a real folder of plain text files (scenes, scripts) plus assets. The editor is one view of that folder; Claude Code editing files on disk is another.
5. **Errors are agent UX.** Every error names what was wrong, what exists instead and what to do next.
6. **MVP deferrals are not constraints.** The MVP is 2D and small. The architecture must not assume it stays that way (§12).

## 2. Packages and boundaries

```
packages/
  runtime/   @loom/runtime   Pure TS. Node tree, loop, signals, physics, scene I/O. No React, no DOM except via the renderer/input adapters.
  render-pixi/ @loom/render-pixi  PixiJS v8 implementation of the Renderer interface.
  commands/  @loom/commands  Command pattern, CommandStack, the edit API used by editor and MCP.
  mcp/       @loom/mcp       Node process: MCP server (stdio/HTTP) <-> WebSocket <-> host (player or editor).
  player/    @loom/player    Minimal browser page that hosts a runtime + WebSocket client. Also the export template.
  editor/    @loom/editor    React editor. Hosts runtime + commands like the player does. Never owns engine state.
```

Rules:

- `runtime` must run in Node with the null renderer and no DOM. Tests and headless MCP sessions depend on this.
- Platform capabilities are adapter interfaces the hosts fill in: `Renderer` (Pixi in browsers, null headless) and `AudioBackend` (`WebAudioBackend` from `@loom/render-pixi` in browsers, `NullAudioBackend` headless). `@loom/render-pixi` holds the browser implementations of both.
- `runtime` never imports `pixi.js`, React or any editor code. Pixi types never appear in the public node API.
- Engine state never lives in React state. The editor subscribes to `CommandStack` and tree change events and re-renders panels from them; the viewport is drawn by the renderer, not React.

## 3. Object model

A **scene tree** (`SceneTree`) owns a root `Node` and runs the frame loop. Each `Node` has a `name` (unique among siblings), an ordered list of children, an optional script, a set of groups and a process mode.

Built-in node types for the MVP (Godot names):

| Type                                                       | Purpose                                                                                                                                 |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `Node`                                                     | Base. No transform. Dimension-agnostic.                                                                                                 |
| `CanvasItem`                                               | Abstract base for anything drawn in 2D: `visible`, `modulate`, `zIndex`.                                                                |
| `Node2D`                                                   | 2D transform: `position`, `rotation`, `scale`, `skew`, `globalPosition`, `toLocal`, `toGlobal`.                                         |
| `Sprite2D`                                                 | Texture (an image, or one frame of a SpriteFrames file: `res://x.frames.json#name`), `frame`, `hframes`/`vframes`, `flipH`/`flipV`, `offset`, `centered`. |
| `AnimatedSprite2D`                                         | Plays animations from a SpriteFrames file (`spriteFrames`, `animation`, `autoplay`, `speedScale`, `play()`), advanced in process.      |
| `ColorRect`                                                | Solid rectangle (`size`, `color`, `centered`, `cornerRadius` for rounded shapes and circles). A `Node2D` here, for art-free prototypes. |
| `Label`                                                    | Text: `text`, `fontSize`, `color`, `horizontalAlignment`, `font`.                                                                       |
| `Button`                                                   | Clickable rectangle with text (`size`, colors per state, `disabled`). `pressed` on click, `buttonDown`/`buttonUp`, hover signals.       |
| `CanvasLayer`                                              | Draws its descendants in screen space, ignoring the camera (`layer`, `offset`, `visible`). For HUDs and menus.                          |
| `Camera2D`                                                 | `enabled` + `makeCurrent()`, `zoom`, `offset`, limits, position smoothing.                                                              |
| `CollisionShape2D`                                         | Inline shape: rectangle (`size`), circle (`radius`), capsule (`radius`, `height`). Child of a body or area.                             |
| `StaticBody2D`, `RigidBody2D`, `CharacterBody2D`, `Area2D` | Physics, backed by Rapier (§8).                                                                                                         |
| `AnimatableBody2D`                                         | Static body moved from code (moving platforms, doors). Characters standing on it ride along.                                            |
| `AudioStreamPlayer`                                        | Plays a sound (`stream`, `volumeDb`, `pitchScale`, `autoplay`, `loop`, `finished`) through the tree's `AudioBackend`.                     |
| `Timer`                                                    | `waitTime`, `oneShot`, `autostart`, `timeout` signal.                                                                                   |

Planned: positional audio (`AudioStreamPlayer2D`).

**Tweens** (`node.createTween()`, Godot's `Tween`) are not nodes. The tree keeps a list and advances each one after `process` (or after `physicsProcess` with `setProcessMode("physics")`) by the same fixed delta, so stepping stays deterministic. A tween bound to a node pauses when the node can't process and dies with it. Tweeners interpolate numbers, `Vector2` and `Color` (plain fields in place, without allocating per frame), and transitions and eases are string names (`"sine"`, `"inOut"`).

Each node has **at most one script**. A script is a TypeScript class that extends the node's type (§6). Composition means children, not multiple components.

Node types are registered in a `NodeRegistry` with a prop schema (name, type, default, hints). The inspector, the MCP `list_node_types` tool, scene serialization and validation all read the registry. Built-in and user/plugin types register the same way.

### Identity and addressing

- Every node has a stable short random `id` (8 chars, base62), assigned at creation and preserved through save/load and rename.
- Public and agent-facing APIs address nodes by **path**: absolute `/Level/Player/Hitbox` from the scene root, or relative `Hitbox`, `../Enemy`, `%UniqueName` from a node.
- Files store references by `id`. Everything a human or agent reads (tree dumps, errors, inspector) shows paths.

## 4. Lifecycle

Mirrors Godot exactly.

| Hook                                     | When                                                  | Order                                                                     |
| ---------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------- |
| `enterTree()`                            | Node added to an active tree                          | Top-down (parent before children)                                         |
| `ready()`                                | First time the node and all its children have entered | Bottom-up (children before parent). Once per node unless `requestReady()` |
| `process(delta)`                         | Every rendered frame                                  | Tree order (pre-order), then by `processPriority`                         |
| `physicsProcess(delta)`                  | Every fixed physics step                              | Tree order, then by `processPhysicsPriority`                              |
| `input(event)` / `unhandledInput(event)` | Input events                                          | Reverse tree order; `setInputAsHandled()` stops propagation               |
| `exitTree()`                             | Node removed from tree                                | Bottom-up                                                                 |

`queueFree()` defers removal to the end of the frame. `free()` is immediate but disallowed while the tree is iterating. A freed node's signal connections are disconnected automatically, in both directions.

**Process mode** per node: `inherit` (default), `pausable`, `whenPaused`, `always`, `disabled`. `tree.paused = true` stops `pausable` nodes.

## 5. Frame loop and time

- Fixed physics rate: 60 Hz by default (`physicsTicksPerSecond`).
- Accumulator capped at 8 steps per frame to avoid a spiral of death.
- Per frame, in order:
  1. Gather the input queued for this frame (hosts and `send_input` can queue events for later frames, e.g. a click's release), dispatch `input`, then `Button` pointer handling, then `unhandledInput`.
  2. For each physics step: `physicsProcess` on all nodes → Rapier world step → body/area signals emitted.
  3. `process(delta)` on all nodes.
  4. Flush deferred calls (`callDeferred`), then `queueFree` deletions.
  5. Propagate global transforms (dirty-flagged).
  6. Render.
- No render interpolation in the MVP.
- `SceneTree.step(n)` advances exactly `n` physics steps and the frames they belong to, with a fixed delta, independent of wall clock. Used by headless runs, tests and the MCP `step` tool.
- Randomness: `tree.rng` is a seeded PRNG (and `randf()`, `randi()`, `randfRange()` helpers use it). Same seed + same inputs + same `step(n)` gives identical results. `Math.random` in user code is allowed but documented as non-deterministic.

## 6. Scripting contract

A script is a `.ts` file in the project exporting one class that extends a node type. Its file name and class name match. This is the canonical example and the acceptance test for the architecture:

```ts
import { CharacterBody2D, Area2D, Node2D, Vector2, Input, prop, signal } from "@loom/runtime";

export class Player extends CharacterBody2D {
  @prop speed = 200;
  @prop({ min: 0, max: 2000 }) jumpVelocity = 400;
  @prop gravity = 980;

  died = signal<[cause: string]>();

  ready() {
    this.$<Area2D>("Hitbox").bodyEntered.connect(this.onHit);
    this.addToGroup("player");
  }

  physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }

  onHit = (body: Node2D) => {
    if (body.isInGroup("enemies")) this.died.emit("enemy");
  };
}
```

`@prop` marks a field as a **prop**: part of the node's configuration rather than its runtime state. Props are saved in scene files, can be overridden per instance, appear in the node type's schema (so the editor shows them and agents can discover and set them), are type-checked against their hints, and survive hot reload. Plain fields are runtime state: not saved, not settable from outside. Built-in values such as `position` and `texture` are props too; "prop" is the one name for this concept in code, scene files (`"props"`), MCP (`set_prop`), the editor and docs.

Rules:

- Props are declared with the TC39 standard decorator `@prop`. Type is inferred from the initializer; hints are optional (`min`, `max`, `step`, `enum`, `resource: "Texture"`, `multiline`). Prop values are serialized in the scene.
- Signals are fields created with `signal<[...args]>()`. Their names are discovered at registration for the editor and MCP.
- Lifecycle hooks are plain methods; there's no need to call `super` for them.
- Methods used as signal targets from the editor are arrow-function fields or regular methods; the editor/MCP connection stores the method name.
- `this.$<T>(path)` returns the node at a relative path or throws an error naming the path and the closest match. `this.getNodeOrNull<T>(path)` returns `null` instead.
- Scripts compile to CommonJS with esbuild using one set of options (`scriptTransformOptions` in `@loom/commands`): native esbuild in the bridge, esbuild-wasm in the editor's folder mode (loaded only there). Exports ship precompiled scripts, so a game never compiles at runtime.
- Hot reload on script save keeps current prop values. Scripts that import the saved one (directly or through other scripts) reload with it, so none keeps a stale copy of its class; an importer that no longer loads is reported.

## 7. Signals and groups

- `signal<Args>()` creates a typed signal. `connect(fn, flags?)`, `disconnect(fn)`, `isConnected(fn)`, `emit(...args)`.
- Emission is synchronous. The listener list is snapshotted before calling, so connecting or disconnecting during emit is safe.
- Flags: `oneShot`, `deferred` (call at end of frame).
- Connections made in the editor or via MCP are serialized as `{ from, signal, to, method }` with node ids. Code connections are not serialized.
- When either end is freed, its connections are removed.
- Groups are the broadcast mechanism. `addToGroup`, `removeFromGroup`, `isInGroup`, `tree.getNodesInGroup(name)`, `tree.callGroup(name, method, ...args)`. Groups set in the editor are serialized. There is no global event bus.

## 8. Physics

- Rapier 2D (wasm, `@dimforge/rapier2d-compat`) behind a `PhysicsServer2D` interface, so the backend can be replaced.
- `StaticBody2D`, `RigidBody2D`, `CharacterBody2D` and `Area2D` own Rapier bodies/colliders; `CollisionShape2D` children define their colliders.
- `CharacterBody2D.moveAndSlide()` uses Rapier's kinematic character controller and exposes `velocity`, `isOnFloor()`, `isOnWall()`, `isOnCeiling()`, `getSlideCollision(i)`, `getFloorCollider()`, `getPlatformVelocity()`, `getRealVelocity()`, `floorMaxAngle`, `upDirection`.
- `CharacterBody2D.moveAndCollide(motion, testOnly?, safeMargin?)` sweeps its first shape along `motion` (pixels) with a Rapier shape cast, stops at the first solid obstacle and returns a `KinematicCollision2D` (`getNormal`, `getPosition`, `getCollider`, `getTravel`, `getRemainder`, `getAngle`, `getColliderVelocity`) or `null`. It doesn't touch `velocity` or the floor state; bounce with `velocity.bounce(normal)`.
- Moving platforms: after each physics step, a character on the floor moves by its floor body's motion (`AnimatableBody2D` displacement, `StaticBody2D.constantLinearVelocity`, a rigid body's velocity, another character's motion). Leaving the floor adds the platform velocity, as in Godot.
- Surfaces: `StaticBody2D` and `RigidBody2D` have `friction` and `bounce`. Contacts use the larger bounce and the smaller friction.
- `Area2D` emits `bodyEntered`, `bodyExited`, `areaEntered`, `areaExited`.
- `RigidBody2D` with `contactMonitor` on emits `bodyEntered` / `bodyExited` (once per touching solid body, from Rapier collision events after the step) and fills `getCollidingBodies()`.
- `collisionLayer` and `collisionMask` are 16-bit masks (Rapier's interaction groups). Two objects interact only if each one's layer is in the other's mask (Rapier's symmetric rule; Godot checks one direction).
- Units are pixels. Rapier gets a fixed internal scale (e.g. 1 m = 100 px) hidden inside the server.

## 9. Coordinates and math

- Y-down, pixels, radians in code, degrees in the inspector.
- `Vector2`, `Rect2`, `Transform2D`, `Color` value types with Godot method names (`length`, `normalized`, `lerp`, `angleTo`, `rotated`, ...).
- Hot paths avoid allocation: internal code uses in-place variants (`addInPlace`, `copyFrom`) and pooled temporaries. User-facing methods may allocate.

## 10. Scenes and resources

### Scene file (`.scene.json`)

```json
{
  "format": "loom.scene",
  "version": 1,
  "nodes": [
    { "id": "a1B2c3D4", "name": "Level", "type": "Node2D" },
    {
      "id": "e5F6g7H8",
      "name": "Player",
      "type": "CharacterBody2D",
      "parent": "a1B2c3D4",
      "script": "res://scripts/Player.ts",
      "groups": ["player"],
      "props": { "position": [64, 320], "speed": 240 }
    },
    {
      "id": "k9L0m1N2",
      "name": "Goblin",
      "parent": "a1B2c3D4",
      "instance": "res://scenes/Enemy.scene.json",
      "overrides": { ".": { "position": [512, 320] }, "Sprite": { "flipH": true } }
    }
  ],
  "connections": [{ "from": "e5F6g7H8", "signal": "died", "to": "a1B2c3D4", "method": "onPlayerDied" }]
}
```

- Nodes are listed flat, in tree pre-order. Keys are sorted. Only non-default props are stored. Two-space indentation and a trailing newline give stable, readable git diffs.
- Values: numbers, strings, booleans, `[x, y]` for vectors, `"#rrggbbaa"` for colors, `"res://..."` for resources.
- `version` is the format version. Loading an older version runs migrations in order; saving always writes the current version.
- Instancing: a node with `instance` loads that scene as its subtree. `overrides` is a diff keyed by path relative to the instance root. Instances do not expose editable children in the MVP, and there is no scene inheritance yet.

### Runtime loading

A running `SceneTree` gets a `SceneSource` (the session's known scene files and the registry). Scripts use it through:

- `load(resPath)` returns a `PackedScene`. It is lazy, so it works at module top level (where Godot would use `preload`); inside a running game it checks the path right away and throws with the closest match. Only `.scene.json` files load this way.
- `PackedScene.instantiate<T>()` builds a new subtree with live signal connections, fresh node ids and the root marked as an instance of the file (`get_tree` shows it as one). The caller adds it with `addChild`.
- `tree.changeSceneToFile(path)`, `changeSceneToPacked(packed)` and `reloadCurrentScene()` run at the end of the frame (deferred calls): the old scene is freed, the new one is built and added, and the log records the change. The current scene keeps the ids from its file. Play starts the game through the same path, with the played snapshot as the PackedScene, so reloading an unsaved scene restarts what was played.

Runtime loading reads the saved files the host knows (`EditorSession.scenes`, the export manifest), not unsaved edits of other scenes.

### Asset library

`packages/mcp/library/kenney.json` is a curated index of Kenney's CC0 packs (pack id, style, tags, description, and each file's path and size; duplicate resolutions left out), generated by `tools/build-asset-index.mts` from a mirror on GitHub (`shorepine/kenney`) pinned to a commit. Only the index is in the repo (~350 KB). The bridge downloads files on first use from `raw.githubusercontent.com` into `~/.cache/loom/assets` (`LOOM_ASSET_BASE_URL` / `LOOM_ASSET_CACHE` override), so the repo stays small and imports are reproducible. Tests replace the downloader (`BridgeOptions.assetFetcher`), so CI never needs the network. `import_asset` writes ordinary project files and a `CREDITS.md` line per pack.

### Procedural assets

`packages/mcp/src/procedural.ts` makes assets from text, all deterministic: `create_pixel_sprite` (rows of palette characters; built-in palettes pico8, sweetie16, endesga32, gameboy) writes a PNG strip and, for several frames, a SpriteFrames file; `create_image_from_svg` rasterizes with `@resvg/resvg-js` (a native module, loaded lazily and kept out of the bridge bundle); `create_sound` is a port of sfxr (44.1 kHz mono 16-bit WAV, seeded noise) with named presets. They run in the bridge, not the runtime, and write ordinary project files.

### Resource files

A resource file is a JSON file nodes read at runtime, loaded by every host like scene files: the bridge sends it to the active host (`set_resource_file`), the editor's folder mode reads it, and exports put it in `game.json` (`resources`). `EditorSession.resources` (a `ResourceLibrary`) holds the parsed files and is shared by the edited tree and the game tree (`tree.resources`), so nodes read them synchronously and headless runs match the browser.

Hosts also register every sound file's length (`set_audio_lengths`; `audio` in `game.json`), read from WAV/OGG headers by `audioLength()`. `AudioStreamPlayer` tracks its position from frame deltas and emits `finished` when it passes the length, so timing doesn't depend on the backend and matches headless. MP3 lengths aren't read (no `finished`). Each tree keeps the last 100 sounds started (`soundsPlayed`); `step` reports new ones.

The only resource file kind so far is **SpriteFrames** (`*.frames.json`, format `loom.spriteframes`): one `image`, frames as a `grid` (cells named `"0"`, `"1"`, ... row-major) and/or named `frames` (`[x, y, w, h]`), and `animations` (`{frames, fps, loop}`). `AnimatedSprite2D.spriteFrames` points at the file; any Texture prop accepts `file#frame`. The renderer gets frame rectangles from `tree.resources` and loads only the image. `create_sprite_frames` builds the file from a PNG (reading its size), a grid, a Starling/Kenney XML or TexturePacker JSON atlas, or named rectangles.

### Project layout

```
my-game/
  loom.project.json   name, main scene, input map, physics settings, display size
  scenes/  scripts/  assets/
```

`res://` resolves to the project root. The input map defines named actions (`jump`, `move_left`) bound to keys, mouse buttons or gamepad buttons.

### User data (`user://`)

Games save with `saveData(path, data)` / `loadData(path)` (plus `hasData`, `deleteData`, `listData`) to `user://` files. Data must be plain JSON (numbers, strings, booleans, null, arrays, plain objects); `saveData` rejects anything else and says where. The store is `UserStorage` (`tree.storage`): synchronous and in memory, owned by the `EditorSession` so it survives stop/play, and persisted by the host through `onChange`. The MCP bridge keeps it in the project's `.loom/user/` folder (the headless engine writes directly; browser tabs send `write_user_file` requests; `syncHost` loads it into every host). Folder-mode editors and exported games keep it in localStorage (`attachKeyValue`), under the folder or game name. `user://` files are never exported. The `user_data` MCP tool lists, reads, writes, deletes and clears them.

## 11. Commands, editor and MCP

### Command layer (`@loom/commands`)

- Every edit is a `Command` with `do()`, `undo()`, a label, and optional `merge()` (so dragging a gizmo is one undo step).
- Commands are plain data underneath: `toData()` gives JSON (`CommandData`) and `commandFromData` rebuilds the command. A session reports every change to its undo history as an `EditOp` (`onEditOp`: executed and whether it merged into the previous step, undo, redo, clear), and `applyEditOp` replays one in another session that opened the same scene. That session ends up with the same scene, node ids and undo steps. Opening a scene is not an op; mirrors open the same scene file first. This is the base for keeping several views of one scene in sync.
- Core commands: `AddNode`, `DeleteNode`, `RenameNode`, `ReparentNode`, `SetProp`, `AttachScript`, `DetachScript`, `ConnectSignal`, `DisconnectSignal`, `AddToGroup`, `RemoveFromGroup`, `InstanceScene`, `Batch`.
- `CommandStack` emits change events. The editor UI, the browser player, the headless host and the MCP bridge all go through `EditorSession` (the edit API), which resolves paths, builds commands, validates input against the `NodeRegistry`, and returns agent-quality errors. It is composed of three parts with one job each:
  - `ScriptHost`: what the project has loaded. Settings, the `NodeRegistry` with script classes (and which scripts import which, so importers reload after an edit), scene files for instancing, resource files (SpriteFrames, sound lengths), the game's `user://` saves, script errors and the log.
  - `GameRunner`: one run of the game (Godot's game process). A fresh `SceneTree`, physics world and input built from a scene file, advanced by `step` or `tick`, with live hot-swap of reloaded scripts.
  - `EditorSession` itself: the edited scene document (edit tree, command stack, path-based edit API). Play/stop/step and input delegate to its `runner`; script loading goes through its `host`, then refreshes edited nodes and hot-swaps running ones.

  The exported player uses only a `ScriptHost` and a `GameRunner`, so it ships no editing code paths. `rpc.ts` exposes it as JSON-RPC methods so any host speaks the same protocol. `HOST_METHODS` there lists every method once with its effect (`read`, `setup`, `open`, `edit` or `game`); the handler table is typed against it, and the bridge derives from it how to route each call (to the scene owner, the game, or every engine). An MCP tool that forwards to the engine names a `HostMethod`, so a tool can't call a method that doesn't exist.

### Play mode

Play serializes the edited scene, instantiates a fresh runtime tree from it and runs it. Stop discards the runtime tree. Runtime mutations are never diffed back into the edited scene. For agents, play is manual by default: the game only advances on `step(n)`, so runs are deterministic. `play({ realtime: true })` runs it live in the browser for a human.

### MCP bridge (`@loom/mcp`)

The browser cannot host an MCP server, so `@loom/mcp` is a Node process: MCP over stdio (Claude Code) or Streamable HTTP to the agent, WebSocket to the host page (player or editor). In Electron, the main process hosts the same module. Started in the browser workflow with `npx loom-mcp` (or `pnpm mcp` in the repo).

The bridge owns the edited scene. Its engine runs headless (null renderer) in a worker thread and holds the scene and its undo history for as long as the bridge runs. Every browser tab (editor or player, any number of them) mirrors that scene through `SceneMirror` (`@loom/commands`):

- When a tab connects, it gets `scene_sync`: the file the scene was opened from, every edit op since, and the point where it was last saved. Replaying them gives the tab the same scene, node ids and undo history, so a reload keeps undo.
- Agent edits run on the bridge's engine; the ops they make go to every tab as `scene_ops`.
- UI edits apply in the tab at once (no round trip while dragging) and go to the bridge as `scene_ops`; the bridge applies them and sends them to every tab in the order it applied them, which is also the acknowledgement. If a tab gets someone else's edit while one of its own is still unconfirmed, the two orders can differ, so it asks for a fresh `scene_resync` instead of guessing. An edit that no longer applies (its node was deleted meanwhile) is dropped and that tab is resynced.
- Opening or reloading a scene starts a new `epoch`; ops of an older epoch are ignored.

Calls are routed by their effect (`HOST_METHODS`): scene reads and edits go to the bridge's engine; setup (project settings, scene files, scripts) goes to every engine; game calls, `get_logs`, `screenshot` and reads with `source: "game"` go to the engine that runs the game, which is the newest tab, or the bridge's engine when no tab is open (then `screenshot` returns an error that says a tab is needed). When that engine changes, a running game moves by replaying its calls since `play` (stepping is deterministic; a real-time game restarts, paused for stepping when it moves to the headless engine). If a tab closes mid-call, the call is retried once on the engine that takes over.

User scripts run in the worker: a call that takes longer than 20 s (`engineTimeoutMs`) counts as a hung script, so the worker is terminated, a fresh one is loaded with the project, the scene and its history are replayed, and the agent gets an error that says so.

The bridge also serves the editor at `http://localhost:7357/` (next free port), the bare player at `/play/` and project files at `/res/`, compiles scripts with esbuild, and watches the project folder so edits made on disk (e.g. by Claude Code) reload live.

Tool surface (path-based, small):

| Tool                                                                                        | Purpose                                                                                            |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `get_status`                                                                                | Project, open scene, dirty flag, host (headless or browser), play state                            |
| `get_tree(path?, depth?, source?)`                                                          | Compact indented text tree; `source: "game"` shows the running game                                |
| `get_node(path)`                                                                            | All props, signals, connections, groups                                                            |
| `list_node_types(type?)`                                                                    | All types, or one type's props and signals (script classes too)                                    |
| `list_files`, `read_file`, `write_file`, `write_script(path, source)`                       | Project files. Scripts compile and hot-reload; compile errors give line:column                     |
| `new_scene(path, rootType, rootName, main?)`, `open_scene(path)`, `save_scene(path?)`       |                                                                                                    |
| `add_node(parent, type, name, props?, script?)`                                             |                                                                                                    |
| `set_prop(path, prop, value)` or `set_prop(path, props)`                                    | Overrides when the node is inside an instance; `source: "game"` changes the running game (no undo) |
| `delete_node`, `rename_node`, `reparent_node`                                               |                                                                                                    |
| `instance_scene(parent, scene, name, props?)`                                               |                                                                                                    |
| `attach_script(path, script)`                                                               | Script's base type must match the node type; `null` detaches                                       |
| `connect_signal(from, signal, to, method)`, `disconnect_signal`                             | Saved with the scene                                                                               |
| `add_to_group`, `remove_from_group`                                                         |                                                                                                    |
| `play(scene?, realtime?)`, `stop()`, `step(frames, watch?)`, `send_input(action, pressed?)` | Deterministic when stepped; `watch` takes node paths or `Path.member`                              |
| `send_input(pointer, at, to?, space?, button?, frames?)`                                    | Mouse: click/press/release/move/drag at a node's center or `[x, y]` (world or screen), queued per frame |
| `get_logs(since?)`                                                                          | `print` output and errors with node paths                                                          |
| `screenshot(collisions?)`                                                                   | PNG of the game camera's view, from the editor or player tab                                       |
| `create_sprite_frames(path, image, grid?, atlas?, frames?, animations?)`                    | Writes a SpriteFrames file from a PNG sheet                                                        |
| `search_assets(query?, pack?, style?)`, `import_asset(ids?, name?, animations?)`               | CC0 asset library: ranked search with a numbered contact sheet; copy files or pack animation frames into a SpriteFrames sheet |
| `preview_asset(path, frame?, animation?)`                                                   | Image of a PNG, a SpriteFrames sheet with frames outlined, one frame or an animation strip (headless) |
| `create_pixel_sprite(path, frames, palette, scale?, animations?)`, `create_image_from_svg(path, svg, width?)`, `create_sound(path, preset?, seed?, params?)` | Procedural assets: palette-constrained pixel art (strip + SpriteFrames), SVG rasterized to PNG (resvg), seeded sfxr sound effects as WAV |
| `undo()`, `redo()`                                                                          |                                                                                                    |
| `export_web(outDir?)`                                                                       | Static web export of the saved project (default `<project>/export/web`)                            |

Example tree output:

```
/Level (Node2D)
  Player (CharacterBody2D) script=res://scripts/Player.ts pos=(64,320) groups=[player]
    Sprite (Sprite2D) texture=res://assets/player.png
    Hitbox (Area2D)
      Shape (CollisionShape2D) rect 24x40
  Goblin (instance res://scenes/Enemy.scene.json) pos=(512,320)
connections: Player.died -> Level.onPlayerDied
```

Example error: `No node at "/Level/Plyer". Did you mean "/Level/Player"? Children of /Level: Player, Goblin, Camera.`

### Editor (`@loom/editor`)

The editor is a browser host like the player: it runs its own `EditorSession`, mirrors the bridge's scene (see the bridge above) and answers the same JSON-RPC for game calls, so an agent's edits land in the scene the human is looking at, with one undo history shared by both. React panels re-render from a version number bumped on `CommandStack`, tree and log events (`useSyncExternalStore`); the viewport is the Pixi canvas plus two 2D canvases (grid underneath, selection and gizmos on top).

- Panels: Scene (hierarchy with drag-to-reparent, rename, duplicate, delete, add-node search), FileSystem (from the bridge; drag scenes/images into the scene), Inspector (generated from the prop schema: number scrubbing, vectors, colors, enums, resources, groups, script), Output (the session log), toolbar (save, undo/redo, tools, snap, play/stop).
- Viewport: an editor camera (pan with middle/right drag or Space+drag, wheel zoom, F frames the selection, Home the game) replaces Camera2D while editing. CanvasLayer content is drawn at the game viewport's place in the world, so HUDs are editable in place. Clicks select like grouped objects in drawing apps: the hit's ancestor at the selection's level (top-level nodes first), double-click goes one level deeper, Alt picks the exact node. Gizmo drags run inside a `CommandStack` merge group so a drag is one undo step.
- Files and saving go through the bridge (`{type:"request"}` messages over the same WebSocket: `list_files`, `read_file`, `write_file`, `save_scene`, `open_scene`, `new_scene`); the bridge owns the folder. It pushes `files_changed` when the folder changes.
- UI edits are sent to the bridge as edit ops right after they apply locally, so closing or reloading the tab loses nothing, undo history included.
- `get_status` includes the editor's selection, so an agent can act on "this node".
- While playing, the canvas switches to the game's resolution (letterboxed) and keyboard/mouse go to the game when the viewport has focus.
- Script editor: scripts and text files open as tabs beside the Scene tab (CodeMirror). Saving writes through the project backend, which compiles and hot-reloads; a compile error marks its line.
- Project backends (`ProjectBackend`): `BridgeProject` (the bridge owns the folder) or `FolderProject` (File System Access, Chrome/Edge). In folder mode the editor loads `loom.project.json`, scenes and scripts itself, compiles with esbuild-wasm, serves textures from blob URLs and polls the folder every 1.5 s for outside changes. The last folder is remembered in IndexedDB. Both the bridge's `Project` (Node fs) and `FolderProject` follow one set of rules from `@loom/commands` `project-fs.ts`: which entries are ignored (`isIgnoredEntry`: hidden files except `.gitignore`, `node_modules`, `.git`, `dist`, `.loom`, and the top-level `export/`), what is a script or scene (`isScriptPath`, `isScenePath`), and how scripts that import each other are loaded (`loadScriptsInOrder`). The bridge marks its own pages with `window.__LOOM_BRIDGE__`, which is how the editor picks a backend.

### Export

`export_web` (bridge, CLI, editor button in both modes) writes a static site: the standalone player (`packages/player/game.html`, built to `dist/game/` and renamed `index.html`), `game.json` (`GameManifest`: format `loom.game`, version, project settings, scene files, compiled scripts, SpriteFrames resources, sound lengths) and every other project file under `res/` except scripts, scenes, `.md`, `tsconfig.json` and `package.json` (`isExportedAsset`). The player loads the manifest with `loadGameManifest` into a `ScriptHost` and plays it with a `GameRunner`, playing the main scene in real time, scaled to the window (integer steps for pixel art). Export refuses when a script doesn't compile or there's no main scene. The top-level `export/` folder is excluded from the project (file lists, watching, the editor). The editor build bundles the standalone player as `player-game/` so folder mode can export without the bridge. All three paths run the same pipeline, `exportGame(ProjectFs, ScriptCompiler, PlayerFiles, ExportTarget)`; Node and the browser supply only the I/O (`Project.asProjectFs`, `playerFilesIn`, `folderTarget` in `@loom/mcp`; the folder handle and the bundled player in the editor), so checks, error messages and the summary (`describeExport`) are identical.

### Desktop (`@loom/desktop`)

An Electron main process that embeds the `Bridge` (from `@loom/mcp/dist`, the bundled library) for the opened folder, on ports from 7380, and loads its editor URL. It does not speak MCP itself; when an agent's `loom-mcp` bridge is already running (7357-7376, found via `/__loom`), the window attaches to it instead, so the human and the agent share one session. Menu commands drive the editor through `window.loomEditor` (save, export), and closing asks to save unsaved scene changes when the app owns the bridge.

## 12. Scope

### MVP deferrals (not built yet, and the design must not block them)

3D, tilemap editor, animation timeline, particle editor, shader editor, audio buses, networking/multiplayer, plugin system, collaborative editing, mobile/touch editor, scene inheritance and editable instance children, render interpolation, script sandboxing, single-file HTML export.

### Seams that keep them possible

- `Node` has no transform and no 2D assumptions. `Node2D`/`CanvasItem` hold the 2D parts, so a `Node3D` branch can be added beside them.
- The renderer is an interface (`Renderer`, render-object handles per node). Pixi is one implementation; a 3D renderer (e.g. three.js) would be another.
- Physics is behind `PhysicsServer2D`; a `PhysicsServer3D` can sit next to it.
- `NodeRegistry` accepts registrations from outside `runtime`, which is what a plugin system will use.
- Scene files are versioned with migrations, so the format can grow.
- New node types and script classes reach agents without extra work: `list_node_types`, the inspector and the generated reference all read the registry. A new engine operation is one `HOST_METHODS` entry plus its handler, plus an MCP tool (schema and description) in `packages/mcp/src/tools.ts`.

## 13. Deliberate divergences from Godot

- camelCase instead of snake_case (`physicsProcess`, `moveAndSlide`, `bodyEntered`).
- `this.$<T>("Path")` instead of `$Path`.
- Signals are typed fields (`died = signal<[string]>()`) instead of `signal died(cause)`.
- Scene files are JSON with a flat node list instead of `.tscn`.
- `@prop` instead of `@export`. Names the concept (configuration vs runtime state) and matches `props` in scene files and `set_prop` in MCP.
- A SpriteFrames file (`.frames.json`) is Godot's `SpriteFrames` and `AtlasTexture` in one: named regions of one image plus animations. `Sprite2D.texture` takes `file#frame` instead of an `AtlasTexture` resource. Agents make and inspect one file instead of a resource per frame.
- `CollisionShape2D` holds its shape inline (`shape: "rectangle" | "circle" | "capsule"` plus size/radius/height) instead of a separate `Shape2D` resource. Shape resources can come later with resources in general.
- `ColorRect` and `Button` are `Node2D`s (not `Control`s) and centered by default. A `Button` handles the pointer after `input()` and before `unhandledInput()` (Godot's `_gui_input` slot); the button on the highest `CanvasLayer`, then last in tree order, gets a press first.
- Mouse buttons are numbered 0 = left, 1 = middle, 2 = right (DOM order), not Godot's 1/2/3. There is no `Control`/anchor layout system yet; `CanvasLayer` + positioned nodes cover HUDs.
- Collision layers and masks are 16 bits, and the layer/mask test is symmetric (§8).
- A `CharacterBody2D` uses only its first `CollisionShape2D` for `moveAndSlide` and `moveAndCollide`.
- `RigidBody2D.contactMonitor` alone turns on contact signals; there is no `maxContactsReported` (Godot needs both, and forgetting the second is a common silent bug).
- A script's base class must be exactly the node's type (a `CharacterBody2D` script on a `CharacterBody2D`), so props and methods always exist. Godot allows a less derived base.
- Play is manually stepped by default for agents (§11).
- Saving is `saveData("user://save.json", data)` / `loadData(path)` with plain JSON data, instead of `FileAccess` + `JSON` + `ConfigFile`. It is synchronous like Godot's, but rejects values that wouldn't load back (a `Vector2`, a class instance) instead of storing their string form.
- Tween transitions and eases are string unions (`setTrans("sine").setEase("out")`) instead of `Tween.TRANS_SINE` / `Tween.EASE_OUT` constants. A tweener counts as finished within 1e-9 s of its end, so whole-frame durations end on the expected frame despite float sums.
- One `load()` for scenes, lazy and safe at module top level, instead of `load` + `preload`. It loads only scene files; other resources (textures) are res:// prop values.
