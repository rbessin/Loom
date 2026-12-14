import type { Node } from "@loom/runtime";
import type { Probe } from "../../probe.ts";
import { need } from "../../types.ts";

/** Hard-tier tasks have no reference solution yet; the dry run skips them. */
export async function noReference(): Promise<void> {
  throw new Error("Hard-tier tasks have no reference solution yet.");
}

/** Name of the running scene's root. */
export function rootName(p: Probe): string {
  return p.root.name;
}

/** Steps until the running scene's root has this name (scene changes may be deferred a few frames). */
export function waitForRoot(p: Probe, name: string, frames = 30): void {
  for (let i = 0; i < frames && p.tree.currentScene?.name !== name; i++) p.step(1);
  need(
    p.tree.currentScene?.name === name,
    `expected scene root "${name}", running scene is "${p.tree.currentScene?.name ?? "none"}"`,
  );
}

/** Left-clicks (mouse button 0) at a screen point: press for one frame, release, then wait a frame. */
export function click(p: Probe, x: number, y: number): void {
  p.tree.input.pushMouseMotion(x, y);
  p.tree.input.pushMouseButton(0, true, x, y);
  p.step(1);
  p.tree.input.pushMouseButton(0, false, x, y);
  p.step(2);
}

/** Center of a ColorRect (or any Node2D) in global coordinates. */
export function center(p: Probe, n: Node): { x: number; y: number } {
  return p.pos(n);
}
