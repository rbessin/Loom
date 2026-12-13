/** Error thrown by engine and edit APIs. Messages are written for agents: what failed, what exists, what to do. */
export class LoomError extends Error {
  constructor(
    message: string,
    public readonly code = "LOOM_ERROR",
  ) {
    super(message);
    this.name = "LoomError";
  }
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const al = a.length;
  const bl = b.length;
  if (al === 0) return bl;
  if (bl === 0) return al;
  let prev = Array.from({ length: bl + 1 }, (_, i) => i);
  for (let i = 1; i <= al; i++) {
    const cur = [i];
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = cur;
  }
  return prev[bl]!;
}

/** Closest candidate by case-insensitive edit distance, if it's plausibly a typo. */
export function closestMatch(input: string, candidates: Iterable<string>): string | undefined {
  const lower = input.toLowerCase();
  let best: string | undefined;
  let bestD = Infinity;
  for (const c of candidates) {
    const cl = c.toLowerCase();
    if (cl === lower) return c;
    const d = levenshtein(lower, cl);
    const sub = cl.includes(lower) || lower.includes(cl) ? 0.5 : 0;
    const score = d - sub;
    if (score < bestD) {
      bestD = score;
      best = c;
    }
  }
  if (best === undefined) return undefined;
  const limit = Math.max(2, Math.floor(Math.max(input.length, best.length) / 3));
  return bestD <= limit ? best : undefined;
}

export function didYouMean(input: string, candidates: Iterable<string>, quote = true): string {
  const m = closestMatch(input, candidates);
  if (!m) return "";
  return quote ? ` Did you mean "${m}"?` : ` Did you mean ${m}?`;
}

export function listOrNone(items: readonly string[], max = 20): string {
  if (items.length === 0) return "(none)";
  const shown = items.slice(0, max).join(", ");
  return items.length > max ? `${shown}, ... (${items.length - max} more)` : shown;
}
