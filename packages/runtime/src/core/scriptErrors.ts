import { closestMatch } from "./errors";
import { formatValue } from "./Logger";

/** Per script: for each generated line, segments [generatedColumn, sourceLine, sourceColumn] (0-based). */
const maps = new Map<string, number[][][]>();

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));

function decodeVlq(segment: string): number[] {
  const out: number[] = [];
  let value = 0;
  let shift = 0;
  for (const ch of segment) {
    const digit = B64_INDEX.get(ch);
    if (digit === undefined) return out;
    value += (digit & 31) << shift;
    if (digit & 32) {
      shift += 5;
    } else {
      out.push(value & 1 ? -(value >>> 1) : value >>> 1);
      value = 0;
      shift = 0;
    }
  }
  return out;
}

/** Remembers the inline source map of compiled script code, so runtime errors can point at the .ts line. */
export function registerScriptSourceMap(resPath: string, compiled: string): void {
  const m = /\/\/# sourceMappingURL=data:application\/json;(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]+)\s*$/m.exec(compiled);
  if (!m?.[1]) {
    maps.delete(resPath);
    return;
  }
  try {
    const json = JSON.parse(base64Decode(m[1])) as { mappings: string };
    const lines: number[][][] = [];
    let srcLine = 0;
    let srcCol = 0;
    let srcIdx = 0;
    for (const lineText of json.mappings.split(";")) {
      const segs: number[][] = [];
      let genCol = 0;
      if (lineText) {
        for (const seg of lineText.split(",")) {
          const v = decodeVlq(seg);
          if (v.length < 4) {
            genCol += v[0] ?? 0;
            continue;
          }
          genCol += v[0]!;
          srcIdx += v[1]!;
          srcLine += v[2]!;
          srcCol += v[3]!;
          segs.push([genCol, srcLine, srcCol]);
        }
      }
      lines.push(segs);
    }
    void srcIdx;
    maps.set(resPath, lines);
  } catch {
    maps.delete(resPath);
  }
}

function base64Decode(s: string): string {
  if (typeof atob === "function") {
    const bin = atob(s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  return (globalThis as unknown as { Buffer: { from(s: string, e: string): { toString(e: string): string } } }).Buffer.from(s, "base64").toString("utf8");
}

/** Lines that `new Function` adds before the script body ("function anonymous(...) {"). */
const FUNCTION_HEADER_LINES = 2;

/** Maps a position in loaded script code (1-based, as in stack traces) to the .ts source (1-based). */
export function mapScriptPosition(resPath: string, line: number, column: number): { line: number; column: number } | null {
  const lines = maps.get(resPath);
  const segs = lines?.[line - 1 - FUNCTION_HEADER_LINES];
  if (!segs?.length) return null;
  let best = segs[0]!;
  for (const s of segs) if (s[0]! <= column - 1) best = s;
  return { line: best[1]! + 1, column: best[2]! + 1 };
}

/** "res://scripts/Player.ts:12:5" for the innermost script frame of an error's stack, or null. */
export function scriptLocation(e: unknown): string | null {
  const stack = e instanceof Error ? e.stack : undefined;
  if (!stack) return null;
  const re = /(res:\/\/[^\s():]+\.ts):(\d+):(\d+)/g;
  for (let m = re.exec(stack); m; m = re.exec(stack)) {
    const pos = mapScriptPosition(m[1]!, Number(m[2]), Number(m[3]));
    if (pos) return `${m[1]}:${pos.line}:${pos.column}`;
  }
  return null;
}

function memberNames(obj: object | null | undefined): Set<string> {
  const names = new Set<string>();
  for (let o = obj; o && o !== Object.prototype; o = Object.getPrototypeOf(o) as object | null) {
    for (const k of Object.getOwnPropertyNames(o)) if (!k.startsWith("_") && k !== "constructor") names.add(k);
  }
  return names;
}

/**
 * Error text for a script failure: the message, where in the .ts file it happened, and for
 * "x is not a function" / "reading 'x'" a did-you-mean from the members of `context` objects.
 */
export function describeScriptError(e: unknown, ...context: (object | null | undefined)[]): string {
  let text = formatValue(e);
  const notFn = /(?:^|[.\s])([A-Za-z_$][\w$]*) is not a function/.exec(text);
  if (notFn?.[1]) {
    const names = new Set<string>();
    for (const c of context) for (const n of memberNames(c)) names.add(n);
    const guess = closestMatch(notFn[1], names);
    if (guess && guess !== notFn[1]) text += `. Did you mean "${guess}"?`;
  }
  const loc = scriptLocation(e);
  if (loc) text += ` (at ${loc})`;
  return text;
}
