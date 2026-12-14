import { estimateCost } from "./anthropic.ts";
import { countBy, groupErrors } from "./metrics.ts";
import type { RunRecord } from "./run.ts";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const money = (x: number | null) => (x === null ? "?" : `$${x.toFixed(2)}`);
const kTok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(0)}k` : String(n));

export interface BenchSummary {
  model: string;
  runs: number;
  passed: number;
  meanScore: number;
  toolCalls: number;
  toolErrors: number;
  cost: number | null;
}

export function summarize(runs: RunRecord[]): BenchSummary {
  const costs = runs.map((r) => estimateCost(r.model, r.usage));
  return {
    model: [...new Set(runs.map((r) => r.model))].join(", "),
    runs: runs.length,
    passed: runs.filter((r) => r.passed).length,
    meanScore: runs.length ? runs.reduce((s, r) => s + r.score, 0) / runs.length : 0,
    toolCalls: runs.reduce((s, r) => s + r.toolCalls, 0),
    toolErrors: runs.reduce((s, r) => s + r.toolErrors, 0),
    cost: costs.every((c) => c !== null) ? costs.reduce((s, c) => s + (c ?? 0), 0) : null,
  };
}

/** The results as a Markdown report: scoreboard, where agents spent calls, what failed and where they got stuck. */
export function renderReport(runs: RunRecord[], meta: { title: string; notes?: string[] }): string {
  const s = summarize(runs);
  const out: string[] = [];
  out.push(`# ${meta.title}`, "");
  out.push(
    `Model: ${s.model}. ${s.passed}/${s.runs} runs passed every check, mean check score ${pct(s.meanScore)}. ` +
      `${s.toolCalls} tool calls, ${s.toolErrors} errors (${s.toolCalls ? pct(s.toolErrors / s.toolCalls) : "0%"}).` +
      (runs.some((r) => r.usage.outputTokens) ? ` Estimated cost ${money(s.cost)}.` : ""),
    "",
  );
  for (const n of meta.notes ?? []) out.push(`- ${n}`);
  if (meta.notes?.length) out.push("");

  out.push("## Scoreboard", "");
  out.push(
    "| Task | Run | Passed | Checks | Tool calls | Errors | Turns | Minutes | Tokens in / out | Cost | Ended |",
  );
  out.push("|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of runs) {
    const ok = r.checks.filter((c) => c.ok).length;
    const tokIn = r.usage.inputTokens + r.usage.cacheReadTokens + r.usage.cacheWriteTokens;
    const tokens = tokIn || r.usage.outputTokens ? `${kTok(tokIn)} / ${kTok(r.usage.outputTokens)}` : "-";
    const cost = tokIn || r.usage.outputTokens ? money(estimateCost(r.model, r.usage)) : "-";
    out.push(
      `| ${r.task} | ${r.attempt} | ${r.passed ? "yes" : "no"} | ${ok}/${r.checks.length} | ${r.toolCalls} | ${r.toolErrors} | ${r.turns || "-"} | ${(r.agentMs / 60000).toFixed(1)} | ${tokens} | ${cost} | ${r.endReason} |`,
    );
  }
  out.push("");

  const allCalls = runs.flatMap((r) => r.calls);
  out.push("## Tool usage", "");
  out.push("| Tool | Calls | Errors |", "|---|---|---|");
  const errs = new Map(
    countBy(
      allCalls.filter((c) => c.isError),
      (c) => c.name,
    ),
  );
  for (const [name, n] of countBy(allCalls, (c) => c.name))
    out.push(`| ${name} | ${n} | ${errs.get(name) ?? 0} |`);
  out.push("");

  const groups = [...groupErrors(allCalls)].sort((a, b) => b[1].length - a[1].length);
  out.push("## Errors by kind", "");
  if (!groups.length) out.push("No tool errors.", "");
  else {
    out.push("| Count | Kind | Example |", "|---|---|---|");
    for (const [kind, list] of groups.slice(0, 25))
      out.push(
        `| ${list.length} | ${cell(kind)} | ${cell(
          list[0]!.output
            .split("\n")
            .filter((l) => !l.startsWith("Note:") && l.trim())[0]
            ?.slice(0, 220) ?? "",
        )} |`,
      );
    out.push("");
  }

  out.push("## Failed checks", "");
  const failed = runs.flatMap((r) => r.checks.filter((c) => !c.ok).map((c) => ({ r, c })));
  if (!failed.length) out.push("None.", "");
  for (const { r, c } of failed) out.push(`- **${r.task}#${r.attempt}** ${c.name}: ${c.detail}`);
  if (failed.length) out.push("");

  out.push("## Stuck points", "");
  const stuck = runs.flatMap((r) => r.stuck.map((s) => ({ r, s })));
  if (!stuck.length) out.push("None detected.", "");
  for (const { r, s } of stuck)
    out.push(
      `- **${r.task}#${r.attempt}** calls ${s.from}-${s.to} (${s.kind}, ${s.tools.join(", ") || "-"}): ${cell(s.summary)}`,
    );
  if (stuck.length) out.push("");

  out.push("## Agent-reported friction", "");
  const friction = runs.flatMap((r) => r.friction.map((f) => ({ r, f })));
  if (!friction.length) out.push("None reported.", "");
  for (const { r, f } of friction) out.push(`- **${r.task}#${r.attempt}** ${f}`);
  if (friction.length) out.push("");

  return out.join("\n");
}
