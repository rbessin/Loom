import { expect, test } from "vitest";
import * as Loom from "@loom/runtime";
import { NullRenderer, RapierPhysicsServer2D } from "@loom/runtime";
import { createRpcHandler, EditorSession, HOST_METHODS, isHostMethod, methodEffect } from "../index";

function handler() {
  const session = new EditorSession({
    modules: { "@loom/runtime": Loom },
    createPhysics: (g) => RapierPhysicsServer2D.create(g),
    renderer: new NullRenderer(),
  });
  return createRpcHandler(session, { kind: "headless" });
}

test("every host method has an effect, and set_prop's depends on its source", () => {
  expect(methodEffect("add_node")).toBe("edit");
  expect(methodEffect("set_prop", { path: "Player", prop: "speed", value: 1 })).toBe("edit");
  expect(methodEffect("set_prop", { path: "Player", prop: "speed", value: 1, source: "game" })).toBe("game");
  expect(methodEffect("step")).toBe("game");
  expect(methodEffect("open_scene")).toBe("open");
  expect(methodEffect("get_tree")).toBe("read");
  expect(methodEffect("user_data")).toBe("read");
  expect(methodEffect("user_data", { action: "write", path: "user://a.json", content: "{}" })).toBe("setup");
  expect(isHostMethod("add_node")).toBe(true);
  expect(isHostMethod("toString")).toBe(false);
});

test("each listed method is handled, and an unknown one suggests the closest", async () => {
  const handle = handler();
  for (const method of Object.keys(HOST_METHODS)) {
    const r = await handle({ id: 1, method, params: {} });
    if (!r.ok) expect(r.error).not.toContain("Unknown host method");
  }
  const r = await handle({ id: 2, method: "add_nod", params: {} });
  expect(r.ok).toBe(false);
  expect(!r.ok && r.error).toContain('Unknown host method "add_nod". Did you mean "add_node"?');
});
