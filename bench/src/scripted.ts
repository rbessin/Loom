import type { AgentModel, AgentSession, AgentStart, ToolCall, ToolOutcome, Turn } from "./agent.ts";
import { ZERO_USAGE } from "./agent.ts";
import type { ToolFn } from "./types.ts";

interface Deferred<T> {
  promise: Promise<T>;
  resolve(v: T): void;
}
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/**
 * Plays the agent with a script: an async function that calls tools one at a time (a task's reference
 * solution, or a test's list of calls). Each tool call becomes one turn, so the harness, metrics and report
 * run exactly as with a real model, for free and deterministically.
 */
export class ScriptedModel implements AgentModel {
  readonly id: string;
  private readonly script: (t: ToolFn) => Promise<void>;
  private readonly finalText: string;

  constructor(id: string, script: (t: ToolFn) => Promise<void>, finalText = "Done.\n\nFRICTION:\n- none") {
    this.id = id;
    this.script = script;
    this.finalText = finalText;
  }

  start(_init: AgentStart): AgentSession {
    let turn = defer<Turn>();
    let pending: Deferred<ToolOutcome> | null = null;
    let started = false;
    let n = 0;
    const t: ToolFn = (name, args = {}) => {
      const call: ToolCall = { id: `scripted_${++n}`, name, input: args };
      pending = defer<ToolOutcome>();
      turn.resolve({ text: "", calls: [call], done: false, stopReason: "tool_use", usage: ZERO_USAGE });
      return pending.promise.then((o) => {
        if (o.isError) throw new Error(o.text);
        return o.text;
      });
    };
    return {
      next: (results) => {
        const current = (turn = defer<Turn>());
        if (!started) {
          started = true;
          this.script(t).then(
            () =>
              turn.resolve({
                text: this.finalText,
                calls: [],
                done: true,
                stopReason: "end_turn",
                usage: ZERO_USAGE,
              }),
            (e: unknown) =>
              turn.resolve({
                text: `The script failed: ${(e as Error).message}`,
                calls: [],
                done: true,
                stopReason: "script_error",
                usage: ZERO_USAGE,
              }),
          );
        } else {
          const r = results[0];
          if (!pending || !r) throw new Error("ScriptedModel expects exactly one result per turn.");
          pending.resolve(r);
        }
        return current.promise;
      },
    };
  }
}

/** A script that issues `calls` in order and ignores failures (for testing metrics). */
export function callList(calls: [string, Record<string, unknown>][]): (t: ToolFn) => Promise<void> {
  return async (t) => {
    for (const [name, args] of calls) await t(name, args).catch(() => undefined);
  };
}
