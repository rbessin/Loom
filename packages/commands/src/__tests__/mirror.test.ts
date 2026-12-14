import { transformSync } from "esbuild";
import { expect, test } from "vitest";
import * as Loom from "@loom/runtime";
import { RapierPhysicsServer2D, type SceneFile } from "@loom/runtime";
import { EditorSession, type EditOp } from "../index";

const SPIN = transformSync(
  `import { Node2D, prop } from "@loom/runtime";
export class Spin extends Node2D {
  @prop speed = 1;
  onHit() {}
}`,
  {
    loader: "ts",
    format: "cjs",
    target: "es2022",
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: true } },
  },
).code;

const COIN: SceneFile = {
  format: "loom.scene",
  version: 1,
  nodes: [{ id: "coin0001", name: "Coin", type: "Area2D" }],
  connections: [],
};

function makeSession(): EditorSession {
  const s = new EditorSession({
    modules: { "@loom/runtime": Loom },
    createPhysics: (g) => RapierPhysicsServer2D.create(g),
  });
  s.scenes.set("res://scenes/Coin.scene.json", COIN);
  s.loadScript("res://scripts/Spin.ts", SPIN);
  return s;
}

test("a session fed another session's edit ops ends up with the same scene and undo history", () => {
  const a = makeSession();
  a.newScene("Node2D", "Level");
  const b = makeSession();
  b.openScene(null, a.serialize());

  const ops: EditOp[] = [];
  // JSON round trip: ops must survive being sent over a socket.
  a.onEditOp((op) => {
    ops.push(op);
    b.applyEditOp(JSON.parse(JSON.stringify(op)) as EditOp);
  });
  const same = (what: string) => {
    expect(b.serialize(), what).toEqual(a.serialize());
    expect([b.stack.undoLabel(), b.stack.redoLabel()], what).toEqual([
      a.stack.undoLabel(),
      a.stack.redoLabel(),
    ]);
  };

  a.addNode(
    ".",
    "StaticBody2D",
    "Wall",
    { position: [10, 20] },
    { children: [{ type: "CollisionShape2D", props: { size: [4, 40] } }, { type: "ColorRect" }] },
  );
  same("add with children");
  a.addNode(".", "Node2D", "Spinner", {}, { script: "res://scripts/Spin.ts" });
  same("add scripted");

  // Two quick sets of one prop merge into one undo step; the mirror must merge them too.
  a.setProp("Spinner", "speed", 2);
  a.setProp("Spinner", "speed", 3);
  same("merged set");
  expect(ops.at(-1)).toMatchObject({ type: "execute", merged: true });

  // A drag: many sets in a merge group.
  a.stack.beginMergeGroup();
  for (let x = 0; x < 5; x++) a.setProp("Wall", "position", [10 + x, 20]);
  a.stack.endMergeGroup();
  same("drag");

  a.setProps("Wall", { rotation: 0.5, scale: [2, 2] });
  a.renameNode("Wall", "LeftWall");
  a.reparentNode("Spinner", "LeftWall");
  a.duplicateNode("LeftWall");
  a.instanceScene(".", "res://scenes/Coin.scene.json", "Coin");
  a.connectSignal("Coin", "bodyEntered", "LeftWall/Spinner", "onHit");
  a.addToGroup("LeftWall", "walls");
  a.attachScript("LeftWall/Spinner", null);
  same("edits");

  a.undo();
  a.undo();
  a.undo();
  same("undo");
  a.redo();
  same("redo");
  a.deleteNode("LeftWall2");
  same("delete clears redo");
  a.addToGroup("LeftWall", "walls");
  a.removeFromGroup("LeftWall", "walls");
  a.disconnectSignal("Coin", "bodyEntered", "LeftWall/Spinner", "onHit");
  same("remove");
  while (a.stack.canUndo()) a.undo();
  same("undo all");
  expect(b.serialize().nodes.map((n) => n.name)).toEqual(["Level"]);
});

test("an op that doesn't fit the mirror's history fails with an out-of-sync error", () => {
  const a = makeSession();
  a.newScene("Node2D", "Level");
  const b = makeSession();
  b.openScene(null, a.serialize());
  expect(() => b.applyEditOp({ type: "undo" })).toThrow(
    /Nothing to undo: this session's undo history is out of sync/,
  );
  a.addNode(".", "Node2D", "N");
  let op: EditOp | null = null;
  a.onEditOp((o) => (op = o));
  a.setProp("N", "rotation", 1);
  // b never saw the add, so it has no node to set.
  expect(() => b.applyEditOp({ ...op!, merged: false } as EditOp)).toThrow();
});
