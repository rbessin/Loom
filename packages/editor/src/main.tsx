import { createRoot } from "react-dom/client";
import { initRapier } from "@loom/runtime";
import { PixiRenderer } from "@loom/render-pixi";
import { App } from "./components/App";
import { EditorApp } from "./engine";
import { AppContext } from "./hooks";
import "./styles.css";

const params = new URLSearchParams(location.search);
// Visual direction under review (?theme=graphite|thread|blueprint).
document.documentElement.dataset.theme = params.get("theme") ?? localStorage.getItem("loom-theme") ?? "graphite";

/** Served by a Loom bridge (or pointed at one with ?ws=)? Otherwise the editor opens local folders. */
async function findBridge(): Promise<{ ws: string; res: string } | null> {
  const ws = params.get("ws");
  if (ws) return { ws: `${ws}?client=editor`, res: params.get("res") ?? new URL("/res/", ws.replace(/^ws/, "http")).toString() };
  // The bridge marks the page it serves.
  if ((window as unknown as { __LOOM_BRIDGE__?: boolean }).__LOOM_BRIDGE__) {
    return { ws: `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?client=editor`, res: new URL("/res/", location.href).toString() };
  }
  return null;
}

await initRapier();
const ref: { app?: EditorApp } = {};
const renderer = await PixiRenderer.create({
  canvas: document.createElement("canvas"),
  width: 800,
  height: 600,
  background: "#1d1f27",
  transparent: true,
  resolveUrl: (res) => ref.app?.project?.resUrl(res) ?? null,
  onError: (m) => ref.app?.session.logger.error(m, "renderer"),
});
const app = (ref.app = new EditorApp(renderer));
// For debugging and browser tests.
(window as unknown as { loomEditor: EditorApp }).loomEditor = app;
const bridge = await findBridge();
if (bridge) app.connectBridge(bridge.ws, bridge.res);
createRoot(document.getElementById("root")!).render(
  <AppContext.Provider value={app}>
    <App />
  </AppContext.Provider>,
);
app.start();
