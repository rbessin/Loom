# Saving and loading
<!-- summary: High score and progress in `user://` files with `saveData`/`loadData`; testing with `user_data`. -->
<!-- agent: Saving: saveData("user://save.json", plainData) / loadData<T>(path) (null if none), imported from "@loom/runtime". Plain JSON only (store a Vector2 as [x, y]). Saves survive stop/play; inspect or stage them with user_data. -->
<!-- order: 65 -->

Keep a high score and the player's progress between runs. `saveData(path, data)` writes plain data as JSON to a `user://` file; `loadData(path)` reads it back, or returns `null` the first time.

## Where saves live

`user://` files belong to the game, not the project: they survive stopping the game, restarting the bridge and reloading the page, and they're never exported. With the MCP bridge they're in the project's `.loom/user/` folder. An exported game keeps them in the browser's localStorage, under the game's name.

Saves hold plain data only: numbers, strings, booleans, `null`, arrays and plain objects. Store a `Vector2` as `[v.x, v.y]` and a `Color` as `color.toHex()`, and rebuild them after loading. `saveData` throws and says where if it meets anything else.

## Scripts

```ts
// res://scripts/Progress.ts
import { Node2D, Vector2, loadData, print, saveData } from "@loom/runtime";

interface SaveFile {
  version: 1;
  level: number;
  checkpoint: [number, number];
  highScore: number;
}

/** Loads progress on start and saves it at checkpoints and on a new high score. */
export class Progress extends Node2D {
  level = 1;
  checkpoint = new Vector2(100, 500);
  highScore = 0;
  score = 0;

  ready() {
    const save = loadData<SaveFile>("user://save.json");
    if (save?.version === 1) {
      this.level = save.level;
      this.checkpoint = new Vector2(save.checkpoint[0], save.checkpoint[1]);
      this.highScore = save.highScore;
      print("loaded level", this.level, "high score", this.highScore);
    } else {
      print("no save yet");
    }
  }

  addPoints(n: number) {
    this.score += n;
    if (this.score > this.highScore) {
      this.highScore = this.score;
      this.save();
    }
  }

  reachCheckpoint(at: Vector2, level: number) {
    this.checkpoint = at.clone();
    this.level = level;
    this.save();
  }

  save() {
    const file: SaveFile = {
      version: 1,
      level: this.level,
      checkpoint: [this.checkpoint.x, this.checkpoint.y],
      highScore: this.highScore,
    };
    saveData("user://save.json", file);
  }
}
```

A `version` field lets a later build of the game recognize (and migrate or ignore) old saves.

## Scene

```mcp
new_scene {"path": "res://scenes/Progress.scene.json", "rootName": "Game"}
attach_script {"path": ".", "script": "res://scripts/Progress.ts"}
save_scene {}
```

## Testing it

The `user_data` tool shows and edits the saves, so you can test a first run, a returning player, or a broken save without playing through:

```text
user_data {"action": "clear"}                                  -> start from no save
play {}
step {"frames": 1}                                             -> logs "no save yet"
stop {}
user_data {"action": "write", "path": "user://save.json", "content": "{\"version\": 1, \"level\": 3, \"checkpoint\": [640, 200], \"highScore\": 900}"}
play {}
step {"frames": 1, "watch": [".level", ".highScore"]}           -> 3 and 900
user_data {"action": "read", "path": "user://save.json"}
```

Other helpers: `hasData(path)`, `deleteData(path)` and `listData()` (for save slots such as `user://slots/1.json`). The raw text store is `this.getTree().storage`.
