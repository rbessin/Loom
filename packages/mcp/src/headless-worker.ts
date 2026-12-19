/**
 * The headless engine, run in a worker thread by HeadlessHost. User scripts run here, so an
 * endless loop in one blocks this thread instead of the MCP server; the host terminates and
 * restarts the worker when a call takes too long.
 */
import { parentPort } from "node:worker_threads";
import * as Loom from "@loom/runtime";
import { NullRenderer, RapierPhysicsServer2D } from "@loom/runtime";
import { createRpcHandler, EditorSession, type RpcRequest } from "@loom/commands";

if (!parentPort) throw new Error("headless-worker.ts must run in a worker thread (HeadlessHost starts it).");
const port = parentPort;

const session = new EditorSession({
  modules: { "@loom/runtime": Loom },
  createPhysics: (g) => RapierPhysicsServer2D.create(g),
  renderer: new NullRenderer(),
});
const handle = createRpcHandler(session, { kind: "headless" });
// Saves made by the game: the bridge persists them to the project's .loom/user folder.
session.userStorage.onChange((path, text) => port.postMessage({ type: "user_file", path, text }));

port.on("message", (req: RpcRequest) => {
  void handle(req).then((res) => port.postMessage(res));
});
port.postMessage({ type: "ready" });
