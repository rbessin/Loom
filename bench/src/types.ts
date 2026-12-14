import type { Probe } from "./probe.ts";

/** Calls one Loom MCP tool and returns its text; throws with the tool's message when it fails. */
export type ToolFn = (name: string, args?: Record<string, unknown>) => Promise<string>;

/** One game the agent is asked to build. */
export interface BenchTask {
  id: string;
  title: string;
  genre: string;
  /** What the agent is told: the request plus the acceptance contract the grader relies on. */
  prompt: string;
  /** Scripted checks against the saved project, run headless after the agent finishes. */
  check(probe: Probe, report: CheckReport): Promise<void>;
  /** A known-good build through the same MCP tools. Proves the checks are passable; the dry run replays it. */
  reference(t: ToolFn): Promise<void>;
}

export interface CheckItem {
  name: string;
  ok: boolean;
  detail: string;
}

/** Collects named pass/fail checks. A check that throws counts as failed with the error as detail. */
export class CheckReport {
  readonly items: CheckItem[] = [];

  pass(name: string, detail = ""): void {
    this.items.push({ name, ok: true, detail });
  }
  fail(name: string, detail: string): void {
    this.items.push({ name, ok: false, detail });
  }
  expect(name: string, ok: boolean, detail: string): boolean {
    this.items.push({ name, ok, detail });
    return ok;
  }
  /** Runs one check; an exception (missing node, script error) fails it instead of aborting the rest. */
  async run(
    name: string,
    fn: () => Promise<string | boolean | void> | string | boolean | void,
  ): Promise<void> {
    try {
      const r = await fn();
      if (r === false) this.fail(name, "condition not met");
      else this.pass(name, typeof r === "string" ? r : "");
    } catch (e) {
      this.fail(name, (e as Error).message.split("\n")[0] ?? String(e));
    }
  }
  get score(): number {
    return this.items.length ? this.items.filter((i) => i.ok).length / this.items.length : 0;
  }
  get passed(): boolean {
    return this.items.length > 0 && this.items.every((i) => i.ok);
  }
}

export class CheckFailed extends Error {}

/** Throws CheckFailed with `message` unless `cond` holds (for use inside CheckReport.run). */
export function need(cond: unknown, message: string): asserts cond {
  if (!cond) throw new CheckFailed(message);
}
