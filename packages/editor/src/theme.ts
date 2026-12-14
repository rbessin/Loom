/** Editor color themes. Each is a set of CSS tokens in styles.css, keyed by html[data-theme]. */
export const THEMES = [
  { id: "thread", label: "Thread" },
  { id: "graphite", label: "Graphite" },
  { id: "blueprint", label: "Blueprint" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

const KEY = "loom-theme";
export const DEFAULT_THEME: ThemeId = "thread";

function isTheme(v: string | null | undefined): v is ThemeId {
  return THEMES.some((t) => t.id === v);
}

export function currentTheme(): ThemeId {
  const v = document.documentElement.dataset.theme;
  return isTheme(v) ? v : DEFAULT_THEME;
}

/** Applies a theme and remembers it for this browser. */
export function setTheme(id: ThemeId): void {
  document.documentElement.dataset.theme = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Storage blocked (private mode, file://): the theme still applies for this session.
  }
}

/** Startup: ?theme= wins (handy for screenshots and tests), then the saved choice, then the default. */
export function initTheme(params: URLSearchParams): void {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    // ignore
  }
  const fromUrl = params.get("theme");
  document.documentElement.dataset.theme = isTheme(fromUrl) ? fromUrl : isTheme(saved) ? saved : DEFAULT_THEME;
}
