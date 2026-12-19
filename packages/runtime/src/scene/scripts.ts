import { registerScriptSourceMap } from "../core/scriptErrors";
import { LoomError } from "../core/errors";
import { Node } from "../core/Node";
import type { NodeClass, NodeRegistry } from "../core/NodeRegistry";

/**
 * Evaluates a compiled script module (CommonJS output from esbuild) and registers its node class.
 * `modules` maps import specifiers (e.g. "@loom/runtime") to module objects the script may import.
 */
export function loadScriptModule(
  registry: NodeRegistry,
  resPath: string,
  compiledCjs: string,
  modules: Record<string, unknown>,
): { ctor: NodeClass; exports: Record<string, unknown>; deps: string[] } {
  const module = { exports: {} as Record<string, unknown> };
  const deps: string[] = [];
  const require = (spec: string): unknown => {
    if (spec in modules) return modules[spec];
    if (spec.startsWith("./") || spec.startsWith("../")) {
      const dir = resPath.slice(0, resPath.lastIndexOf("/"));
      const parts = `${dir}/${spec}`.slice(6).split("/");
      const out: string[] = [];
      for (const seg of parts) {
        if (seg === "..") out.pop();
        else if (seg !== "." && seg !== "") out.push(seg);
      }
      let target = `res://${out.join("/")}`;
      if (!/\.[jt]s$/.test(target)) target += ".ts";
      if (target in modules) {
        if (!deps.includes(target)) deps.push(target);
        return modules[target];
      }
      throw new LoomError(`${resPath} imports "${spec}" (${target}), which isn't loaded yet. Make sure that file exists and compiles.`);
    }
    throw new LoomError(`${resPath} imports "${spec}", which isn't available to scripts. Scripts can import: ${Object.keys(modules).join(", ")}.`);
  };
  registerScriptSourceMap(resPath, compiledCjs);
  try {
    new Function("require", "module", "exports", `${compiledCjs}\n//# sourceURL=${resPath}`)(require, module, module.exports);
  } catch (e) {
    if (e instanceof LoomError) throw e;
    throw new LoomError(`${resPath} threw while loading: ${(e as Error).message}`);
  }
  const classes = Object.entries(module.exports).filter(
    ([, v]) => typeof v === "function" && (v as { prototype?: unknown }).prototype instanceof Node,
  ) as [string, NodeClass][];
  if (classes.length === 0) {
    throw new LoomError(
      `${resPath} doesn't export a node class. A script must export one class that extends a node type, e.g. "export class Player extends CharacterBody2D { ... }".`,
    );
  }
  const fileStem = resPath.split("/").pop()!.replace(/\.[jt]s$/, "");
  const chosen = classes.find(([k, c]) => k === fileStem || c.name === fileStem) ?? (classes.length === 1 ? classes[0] : undefined);
  if (!chosen) {
    throw new LoomError(
      `${resPath} exports several node classes (${classes.map(([k]) => k).join(", ")}). Export exactly one, or name one "${fileStem}" to match the file.`,
    );
  }
  const ctor = chosen[1];
  registry.registerScript(resPath, ctor);
  return { ctor, exports: module.exports, deps };
}
