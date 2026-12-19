import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { defaultRegistry, didYouMean, LoomError } from "@loom/runtime";
import type { Bridge } from "./bridge";
import { SFX_PRESETS } from "./procedural";
import { SCRIPT_API } from "./script-api.generated";
import { RECIPE_HINTS } from "./recipe-hints.generated";

export const SERVER_INSTRUCTIONS = `Loom is a 2D game engine. Games are trees of nodes (Godot-style) saved as .scene.json files, with behavior in TypeScript scripts.

Workflow: get_status -> new_scene/open_scene -> add_node/set_prop/write_script/attach_script/connect_signal -> save_scene -> play -> send_input/step(frames, watch) -> get_tree(source:"game") / screenshot -> stop -> fix -> repeat.

Key facts:
- Paths: "/Level/Player" (absolute, starts with the scene root's name) or "Player" (relative to the scene root). "." or the root's name ("Level") is the root.
- Y points down, units are pixels, rotation is radians. Gravity defaults to (0, 980).
- Props are a node's saved configuration. JSON values: numbers, strings, booleans, vectors as [x, y], colors as "#rrggbb".
- Physics bodies need CollisionShape2D children (shape "rectangle" | "circle" | "capsule", size/radius/height).
- collisionLayer/collisionMask differ from Godot: two objects collide only if EACH one's layer is in the other's mask. Leave both at 1 unless you need filtering.
- CharacterBody2D: set velocity, call this.moveAndSlide() in physicsProcess; isOnFloor(), getFloorCollider(), getPlatformVelocity(), getRealVelocity(), getSlideCollision(i).
- Bouncy walls: StaticBody2D and RigidBody2D have bounce (0..1, larger of the two wins) and friction (smaller wins).
- Groups tag nodes: pass groups: ["enemies"] to add_node (also on each children entry) or instance_scene. Tools reject arguments they don't take, and the error lists the valid ones.
${RECIPE_HINTS.join("\n")}
- ColorRect draws a solid rectangle (centered by default): use it for art-free prototypes.
- Art: Sprite2D (texture) and AnimatedSprite2D (spriteFrames, animation, autoplay; play("run")). Find free art with search_assets (look at the numbered thumbnails, keep one style), copy it in with import_asset (it packs animation frames into a .frames.json). Turn other sprite sheets into a .frames.json with create_sprite_frames, and look at images and sheets with preview_asset before using them. One frame of a sheet on a Sprite2D: texture "res://x.frames.json#3". Nothing in the library fits? create_pixel_sprite (palette-constrained pixel art), create_image_from_svg (vector shapes) and create_sound (retro sfx presets) make assets.
- Sound: AudioStreamPlayer (stream "res://assets/jump.ogg", play(), volumeDb, loop, finished). Headless runs are silent; step lists "Sounds played:" so you can check a sound fires.
- Without a Camera2D the view's top-left is world (0,0); the display is 1152x648 by default. Later siblings draw on top; set zIndex (higher on top) to put the player above spawned enemies.
- Testing a mechanic at a spot: play, then set_prop with source "game" (e.g. Player globalPosition, or a script field holding an array/object like a deck) instead of editing the scene. delete_file removes probe scripts afterwards. step's watch takes "Path.member" too ("Hud/Score.text", "Main.deck.length", ".score" for the root).
- The human may have the Loom editor open (get_status says so): your edits show up live there, and they can edit too. When they say "this" or "the selected node", get_status shows the editor selection. Their unsaved edits are part of the scene you see.
- The game only advances when you call step (play defaults to manual stepping), so runs are deterministic. Randomness: randf(), randfRange(a, b), randiRange(a, b) (import them) or this.getTree().rng; never Math.random.
- Input actions come from loom.project.json: move_left, move_right, move_up, move_down, jump, ui_accept, ...

Script format (one exported class per file, extending a node type; file scripts/Player.ts -> class Player):
  import { CharacterBody2D, Input, prop, signal } from "@loom/runtime";
  export class Player extends CharacterBody2D {
    @prop speed = 200;                 // saved, editable, per-instance overridable
    @prop({ min: 0 }) jumpVelocity = 450;
    died = signal<[cause: string]>();  // typed signal
    ready() { this.$<Area2D>("Hitbox").bodyEntered.connect(this.onHit); }
    physicsProcess(delta: number) {
      if (!this.isOnFloor()) this.velocity.y += 980 * delta;
      if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
      this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
      this.moveAndSlide();
    }
    onHit = (body: Node2D) => { if (body.isInGroup("enemies")) this.died.emit("enemy"); };
  }
Lifecycle: enterTree (top-down), ready (bottom-up, children first), physicsProcess(delta) at 60 Hz, process(delta) per frame (both parents before children, in tree order), exitTree. queueFree() deletes at end of frame. print(...) writes to get_logs; import it from "@loom/runtime" like every other API. Use list_node_types for every node type's props and signals, and get_script_api for Vector2, Color, SceneTree, Input, tree.rng and the free functions: look a signature up there instead of guessing.`;

