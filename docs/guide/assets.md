# Art and assets

How images and sounds get into a Loom game, and how agents can check them. Assets are plain files in the project (`res://assets/...`). Nodes reference them by `res://` path.

## The asset library

Loom indexes about 35 free Kenney packs (8,500 images: platformer, top-down, space, puzzle, characters, effects, UI, icons), all CC0: usable in any game, credit optional. Nothing is downloaded until you import it.

```mcp
search_assets {}
search_assets {"query": "player walk", "style": "vector"}
search_assets {"pack": "tiny-dungeon", "limit": 132}
```

No arguments lists the packs with their style and what they're for. A query returns the best matches with an image of numbered thumbnails, so you can choose by looking. Results that are a series (`walk_a`, `walk_b`, or `ship1`, `ship2`) come back as one entry listing every frame. Some pixel packs name their tiles by number (`tile_0042`): browse those by `pack` and pick from the image.

`import_asset` copies files into `res://assets/<pack>/` and credits the pack in `CREDITS.md`. With `name` and `animations` it packs frames into one sheet with a SpriteFrames file (frames are aligned bottom-center so feet don't jump):

```mcp
import_asset {"ids": ["new-platformer-pack:Sprites/Tiles/coin_gold.png"]}
import_asset {"name": "player", "animations": {"walk": {"frames": ["new-platformer-pack:Sprites/Characters/character_beige_walk_a.png", "new-platformer-pack:Sprites/Characters/character_beige_walk_b.png"], "fps": 8}, "idle": ["new-platformer-pack:Sprites/Characters/character_beige_idle.png"]}}
```

Keep a game consistent: one style, and ideally one pack (or packs made to match, like Pixel Platformer and its expansions). The [library art recipe](../recipes/library-art.md) builds a whole screen this way.

Downloads come from a mirror of Kenney's packs on GitHub, pinned to one commit, and are cached in `~/.cache/loom/assets` (`LOOM_ASSET_CACHE` changes it, `LOOM_ASSET_BASE_URL` points at another copy of the mirror). The first import of each file needs internet access; imported files are ordinary project files.

## Images

A `Sprite2D` draws an image:

```mcp
add_node {"parent": ".", "type": "Sprite2D", "name": "Tree", "props": {"texture": "res://assets/tree.png", "position": [300, 400]}}
```

Pixel art: set `"display": {"pixelArt": true}` in `loom.project.json` so images scale without blurring.

## Sprite sheets: SpriteFrames files

Most game art comes as one image holding many frames (a sprite sheet or atlas). A **SpriteFrames file** (`*.frames.json`) says where each frame is and groups frames into animations. Make one with `create_sprite_frames`:

```mcp
create_sprite_frames {"path": "res://assets/hero.frames.json", "image": "res://assets/hero.png", "grid": {"frameSize": [16, 16]}, "animations": {"idle": {"frames": [0, 1], "fps": 4}, "run": {"frames": [4, 5, 6, 7], "fps": 10}, "die": {"frames": [8, 9, 10], "loop": false}}}
```

Ways to cut the image into frames (they can be combined):

- `grid`: uniform cells. `frameSize` is required; `margin` (offset of the first cell) and `spacing` (gap between cells) default to 0. Cells are named `"0"`, `"1"`, ... row by row from the top-left. Kenney's "packed" tilesheets are grids with no spacing; the plain ones usually have `"spacing": [1, 1]`.
- `atlas`: an atlas description next to the image, in Starling/Kenney XML (`<SubTexture name="..." x="..." .../>`) or TexturePacker JSON. Frame names come from it, without `.png`.
- `frames`: named rectangles, `{"jump": [64, 0, 32, 32]}`.

Animations list frames by name or grid index, or take every frame whose name starts with `prefix` (in natural order, so `walk2` comes before `walk10`). `fps` defaults to 8 and `loop` to true.

Always look at the result: `preview_asset` returns an image, so you can check that frames line up.

```mcp
preview_asset {"path": "res://assets/hero.frames.json"}
preview_asset {"path": "res://assets/hero.frames.json", "animation": "run"}
```

The first shows the whole sheet with every frame outlined and lists the frames and animations; the second shows the animation's frames left to right. `preview_asset` also shows plain PNGs, scaled up so small pixel art is readable. It works headless; no browser is needed.

### The file format

`create_sprite_frames` writes a file like this; you can also write or edit it with `write_file` (it's validated on save):

```json
{
  "animations": {
    "run": { "fps": 10, "frames": [4, 5, 6, 7], "loop": true }
  },
  "format": "loom.spriteframes",
  "frames": { "hurt": [96, 0, 16, 20] },
  "grid": { "columns": 4, "frameSize": [16, 16], "rows": 3 },
  "image": "res://assets/hero.png",
  "imageSize": [64, 48],
  "version": 1
}
```

A name in `frames` wins over a grid index with the same name. Unlike Godot's SpriteFrames, all frames of one file come from one image.

## AnimatedSprite2D

Plays animations from a SpriteFrames file:

```mcp
add_node {"parent": "Player", "type": "AnimatedSprite2D", "name": "Sprite", "props": {"spriteFrames": "res://assets/hero.frames.json", "animation": "idle", "autoplay": "idle"}}
```

From a script:

```ts
const sprite = this.$<AnimatedSprite2D>("Sprite");
sprite.play("run");            // keeps going if "run" is already playing
sprite.flipH = this.velocity.x < 0;
sprite.animationFinished.connect(() => sprite.play("idle")); // non-looping animations end here
```

`play(name?, customSpeed?, fromEnd?)`, `playBackwards(name?)`, `pause()`, `stop()`, `isPlaying()`, `speedScale` (negative plays backwards), `frame`, `frameProgress`. Signals: `animationFinished`, `animationLooped`, `animationChanged`, `frameChanged`.

Animations advance in `process`, so a stepped game animates deterministically, headless too: `step(frames, watch: ["Player/Sprite.frame"])` shows it.

## One frame of a sheet on a Sprite2D

A `Sprite2D`'s `texture` can point at a single frame: `"res://assets/tiles.frames.json#12"` (grid cell 12) or `"res://assets/items.frames.json#coin"`. Use it for tiles, props and pickups cut from a shared sheet.

The old way still works: `hframes`/`vframes` split a plain image into a grid and `frame` picks the cell.

## Sound

`AudioStreamPlayer` plays a WAV, OGG or MP3 file (not positional; one sound at a time per player, so give overlapping sounds their own players):

```mcp
add_node {"parent": "Player", "type": "AudioStreamPlayer", "name": "JumpSound", "props": {"stream": "res://assets/jump.wav", "volumeDb": -4}}
add_node {"parent": ".", "type": "AudioStreamPlayer", "name": "Music", "props": {"stream": "res://assets/theme.ogg", "autoplay": true, "loop": true, "volumeDb": -10}}
```

```ts
this.$<AudioStreamPlayer>("JumpSound").play();
```

`play(fromPosition?)` restarts the sound, `stop()`, `playing`, `getPlaybackPosition()`, `getStreamLength()`. `volumeDb` (0 is unchanged, -6 about half as loud), `pitchScale` (speed and pitch), `loop`. `finished` fires when a non-looping sound ends.

Timing is tracked by the engine from each file's length, read from WAV and OGG headers, so `finished` comes on the same frame headless and in the browser. MP3 lengths can't be read that way: an MP3 plays, but never emits `finished`. Prefer OGG or WAV.

Headless runs make no sound, but `step` lists what started: `Sounds played: f12 /Level/Player/JumpSound res://assets/jump.wav`. Use that to check that a sound is wired up. Browsers only allow sound after the player clicks or presses a key in the page.

## Mistakes the tools catch

- A wrong animation or frame name: `set_prop` and `add_node` add a `Warning:` line with the closest name and the list of names. In a running game the error goes to `get_logs` once, with the node's path.
- `play()` on a sound file that isn't in the project logs an error with the closest file name.
- A `.frames.json` that doesn't parse or points at frames that don't exist: `write_file` refuses it and says what's wrong.
