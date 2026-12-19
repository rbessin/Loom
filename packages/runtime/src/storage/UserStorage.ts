import { LoomError, didYouMean, listOrNone } from "../core/errors";
import { getCurrentTree } from "../core/SceneTree";
import { Color } from "../math/Color";
import { Vector2 } from "../math/Vector2";

/**
 * Where a game's user:// files live (saves, settings). Synchronous, like Godot's FileAccess: the
 * whole store is in memory and hosts persist changes (a folder for the MCP bridge, localStorage in
 * browsers) through `onChange`.
 */
export class UserStorage {
  private files = new Map<string, string>();
  private listeners: ((path: string, text: string | null) => void)[] = [];

  constructor(initial: Record<string, string> = {}) {
    for (const [p, t] of Object.entries(initial)) this.files.set(checkUserPath(p), t);
  }

  /** Text of a user:// file, or null if it doesn't exist. */
  read(path: string): string | null {
    return this.files.get(checkUserPath(path)) ?? null;
  }
  write(path: string, text: string): void {
    const p = checkUserPath(path);
    this.files.set(p, text);
    for (const l of this.listeners) l(p, text);
  }
  /** Deletes a file; returns whether it existed. */
  remove(path: string): boolean {
    const p = checkUserPath(path);
    if (!this.files.delete(p)) return false;
    for (const l of this.listeners) l(p, null);
    return true;
  }
  has(path: string): boolean {
    return this.files.has(checkUserPath(path));
  }
  /** Every user:// path, sorted. */
  list(): string[] {
    return [...this.files.keys()].sort();
  }
  /** Replaces every file without notifying listeners (hosts loading their persisted copy). */
  replaceAll(files: Record<string, string>): void {
    this.files.clear();
    for (const [p, t] of Object.entries(files)) this.files.set(checkUserPath(p), t);
  }
  toJSON(): Record<string, string> {
    return Object.fromEntries(this.files);
  }
  /** Called after every write (text) and delete (null). Returns a function that unsubscribes. */
  onChange(fn: (path: string, text: string | null) => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  /**
   * Loads this storage from a key-value store such as `window.localStorage` (one key per file,
   * under `prefix`) and writes every later change back. Returns a function that stops syncing.
   * Structural type, so the runtime stays DOM-free.
   */
  attachKeyValue(store: KeyValueStore, prefix: string): () => void {
    const initial: Record<string, string> = {};
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (!k?.startsWith(prefix)) continue;
      const v = store.getItem(k);
      if (v !== null && USER_PATH.test(k.slice(prefix.length))) initial[k.slice(prefix.length)] = v;
    }
    this.replaceAll(initial);
    return this.onChange((p, t) => {
      try {
        if (t === null) store.removeItem(prefix + p);
        else store.setItem(prefix + p, t);
      } catch {
        // Quota exceeded or private mode: the data stays in memory until the page closes.
      }
    });
  }
}

/** The part of the Web Storage API attachKeyValue needs. */
export interface KeyValueStore {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const USER_PATH = /^user:\/\/[A-Za-z0-9_\-.]+(\/[A-Za-z0-9_\-.]+)*$/;

function checkUserPath(path: string): string {
  if (typeof path !== "string" || !USER_PATH.test(path) || path.split("/").some((s) => s === "." || s === "..")) {
    throw new LoomError(
      `"${String(path)}" isn't a user:// path. Saves live under user://, e.g. "user://save.json" or "user://slots/1.json" (letters, digits, _ - . and /).`,
    );
  }
  return path;
}

function storage(fn: string): UserStorage {
  const tree = getCurrentTree();
  if (!tree) throw new LoomError(`${fn}() can only be called from a running game's script (ready, process, a signal handler...).`);
  return tree.storage;
}

/** Throws if `value` isn't plain JSON data, naming where the problem is. */
function checkSaveable(value: unknown, where: string): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new LoomError(`${where} is ${value}; saves can only hold finite numbers.`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => checkSaveable(v, `${where}[${i}]`));
    return;
  }
  if (typeof value === "object") {
    if (value instanceof Vector2) throw new LoomError(`${where} is a Vector2; save [v.x, v.y] and rebuild it with new Vector2(x, y) after loading.`);
    if (value instanceof Color) throw new LoomError(`${where} is a Color; save color.toHex() and rebuild it with Color.parse(text) after loading.`);
    const proto = Object.getPrototypeOf(value) as object | null;
    if (proto !== Object.prototype && proto !== null) {
      const kind = (value as object).constructor?.name ?? "object";
      throw new LoomError(`${where} is a ${kind}; saves hold plain data (numbers, strings, booleans, null, arrays, plain objects). Save the fields you need instead${kind === "Map" || kind === "Set" ? ` (e.g. [...${kind === "Map" ? "map.entries()" : "set"}])` : ""}.`);
    }
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      checkSaveable(v, `${where}.${k}`);
    }
    return;
  }
  throw new LoomError(`${where} is a ${typeof value}; saves hold plain data (numbers, strings, booleans, null, arrays, plain objects).`);
}

/**
 * Saves plain data (numbers, strings, booleans, null, arrays, plain objects) as JSON to a user://
 * file. Survives stopping the game and reloading the page; each game export has its own storage.
 */
export function saveData(path: string, data: unknown): void {
  const s = storage("saveData");
  checkSaveable(data, path);
  s.write(path, JSON.stringify(data, null, 2));
}

/** Loads what saveData wrote, or null if there's no such file. */
export function loadData<T = unknown>(path: string): T | null {
  const s = storage("loadData");
  const text = s.read(path);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    throw new LoomError(`${path} isn't valid JSON (${(e as Error).message}). Overwrite it with saveData or delete it with deleteData.`);
  }
}

/** Whether a user:// file exists. */
export function hasData(path: string): boolean {
  return storage("hasData").has(path);
}

/** Deletes a user:// file; returns whether it existed. */
export function deleteData(path: string): boolean {
  return storage("deleteData").remove(path);
}

/** Every user:// path this game has saved. */
export function listData(): string[] {
  return storage("listData").list();
}

/** Error text for a missing user:// file, listing what exists (for tools). */
export function missingUserFile(path: string, s: UserStorage): string {
  const all = s.list();
  return `No user data at ${path}.${didYouMean(path, all)} Saved files: ${listOrNone(all)}.`;
}
