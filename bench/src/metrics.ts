/** What the harness records about each tool call. */
export interface CallRecord {
  index: number;
  turn: number;
  name: string;
  /** Arguments, with long strings (script sources) shortened. */
  input: Record<string, unknown>;
  isError: boolean;
  /** Error text, or the first part of the result. */
  output: string;
  ms: number;
}

export interface StuckPoint {
  kind: "error-streak" | "repeated-failure" | "recurring-error" | "budget";
  /** Call indexes involved (first..last). */
  from: number;
  to: number;
  tools: string[];
  summary: string;
}

/** Shortens long string values so records stay readable (scripts are kept in the saved project). */
export function summarizeInput(input: Record<string, unknown>, max = 160): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === "string" && v.length > max) out[k] = `${v.slice(0, max)}… (${v.length} chars)`;
    else if (v && typeof v === "object") {
      const s = JSON.stringify(v);
      out[k] = s.length > max * 2 ? `${s.slice(0, max * 2)}… (${s.length} chars JSON)` : v;
    } else out[k] = v;
  }
  return out;
}

/**
 * A stable key for "the same kind of error": first line, with quoted names, paths and numbers blanked,
 * so `No node at "/Level/Plyer"` and `No node at "/Arena/Foo"` group together.
 */
export function errorKind(tool: string, text: string): string {
  const first = (text.split("\n").find((l) => l.trim() && !l.startsWith("Note:")) ?? text).trim();
  const norm = first
    .replace(/"[^"]*"/g, '"…"')
    .replace(/'[^']*'/g, "'…'")
    .replace(/res:\/\/\S+/g, "res://…")
    .replace(/(?<![\w:/…])\/[\w/.-]+/g, "/…")
    .replace(/\d+(\.\d+)?/g, "N")
    .slice(0, 110);
  return `${tool}: ${norm}`;
}

/**
 * Finds where the agent got stuck:
 * - error-streak: 3+ failing calls in a row.
 * - repeated-failure: the identical call (tool + arguments) failed again.
 * - recurring-error: the same kind of error 3+ times over the run.
 */
export function findStuckPoints(calls: CallRecord[]): StuckPoint[] {
  const out: StuckPoint[] = [];
  let streak: CallRecord[] = [];
  const flush = () => {
    if (streak.length >= 3) {
      const first = streak[0]!;
      const last = streak[streak.length - 1]!;
      out.push({
        kind: "error-streak",
        from: first.index,
        to: last.index,
        tools: [...new Set(streak.map((c) => c.name))],
        summary: `${streak.length} failing calls in a row; last: ${last.output.split("\n")[0]?.slice(0, 200)}`,
      });
    }
    streak = [];
  };
  for (const c of calls) {
    if (c.isError) streak.push(c);
    else flush();
  }
  flush();

  const seen = new Map<string, CallRecord>();
  for (const c of calls) {
    if (!c.isError) continue;
    const key = `${c.name} ${JSON.stringify(c.input)}`;
    const prev = seen.get(key);
    if (prev)
      out.push({
        kind: "repeated-failure",
        from: prev.index,
        to: c.index,
        tools: [c.name],
        summary: `retried the identical failing ${c.name} call: ${c.output.split("\n")[0]?.slice(0, 200)}`,
      });
    else seen.set(key, c);
  }

  for (const [kind, list] of groupErrors(calls)) {
    if (list.length >= 3)
      out.push({
        kind: "recurring-error",
        from: list[0]!.index,
        to: list[list.length - 1]!.index,
        tools: [list[0]!.name],
        summary: `${list.length}x ${kind}`,
      });
  }
  return out.sort((a, b) => a.from - b.from);
}

export function groupErrors(calls: CallRecord[]): Map<string, CallRecord[]> {
  const m = new Map<string, CallRecord[]>();
  for (const c of calls) {
    if (!c.isError) continue;
    const k = errorKind(c.name, c.output);
    m.set(k, [...(m.get(k) ?? []), c]);
  }
  return m;
}

export function countBy<T>(items: T[], key: (t: T) => string): [string, number][] {
  const m = new Map<string, number>();
  for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
}
