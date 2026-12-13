import { createContext, useContext, useSyncExternalStore } from "react";
import type { EditorApp } from "./engine";

export const AppContext = createContext<EditorApp | null>(null);

/** The editor app; re-renders the calling component whenever editor or scene state changes. */
export function useApp(): EditorApp {
  const app = useContext(AppContext);
  if (!app) throw new Error("useApp outside <AppContext.Provider>");
  useSyncExternalStore(app.subscribe, app.getVersion);
  return app;
}

/** Like useApp, but only re-renders on new log entries. */
export function useLogs(): EditorApp {
  const app = useContext(AppContext);
  if (!app) throw new Error("useLogs outside <AppContext.Provider>");
  useSyncExternalStore(app.subscribeLogs, app.getLogVersion);
  return app;
}
