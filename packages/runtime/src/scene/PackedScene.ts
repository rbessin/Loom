import { LoomError } from "../core/errors";
import { newId } from "../core/ids";
import type { Node } from "../core/Node";
import { getCurrentTree, walk, type SceneTree } from "../core/SceneTree";
import type { SceneFile } from "./SceneFile";
import { instantiateScene } from "./sceneIO";

/**
 * A scene file that can be turned into nodes at runtime, as many times as needed (Godot's PackedScene).
 * Get one with `load("res://scenes/Bullet.scene.json")`, then call `instantiate()` and add the result
 * to the tree. Spawning bullets, enemies and pickups this way reuses the prefab built in the editor or
 * over MCP instead of rebuilding it in code.
 *
 * ```ts
 * const Bullet = load("res://scenes/Bullet.scene.json");
 * // in a hook:
 * const b = Bullet.instantiate<Area2D>();
 * b.position = this.position.clone();
 * this.getParent()!.addChild(b);
 * ```
 */
export class PackedScene {
  /** @internal The file, when the scene isn't looked up by path (e.g. an unsaved scene being played). */
  private readonly _file: SceneFile | null;

  /** `resPath` is the scene's res:// path. Pass `file` only for a scene that has no file on disk. */
  constructor(
    readonly resPath: string,
    file: SceneFile | null = null,
  ) {
    this._file = file;
  }

  /**
   * Builds a new node tree from the scene. The root is returned outside the tree: add it with
   * `addChild`. Signal connections saved in the scene are connected. Each call gives new nodes
   * with their own ids, so a scene can be instanced any number of times.
   */
  instantiate<T extends Node = Node>(): T {
    return this._build(activeTree("instantiate"), false) as T;
  }

  /**
   * @internal Builds the scene in `tree`. The current scene keeps the ids from the file (they're
   * unique while it's the only copy, and match the edited scene); instances get fresh ids.
   */
  _build(tree: SceneTree, keepIds: boolean): Node {
    const file = this._file ?? tree._loadSceneFile(this.resPath);
    const ctx = tree._sceneContext();
    const { root, warnings } = instantiateScene(file, ctx, this.resPath);
    for (const w of warnings) tree.logger.warn(w, this.resPath);
    if (keepIds) return root;
    // Ids in the file are only unique within one copy of the scene; give this copy its own.
    walk(root, (n) => {
      n.id = newId();
      if (n !== root && !n._instanceOwner) n._instanceOwner = root;
    });
    root._instanceOf = this.resPath;
    return root;
  }

  /** Whether the scene can be found (it exists in the project, or was given as a file). */
  canInstantiate(): boolean {
    if (this._file) return true;
    const tree = getCurrentTree();
    return !!tree && tree._hasSceneFile(this.resPath);
  }

  toString(): string {
    return `PackedScene(${this.resPath})`;
  }
}

function activeTree(what: string): SceneTree {
  const tree = getCurrentTree();
  if (!tree) {
    throw new LoomError(
      `PackedScene.${what}() needs a running game. Call it from a lifecycle hook (ready, process, physicsProcess, input) or a signal handler, not while the script module loads.`,
    );
  }
  return tree;
}

/**
 * Returns a PackedScene for a scene file in the project (Godot's `load`/`preload`). Safe to call at
 * the top of a script module: the file is looked up when you instantiate it. Inside a running game,
 * a path that doesn't exist throws right away with the closest match.
 */
export function load(resPath: string): PackedScene {
  if (typeof resPath !== "string" || !resPath.startsWith("res://")) {
    throw new LoomError(
      `load() expects a res:// path, e.g. load("res://scenes/Enemy.scene.json"), got ${JSON.stringify(resPath)}.`,
    );
  }
  if (!resPath.endsWith(".scene.json")) {
    throw new LoomError(
      `load("${resPath}"): only scene files (.scene.json) can be loaded at runtime. Textures are set as props (e.g. sprite.texture = "res://assets/player.png").`,
    );
  }
  const tree = getCurrentTree();
  if (tree && !tree.editMode) tree._loadSceneFile(resPath); // fail early with a did-you-mean
  return new PackedScene(resPath);
}
