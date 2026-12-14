import { describe, expect, test } from "vitest";
import { Color, Node2D, SceneTree, UserStorage, Vector2, deleteData, hasData, listData, loadData, saveData } from "../index";

/** Runs fn inside a running tree's ready(), where scripts call saveData. */
function inGame(storage: UserStorage, fn: () => void): void {
  class Probe extends Node2D {
    override ready() {
      fn();
    }
  }
  const tree = new SceneTree({ storage });
  tree.changeSceneToNode(new Probe());
  tree.step(1);
}

describe("user storage", () => {
  test("saveData / loadData round-trip plain data through user:// files", () => {
    const storage = new UserStorage();
    inGame(storage, () => {
      expect(loadData("user://save.json")).toBeNull();
      saveData("user://save.json", { level: 3, coins: [1, 2], name: "Ana", done: false, best: null });
      saveData("user://slots/2.json", [1]);
      expect(hasData("user://save.json")).toBe(true);
      expect(listData()).toEqual(["user://save.json", "user://slots/2.json"]);
    });
    // A later game on the same storage (stop, play) sees it.
    inGame(storage, () => {
      expect(loadData<{ level: number }>("user://save.json")!.level).toBe(3);
      expect(deleteData("user://slots/2.json")).toBe(true);
      expect(deleteData("user://slots/2.json")).toBe(false);
    });
    expect(storage.list()).toEqual(["user://save.json"]);
  });

  test("errors say what can't be saved and what to do instead", () => {
    const storage = new UserStorage();
    const err = (fn: () => void) => {
      let msg = "";
      inGame(storage, () => {
        try {
          fn();
        } catch (e) {
          msg = (e as Error).message;
        }
      });
      return msg;
    };
    expect(err(() => saveData("user://s.json", { player: { pos: new Vector2(1, 2) } }))).toBe(
      "user://s.json.player.pos is a Vector2; save [v.x, v.y] and rebuild it with new Vector2(x, y) after loading.",
    );
    expect(err(() => saveData("user://s.json", { tint: new Color() }))).toContain("is a Color; save color.toHex()");
    expect(err(() => saveData("user://s.json", { seen: new Set([1]) }))).toContain("user://s.json.seen is a Set; saves hold plain data");
    expect(err(() => saveData("user://s.json", [1, NaN]))).toBe("user://s.json[1] is NaN; saves can only hold finite numbers.");
    expect(err(() => saveData("save.json", 1))).toContain('"save.json" isn\'t a user:// path. Saves live under user://');
    expect(err(() => saveData("user://../x.json", 1))).toContain("isn't a user:// path");
    expect(storage.list()).toEqual([]);
    expect(() => saveData("user://s.json", 1)).toThrow("saveData() can only be called from a running game's script");
    storage.write("user://bad.json", "{oops");
    expect(err(() => loadData("user://bad.json"))).toContain("user://bad.json isn't valid JSON");
  });

  test("attachKeyValue loads from and writes back to a localStorage-like store", () => {
    const data = new Map<string, string>([
      ["loom:user:Game:user://save.json", '{"level":2}'],
      ["other", "x"],
    ]);
    const store = {
      get length() {
        return data.size;
      },
      key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
    const storage = new UserStorage();
    const stop = storage.attachKeyValue(store, "loom:user:Game:");
    expect(storage.read("user://save.json")).toBe('{"level":2}');
    storage.write("user://opts.json", "{}");
    storage.remove("user://save.json");
    expect([...data.keys()].sort()).toEqual(["loom:user:Game:user://opts.json", "other"]);
    stop();
    storage.write("user://late.json", "{}");
    expect(data.has("loom:user:Game:user://late.json")).toBe(false);
  });
});
