import { createRoot } from "react-dom/client";
import { initRapier } from "@loom/runtime";
import { PixiRenderer } from "@loom/render-pixi";
import { App } from "./components/App";
import { EditorApp } from "./engine";
import { AppContext } from "./hooks";
import "./styles.css";

const params = new URLSearchParams(location.search);
const wsUrl = `${params.get("ws") ?? `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`}?client=editor`;
const resBase = params.get("res") ?? new URL("/res/", wsUrl.replace(/^ws/, "http")).toString();

await initRapier();
const ref: { app?: EditorApp } = {};
const renderer = await PixiRenderer.create({
  canvas: document.createElement("canvas"),
  width: 800,
  height: 600,
  background: "#1d1f27",
  transparent: true,
  resolveUrl: (res) => resBase + res.slice("res://".length),
  onError: (m) => ref.app?.session.logger.error(m, "renderer"),
});
const app = (ref.app = new EditorApp(renderer, wsUrl));
// For debugging and browser tests.
(window as unknown as { loomEditor: EditorApp }).loomEditor = app;
createRoot(document.getElementById("root")!).render(
  <AppContext.Provider value={app}>
    <App />
  </AppContext.Provider>,
);
app.start();