/** Rejects arguments a tool doesn't take, instead of silently dropping them (rule 6: say what exists). */
export function checkArgs(tool: string, shape: z.ZodRawShape, args: Record<string, unknown>): void {
  const known = Object.keys(shape);
  const unknown = Object.keys(args).filter((k) => !known.includes(k));
  if (!unknown.length) return;
  const k = unknown[0]!;
  const valid = known.length ? `${tool} takes: ${known.join(", ")}.` : `${tool} takes no arguments.`;
  throw new LoomError(`${tool} has no argument "${k}".${didYouMean(k, known)} ${valid}`);
}

type Handler = (args: Record<string, unknown>) => Promise<string | { text: string; image?: string }>;

const pathArg = z.string().describe('Node path: "/Level/Player", "Player" (relative to the scene root) or "."');
const sourceArg = z.enum(["scene", "game"]).optional().describe('"scene" (default): the edited scene. "game": live state of the running game.');

export function createMcpServer(bridge: Bridge): McpServer {
  const server = new McpServer({ name: "loom", version: "0.1.0" }, { instructions: SERVER_INSTRUCTIONS });

  const tool = (name: string, description: string, shape: z.ZodRawShape, handler: Handler, readOnly = false) => {
    server.registerTool(
      name,
      // passthrough keeps keys the schema doesn't know, so they can be rejected with a useful message below.
      { description, inputSchema: z.object(shape).passthrough(), annotations: { readOnlyHint: readOnly } },
      async (args: Record<string, unknown>) => {
        try {
          checkArgs(name, shape, args);
          const r = await handler(args);
          const res = typeof r === "string" ? { text: r } : r;
          const notices = bridge.takeNotices();
          if (notices.length) res.text = `${notices.map((n) => `Note: ${n}`).join("\n")}\n\n${res.text}`;
          const content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] = [{ type: "text", text: res.text }];
          if (res.image) content.push({ type: "image", data: res.image, mimeType: "image/png" });
          return { content };
        } catch (e) {
          const notices = bridge.takeNotices().map((n) => `Note: ${n}\n\n`).join("");
          return { content: [{ type: "text" as const, text: notices + (e as Error).message }], isError: true };
        }
      },
    );
  };
  const call = async (method: string, params: Record<string, unknown>, mutates = false) => (await bridge.call(method, params, mutates)).text;
  const strip = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));

  // ---------------------------------------------------------------- inspect
  tool("get_status", "Project folder, editor URL, the editor's selection, open scene, whether the game is running, loaded scripts and script errors. Call this first.", {}, () => bridge.status(), true);
  tool(
    "get_tree",
    "Compact text tree of the scene: one line per node with type, script, non-default props and groups, then signal connections. Use source \"game\" while playing to see live positions and floor/wall state.",
    { path: pathArg.optional(), depth: z.number().int().min(0).optional(), source: sourceArg },
    (a) => call("get_tree", strip(a)),
    true,
  );
  tool("get_node", "Everything about one node as JSON: all props (with defaults), signals and their connections, groups, children, global position. With source \"game\", adds live state (isOnFloor, velocities).", { path: pathArg, source: sourceArg }, (a) => call("get_node", strip(a)), true);
  tool(
    "list_node_types",
    "Without arguments: every node type with a one-line description. With type: that type's props (type, default, limits), signals and methods. Also works for script classes.",
    { type: z.string().optional().describe('e.g. "CharacterBody2D", or a script class name') },
    async (a) => {
      const text = await call("list_node_types", strip(a));
      const api = typeof a.type === "string" ? bridge.describeApi(a.type) : "";
      return api ? `${text}\n${api}` : text;
    },
    true,
  );
  tool(
    "get_script_api",
    `The script API beyond node types: ${Object.keys(SCRIPT_API).filter((n) => n !== "globals").join(", ")}, and the free functions ("globals": print, randf, clamp, ...). SceneTree is getTree(), RandomNumberGenerator is tree.rng. Without name: the list. With name: every constructor, method and property with its signature. Node types are in list_node_types.`,
    { name: z.string().optional().describe('e.g. "Color", "SceneTree", "Input", "globals"') },
    async (a) => scriptApi(a.name as string | undefined),
    true,
  );
  tool("list_files", "Lists project files (res:// paths).", { dir: z.string().optional().describe('Folder, default "res://"') }, async (a) => {
    const files = bridge.project.list((a.dir as string | undefined) ?? "res://");
    return files.length ? files.map((f) => `${f.path}${f.size ? `  (${f.size} B)` : ""}`).join("\n") : "(empty)";
  }, true);
  tool("read_file", "Reads a project text file (script, scene JSON, loom.project.json).", { path: z.string().describe('e.g. "res://scripts/Player.ts"') }, async (a) => bridge.project.read(a.path as string), true);

  // ---------------------------------------------------------------- files & scenes
  tool(
    "write_script",
    "Creates or replaces a TypeScript script, compiles it and loads it (nodes using it hot-reload, keeping their saved props). Compile and type errors come back with line:column. The type check is strict TypeScript (null checks; an array index may be undefined) but lifecycle methods need no `override`. The file must export one class extending a node type; name the class after the file.",
    { path: z.string().describe('e.g. "res://scripts/Player.ts"'), source: z.string().describe("Full file contents") },
    (a) => bridge.writeScript(a.path as string, a.source as string),
  );
  tool(
    "edit_file",
    "Changes part of a project file with exact find/replace edits (each find must match exactly once), then saves it like write_file: scripts recompile, type-check and hot-reload. Cheaper and safer than rewriting a whole script for a small fix.",
    {
      path: z.string().describe('e.g. "res://scripts/Player.ts"'),
      edits: z.array(z.object({ find: z.string(), replace: z.string() })).min(1),
    },
    (a) => bridge.editFile(a.path as string, a.edits as { find: string; replace: string }[]),
  );
  tool(
    "write_file",
    "Writes any project file. .ts files are compiled and loaded like write_script; .scene.json files are validated; loom.project.json is applied (e.g. to add input actions).",
    { path: z.string(), content: z.string() },
    (a) => bridge.writeFile(a.path as string, a.content as string),
  );
  tool(
    "delete_file",
    "Deletes a project file (a probe script, an unused scene or asset). Scripts are unloaded; nodes still using one are listed. Can't delete loom.project.json or the main scene.",
    { path: z.string().describe('e.g. "res://scripts/Probe.ts"') },
    (a) => bridge.deleteFile(a.path as string),
  );
  tool(
    "search_assets",
    "Finds free (CC0) game art in the built-in Kenney library: platformer, top-down, space, puzzle, characters, effects, UI and icons, in pixel or vector style. No arguments: the packs. With query and/or pack: matching files, best first, plus an image with numbered thumbnails so you can pick by look. Animation sequences (walk_a, walk_b) come back as one result with all frames. Grid-tile packs (tile_0042) have no meaningful names: search by pack and look at the image.",
    {
      query: z.string().optional().describe('Words, e.g. "player walk", "coin", "grass platform", "spaceship", "explosion", "button"'),
      pack: z.string().optional().describe('Limit to one pack, e.g. "pixel-platformer"'),
      style: z.enum(["pixel", "vector", "sketch"]).optional().describe("Keep a game's art consistent: pick one style"),
      limit: z.number().int().min(1).max(200).optional().describe("Default 24 (the image shows them all)"),
      preview: z.boolean().optional().describe("Image of the results (default true)"),
    },
    (a) => bridge.searchAssets(strip(a) as Parameters<Bridge["searchAssets"]>[0]),
    true,
  );
  tool(
    "import_asset",
    "Copies library assets (ids from search_assets) into the project under res://assets/<pack>/ and credits the pack in CREDITS.md. Give name + animations to pack animation frames into one sheet with a SpriteFrames file, ready for AnimatedSprite2D.",
    {
      ids: z.array(z.string()).optional().describe('Files to copy, e.g. ["new-platformer-pack:Sprites/Tiles/terrain_grass_block.png"]'),
      name: z.string().optional().describe('Sheet name for animations, e.g. "player" -> res://assets/<pack>/player.png + player.frames.json'),
      animations: z
        .record(z.union([z.array(z.string()), z.object({ frames: z.array(z.string()), fps: z.number().positive().optional(), loop: z.boolean().optional() })]))
        .optional()
        .describe('e.g. {"walk": {"frames": ["pack:a_walk_a.png", "pack:a_walk_b.png"], "fps": 8}, "idle": ["pack:a_idle.png"]}'),
      dir: z.string().optional().describe("Destination folder (default res://assets/<pack>)"),
    },
    (a) => bridge.importAsset(strip(a) as Parameters<Bridge["importAsset"]>[0]),
  );
  tool(
    "create_image_from_svg",
    "Draws an image from SVG markup and saves it as a PNG (returned as an image so you can check it). Good for clean vector shapes: UI, icons, simple characters, backgrounds, gradients. Give the <svg> a width and height (or a viewBox plus width).",
    {
      path: z.string().describe('PNG to write, e.g. "res://assets/ship.png"'),
      svg: z.string().describe('Full SVG, e.g. <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="28" fill="#ffcd75"/></svg>'),
      width: z.number().int().min(1).max(4096).optional().describe("Render width in px (height follows the aspect ratio)"),
    },
    (a) => bridge.createImageFromSvg(strip(a) as Parameters<Bridge["createImageFromSvg"]>[0]),
  );
  tool(
    "create_pixel_sprite",
    "Makes pixel art from text grids: each row is a string, each character one pixel, \".\" transparent. Colors come only from the palette: a built-in one (pico8, sweetie16, endesga32, gameboy; characters 0-9 then a-v pick colors by index) or your own map {\"k\": \"#1a1c2c\", ...}. Several frames make a strip plus a .frames.json (with animations if given) for AnimatedSprite2D. Returns the image.",
    {
      path: z.string().describe('PNG to write, e.g. "res://assets/slime.png"'),
      frames: z.array(z.array(z.string())).min(1).describe('Frames, each a list of equal-length rows, e.g. [["..00..", ".0220.", "022220", ".0000."]]'),
      palette: z.union([z.string(), z.record(z.string())]).describe('"pico8" | "sweetie16" | "endesga32" | "gameboy", or {"char": "#rrggbb"}'),
      scale: z.number().int().min(1).max(16).optional().describe("Upscale factor (default 1; prefer display.pixelArt and node scale)"),
      animations: z
        .record(z.object({ frames: z.array(z.union([z.string(), z.number()])).optional(), fps: z.number().positive().optional(), loop: z.boolean().optional() }))
        .optional()
        .describe('By frame index, e.g. {"walk": {"frames": [0, 1], "fps": 6}}'),
    },
    (a) => bridge.createPixelSprite(strip(a) as Parameters<Bridge["createPixelSprite"]>[0]),
  );
  tool(
    "create_sound",
    "Makes a retro sound effect (sfxr-style synth) and saves it as a WAV: preset pickup, laser, explosion, powerup, hit, jump, blip or click; seed picks a variation (same seed, same sound); params tweak it (frequency, slide, attack, sustain, decay, punch, waveType, volume, ...). Play it with an AudioStreamPlayer.",
    {
      path: z.string().describe('WAV to write, e.g. "res://assets/sfx/coin.wav"'),
      preset: z.enum(SFX_PRESETS).optional(),
      seed: z.number().int().optional().describe("Variation (default 1)"),
      params: z.record(z.union([z.number(), z.string()])).optional().describe('sfxr params to override, e.g. {"frequency": 0.5, "sustain": 0.1, "volume": 0.4}. Ranges 0..1 (slides -1..1); waveType "square" | "sawtooth" | "sine" | "noise".'),
    },
    (a) => bridge.createSound(strip(a) as Parameters<Bridge["createSound"]>[0]),
  );
  tool(
    "create_sprite_frames",
    "Makes a SpriteFrames file (.frames.json) from a PNG: cut it into frames with grid (uniform cells), atlas (a Starling/Kenney XML or TexturePacker JSON file next to the sheet) or frames (named [x, y, w, h]), and define animations. AnimatedSprite2D plays it (spriteFrames prop); Sprite2D can show one frame (texture \"res://x.frames.json#name\"). Check the result with preview_asset.",
    {
      path: z.string().describe('File to write, e.g. "res://assets/hero.frames.json"'),
      image: z.string().describe('The PNG, e.g. "res://assets/hero.png"'),
      grid: z
        .object({ frameSize: z.tuple([z.number().int().min(1), z.number().int().min(1)]), margin: z.tuple([z.number(), z.number()]).optional(), spacing: z.tuple([z.number(), z.number()]).optional() })
        .optional()
        .describe('Uniform cells, e.g. {"frameSize": [16, 16]} (Kenney "packed" sheets) or {"frameSize": [16, 16], "spacing": [1, 1]}. Cells are named "0", "1", ... row by row.'),
      atlas: z.string().optional().describe('Atlas description, e.g. "res://assets/sheet.xml". Frame names come from it, without ".png".'),
      frames: z.record(z.tuple([z.number(), z.number(), z.number(), z.number()])).optional().describe('Named rectangles, e.g. {"idle": [0, 0, 32, 32]}'),
      animations: z
        .record(z.object({ frames: z.array(z.union([z.string(), z.number()])).optional(), prefix: z.string().optional(), fps: z.number().positive().optional(), loop: z.boolean().optional() }))
        .optional()
        .describe('e.g. {"run": {"frames": [4, 5, 6, 7], "fps": 10}, "walk": {"prefix": "character_walk"}, "die": {"frames": [8, 9], "loop": false}}. fps defaults to 8, loop to true.'),
    },
    (a) => bridge.createSpriteFrames(strip(a) as Parameters<Bridge["createSpriteFrames"]>[0]),
  );
  tool(
    "preview_asset",
    "Shows an image file so you can see what an asset looks like before using it: a PNG (scaled up for pixel art), a SpriteFrames file (the sheet with every frame outlined, plus its frame names and animations), one frame, or one animation as a strip. No browser needed.",
    {
      path: z.string().describe('A .png or .frames.json file, e.g. "res://assets/hero.frames.json"'),
      frame: z.string().optional().describe("SpriteFrames only: one frame by name or grid index"),
      animation: z.string().optional().describe("SpriteFrames only: an animation's frames left to right"),
      maxSize: z.number().int().optional().describe("Target size of the longest side in px (default 256)"),
    },
    async (a) => bridge.previewAsset(strip(a) as Parameters<Bridge["previewAsset"]>[0]),
    true,
  );
  tool(
    "new_scene",
    "Creates a scene file with a single root node and opens it. The project's main scene (what runs first) is set to it if there is none yet, or if main is true.",
    {
      path: z.string().describe('e.g. "res://scenes/Main.scene.json"'),
      rootType: z.string().default("Node2D"),
      rootName: z.string().describe('e.g. "Level"'),
      discardChanges: z.boolean().optional(),
      main: z.boolean().optional().describe("Make this the project's main scene"),
    },
    (a) => bridge.newScene(a.path as string, (a.rootType as string) ?? "Node2D", a.rootName as string, a.discardChanges === true, a.main as boolean | undefined),
  );
  tool(
    "export_web",
    "Exports the game as a static website: the player, saved scenes, precompiled scripts and assets, starting at the main scene. Default folder is export/web in the project. Save the open scene first; unsaved edits aren't exported.",
    { outDir: z.string().optional().describe("Absolute folder to write to (default: export/web in the project). It is replaced.") },
    (a) => bridge.exportWeb(a.outDir as string | undefined),
  );
  tool("open_scene", "Opens a scene file for editing (refuses if the open scene has unsaved changes unless discardChanges is true).", { path: z.string(), discardChanges: z.boolean().optional() }, (a) =>
    bridge.openScene(a.path as string, a.discardChanges === true),
  );
  tool("save_scene", "Saves the open scene (to its own path, or to path to save a copy / first save).", { path: z.string().optional() }, (a) => bridge.saveScene(a.path as string | undefined));

  // ---------------------------------------------------------------- edits
  tool(
    "add_node",
    "Adds a node. props are JSON values validated against the type (see list_node_types). Pass script to create it with a script attached. Pass children to build a whole subtree in one call and one undo step (a wall = body + shape + look).",
    {
      parent: pathArg,
      type: z.string().describe('Built-in type, e.g. "CharacterBody2D"'),
      name: z.string().optional(),
      props: z.record(z.any()).optional().describe('e.g. {"position": [100, 200]}'),
      script: z.string().optional().describe('e.g. "res://scripts/Player.ts" (must extend the same type)'),
      groups: z.array(z.string()).optional().describe('Groups to put it in, e.g. ["enemies"]'),
      index: z.number().int().optional().describe("Position among siblings (default: last)"),
      children: z
        .array(z.any())
        .optional()
        .describe('Nodes to create under it, each {type, name?, props?, script?, groups?, children?}. e.g. [{"type":"CollisionShape2D","props":{"size":[40,400]}},{"type":"ColorRect","props":{"size":[40,400]}}]'),
    },
    (a) => call("add_node", strip(a), true),
  );
  tool(
    "set_prop",
    'Sets one prop (prop + value) or several at once (props). On nodes inside an instance this stores an override. With source "game" it changes the running game instead (no undo, not saved): props, script fields like coins (JSON arrays/objects for array/object fields, e.g. a deck), globalPosition or linearVelocity. Use that to set up test situations (e.g. put the player above an enemy) without editing the scene.',
    { path: pathArg, prop: z.string().optional(), value: z.any().optional(), props: z.record(z.any()).optional(), source: sourceArg },
    (a) => call("set_prop", strip(a), a.source !== "game"),
  );
  tool("delete_node", "Deletes a node and its children (and connections involving them).", { path: pathArg }, (a) => call("delete_node", a, true));
  tool("rename_node", "Renames a node.", { path: pathArg, name: z.string() }, (a) => call("rename_node", a, true));
  tool(
    "reparent_node",
    "Moves a node under a new parent, keeping its on-screen position by default.",
    { path: pathArg, newParent: pathArg, index: z.number().int().optional(), keepGlobalTransform: z.boolean().optional() },
    (a) => call("reparent_node", strip(a), true),
  );
  tool(
    "instance_scene",
    "Adds an instance of another scene file (like a prefab). props override the instance root's props; use set_prop on instance children for further overrides.",
    { parent: pathArg, scene: z.string().describe('e.g. "res://scenes/Enemy.scene.json"'), name: z.string().optional(), props: z.record(z.any()).optional(), groups: z.array(z.string()).optional().describe('Groups for the instance on top of the scene\'s own, e.g. ["coins"]'), index: z.number().int().optional() },
    (a) => call("instance_scene", strip(a), true),
  );
  tool(
    "attach_script",
    "Attaches a loaded script to a node (script's base type must match the node type). Pass script: null to detach.",
    { path: pathArg, script: z.string().nullable() },
    (a) => call("attach_script", a, true),
  );
  tool(
    "connect_signal",
    "Connects a signal to a method on a node (saved with the scene). The target method must exist in the target's script.",
    { from: pathArg, signal: z.string(), to: pathArg, method: z.string(), oneShot: z.boolean().optional(), deferred: z.boolean().optional() },
    (a) => {
      const flags = a.oneShot || a.deferred ? { ...(a.oneShot ? { oneShot: true } : {}), ...(a.deferred ? { deferred: true } : {}) } : undefined;
      return call("connect_signal", { from: a.from, signal: a.signal, to: a.to, method: a.method, ...(flags ? { flags } : {}) }, true);
    },
  );
  tool("disconnect_signal", "Removes a signal connection.", { from: pathArg, signal: z.string(), to: pathArg, method: z.string() }, (a) => call("disconnect_signal", a, true));
  tool("add_to_group", "Adds a node to a group (groups are saved; use them to tag enemies, pickups, ...).", { path: pathArg, group: z.string() }, (a) => call("add_to_group", a, true));
  tool("remove_from_group", "Removes a node from a group.", { path: pathArg, group: z.string() }, (a) => call("remove_from_group", a, true));
  tool("undo", "Undoes the last edit.", {}, () => call("undo", {}, true));
  tool("redo", "Redoes the last undone edit.", {}, () => call("redo", {}, true));

  // ---------------------------------------------------------------- run
  tool(
    "play",
    "Starts the game from the edited scene (or another scene file). By default it's paused until you call step (deterministic). realtime: true runs it live in the browser for a human to play.",
    { scene: z.string().optional(), realtime: z.boolean().optional() },
    (a) => call("play", { ...strip(a), manual: a.realtime !== true }),
  );
  tool("stop", "Stops the game. The edited scene is unchanged by anything that happened in the game.", {}, () => call("stop", {}));
  tool(
    "step",
    "Advances the running game by N physics frames (60 per second). Returns new log lines (prints, errors) and the state of any watched nodes.",
    { frames: z.number().int().min(0).max(36000).default(1), watch: z
        .array(z.string())
        .optional()
        .describe('Reported after stepping. A node path ("Player") gives position, velocity, floor, text...; "Path.member" gives one value ("Hud/Score.text", "Player.coins", "Player.isOnFloor").') },
    (a) => call("step", strip(a)),
  );
  tool(
    "send_input",
    'Input for the running game, applied on the next step. Actions: {"action": "jump"} presses (held until {"action": "jump", "pressed": false}). Pointer (mouse): {"pointer": "click", "at": "Hud/Start"} clicks a node\'s center; "at" can also be [x, y] in world coordinates (or screen pixels with space "screen"). pointer is click (press, release next frame), press, release, move or drag (with "to" and frames). The reply says how many frames to step.',
    {
      action: z.string().optional().describe('e.g. "jump", "move_right"'),
      pressed: z.boolean().optional().describe("For action: true (default) presses, false releases"),
      pointer: z.enum(["click", "press", "release", "move", "drag"]).optional(),
      at: z.union([z.string(), z.tuple([z.number(), z.number()])]).optional().describe('Node path (its center) or [x, y]'),
      to: z.union([z.string(), z.tuple([z.number(), z.number()])]).optional().describe("Where a drag ends"),
      space: z.enum(["world", "screen"]).optional().describe('How to read [x, y]: "world" (default, through the camera) or "screen" (viewport pixels, e.g. for CanvasLayer UI)'),
      button: z.enum(["left", "middle", "right"]).optional().describe('Default "left"'),
      frames: z.number().int().min(1).optional().describe("Frames a drag takes (default 10)"),
    },
    (a) => call("send_input", strip(a)),
  );
  tool(
    "get_logs",
    "Log entries (print output, warnings, script errors with node paths). Each entry has a #number; pass since to get only newer ones.",
    { since: z.number().int().optional(), level: z.enum(["info", "warn", "error"]).optional() },
    (a) => call("get_logs", strip(a)),
    true,
  );
  tool(
    "user_data",
    'The game\'s saved user:// files (what scripts write with saveData). action "list" (default), "read" or "delete" a path, "write" content to a path (stage a save to test loading), or "clear" everything to test a first run. Kept across play/stop; stored in the project\'s .loom/user folder.',
    {
      action: z.enum(["list", "read", "write", "delete", "clear"]).optional(),
      path: z.string().optional().describe('e.g. "user://save.json"'),
      content: z.string().optional().describe("For write: the file's text (JSON for saveData files)"),
    },
    (a) => call("user_data", strip(a)),
    false,
  );
  tool(
    "screenshot",
    "PNG of the running game, or of the edited scene as the game camera sees it. Needs a browser tab (the editor or the player) to be open. collisions: true outlines collision shapes.",
    { collisions: z.boolean().optional() },
    async (a) => {
      if (a.collisions !== undefined) await bridge.call("set_debug", { collisions: a.collisions === true });
      const r = await bridge.call("screenshot", {});
      return { text: r.text, ...(r.image ? { image: r.image } : {}) };
    },
    true,
  );

  return server;
}

/** get_script_api: the index, or one page of the generated script API reference. */
export function scriptApi(name?: string): string {
  const names = Object.keys(SCRIPT_API);
  if (!name) {
    return [
      'Script API (everything is imported from "@loom/runtime"). Call get_script_api with a name for the full page:',
      ...names.map((n) => `- ${n}: ${SCRIPT_API[n]!.summary}`),
      'Node types (Node2D, CharacterBody2D, ...): list_node_types {"type": "..."}.',
    ].join("\n");
  }
  const key = names.find((n) => n.toLowerCase() === name.trim().toLowerCase());
  if (key) return SCRIPT_API[key]!.page;
  if (defaultRegistry.typeNames(true).includes(name)) return `${name} is a node type: use list_node_types {"type": "${name}"} for its props, signals and methods.`;
  throw new Error(`No script API page "${name}".${didYouMean(name, names)} Pages: ${names.join(", ")}. Node types are in list_node_types.`);
}

