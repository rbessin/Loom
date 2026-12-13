import type { SceneTree } from "../core/SceneTree";

/**
 * Draws a scene tree. Implementations (e.g. @loom/render-pixi) walk the tree each frame and sync
 * their display objects to CanvasItem nodes. The runtime never imports a concrete renderer.
 */
export interface Renderer {
  readonly name: string;
  render(tree: SceneTree): void;
  detach?(tree: SceneTree): void;
  /** PNG of the current frame as base64 (no data: prefix). */
  screenshot?(): Promise<string>;
}

/** Renderer that draws nothing. Used headless (Node, tests, MCP without a browser). */
export class NullRenderer implements Renderer {
  readonly name = "null";
  frames = 0;
  render(): void {
    this.frames++;
  }
}
