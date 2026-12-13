export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  seq: number;
  level: LogLevel;
  message: string;
  /** Node path or other origin, if known. */
  source?: string;
  /** Physics frame when logged. */
  frame: number;
  /** How many identical consecutive entries were merged into this one. */
  count: number;
}

/** Ring buffer of log entries, readable by MCP `get_logs`. */
export class Logger {
  private entries: LogEntry[] = [];
  private seq = 0;
  private listeners = new Set<(e: LogEntry) => void>();
  /** Mirror to console (on in browsers/dev, off in tests). */
  echo = false;
  frame = 0;

  constructor(private readonly capacity = 2000) {}

  log(level: LogLevel, message: string, source?: string): void {
    const last = this.entries[this.entries.length - 1];
    if (last && last.level === level && last.message === message && last.source === source) {
      last.count++;
      last.frame = this.frame;
      return;
    }
    const entry: LogEntry = { seq: ++this.seq, level, message, frame: this.frame, count: 1 };
    if (source !== undefined) entry.source = source;
    this.entries.push(entry);
    if (this.entries.length > this.capacity) this.entries.shift();
    if (this.echo) {
      const text = source ? `[${source}] ${message}` : message;
      if (level === "error") console.error(text);
      else if (level === "warn") console.warn(text);
      else console.log(text);
    }
    for (const l of this.listeners) l(entry);
  }

  info(message: string, source?: string): void {
    this.log("info", message, source);
  }
  warn(message: string, source?: string): void {
    this.log("warn", message, source);
  }
  error(message: string, source?: string): void {
    this.log("error", message, source);
  }

  /** Entries with seq > `since`. */
  getEntries(since = 0, level?: LogLevel): LogEntry[] {
    return this.entries.filter((e) => e.seq > since && (!level || e.level === level));
  }
  get lastSeq(): number {
    return this.seq;
  }
  clear(): void {
    this.entries = [];
  }
  onEntry(fn: (e: LogEntry) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

export function formatValue(v: unknown): string {
  if (typeof v === "string") return v;
  if (v instanceof Error) return v.message;
  if (v && typeof v === "object" && typeof (v as { toString?: unknown }).toString === "function") {
    const s = String(v);
    if (s !== "[object Object]") return s;
    try {
      return JSON.stringify(v);
    } catch {
      return s;
    }
  }
  return String(v);
}
