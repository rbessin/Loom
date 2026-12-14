import type { Node } from "@loom/runtime";
import type { Probe } from "../probe.ts";
import type { ToolFn } from "../types.ts";
import { need } from "../types.ts";

/** Said once at the end of every task prompt. */
export const CONTRACT_NOTE = `The grader loads the saved project headless, plays the main scene with manual stepping and drives it with input actions, teleports nodes and reads node fields. Names, groups and fields in the contract must match exactly. Everything else (layout, look, extra features) is up to you.`;

/** Adds a static box (body + shape + look) in one call. Used by reference solutions. */
export async function solid(
  t: ToolFn,
  parent: string,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  color = "#4c566a",
): Promise<void> {
  await t("add_node", {
    parent,
    type: "StaticBody2D",
    name,
    props: { position: [x, y] },
    children: [
      { type: "CollisionShape2D", props: { size: [w, h] } },
      { type: "ColorRect", name: "Look", props: { size: [w, h], color } },
    ],
  });
}

/** Calls a zero-argument method on a node (isOnFloor and friends). */
export function callMethod(node: Node, method: string): unknown {
  const fn = (node as unknown as Record<string, unknown>)[method];
  need(typeof fn === "function", `${node.getPath()} has no method ${method}()`);
  return (fn as () => unknown).call(node);
}

/** Plays the main scene and checks it runs `frames` frames without script errors. */
export async function playClean(p: Probe, frames = 30): Promise<string> {
  need(p.scriptErrors.length === 0, `script errors: ${p.scriptErrors.join("; ")}`);
  await p.play();
  p.step(frames);
  const errs = p.errors();
  need(errs.length === 0, `runtime errors: ${errs.slice(0, 3).join(" | ")}`);
  return `main scene ${p.mainScene}`;
}

export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
