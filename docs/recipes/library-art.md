# Art from the asset library
<!-- summary: `search_assets` and `import_asset`: an animated player and enemy, tiles, a coin and a background from Kenney's CC0 packs. -->
<!-- order: 60 -->

Loom ships an index of free Kenney packs (CC0: use them in any game, no credit required). An agent can find art with `search_assets`, look at numbered thumbnails, and copy what it picks into the project with `import_asset`. This recipe builds a small platformer screen with an animated player, an animated enemy, tiles, a coin and a background, all from the library.

## Find the art

```mcp
search_assets {}
search_assets {"query": "character walk", "pack": "new-platformer-pack"}
search_assets {"query": "grass horizontal", "pack": "new-platformer-pack"}
```

The first call lists the packs with their style (`pixel` or `vector`). Pick one style for the whole game. The others return the matching files, best first, with an image of numbered thumbnails. A result like `character_beige_walk_a.png + 1 more in its series` is an animation: its frames are listed.

## Import it

Animation frames are packed into one sheet with a SpriteFrames file (`.frames.json`), ready for `AnimatedSprite2D`. Single images are copied as they are. Everything lands in `res://assets/<pack>/`, and the pack is credited in `CREDITS.md`.

```mcp
import_asset {"name": "player", "animations": {"idle": ["new-platformer-pack:Sprites/Characters/character_beige_idle.png"], "walk": {"frames": ["new-platformer-pack:Sprites/Characters/character_beige_walk_a.png", "new-platformer-pack:Sprites/Characters/character_beige_walk_b.png"], "fps": 8}, "jump": ["new-platformer-pack:Sprites/Characters/character_beige_jump.png"]}}
import_asset {"name": "slime", "animations": {"walk": {"frames": ["new-platformer-pack:Sprites/Enemies/slime_normal_walk_a.png", "new-platformer-pack:Sprites/Enemies/slime_normal_walk_b.png"], "fps": 4}}}
import_asset {"ids": ["new-platformer-pack:Sprites/Tiles/terrain_grass_horizontal_left.png", "new-platformer-pack:Sprites/Tiles/terrain_grass_horizontal_middle.png", "new-platformer-pack:Sprites/Tiles/terrain_grass_horizontal_right.png", "new-platformer-pack:Sprites/Tiles/coin_gold.png", "new-platformer-pack:Sprites/Backgrounds/background_color_hills.png"]}
preview_asset {"path": "res://assets/new-platformer-pack/player.frames.json", "animation": "walk"}
```

Check the preview before building with it: it shows the frames in play order.

## The player script

The player picks its animation from its movement and faces where it walks:

```ts
// res://scripts/Player.ts
import { AnimatedSprite2D, CharacterBody2D, Input, prop } from "@loom/runtime";

export class Player extends CharacterBody2D {
  @prop speed = 300;
  @prop jumpVelocity = 750;
  @prop gravity = 1800;

  physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();

    const sprite = this.$<AnimatedSprite2D>("Sprite");
    if (this.velocity.x !== 0) sprite.flipH = this.velocity.x < 0;
    sprite.play(!this.isOnFloor() ? "jump" : this.velocity.x !== 0 ? "walk" : "idle");
  }
}
```

`play()` with the animation that's already playing keeps it going, so calling it every frame is fine.

## The scene

The ground is a static body with one collision shape and a row of 64x64 tiles drawn at 2x. The character art is 128x128 with empty space around the figure, so its collision shape is smaller than the image and the sprite is nudged up to stand on it.

```mcp
new_scene {"path": "res://scenes/Main.scene.json", "rootName": "Level", "main": true}
add_node {"parent": ".", "type": "Sprite2D", "name": "Background", "props": {"texture": "res://assets/new-platformer-pack/background_color_hills.png", "position": [576, 324], "scale": [4.5, 4.5], "zIndex": -10}}
add_node {"parent": ".", "type": "StaticBody2D", "name": "Ground", "props": {"position": [576, 584]}, "children": [
  {"type": "CollisionShape2D", "props": {"size": [1152, 128]}},
  {"type": "Sprite2D", "name": "T0", "props": {"texture": "res://assets/new-platformer-pack/terrain_grass_horizontal_left.png", "position": [-512, 0], "scale": [2, 2]}},
  {"type": "Sprite2D", "name": "T1", "props": {"texture": "res://assets/new-platformer-pack/terrain_grass_horizontal_middle.png", "position": [-384, 0], "scale": [2, 2]}},
  {"type": "Sprite2D", "name": "T2", "props": {"texture": "res://assets/new-platformer-pack/terrain_grass_horizontal_middle.png", "position": [-256, 0], "scale": [2, 2]}},
  {"type": "Sprite2D", "name": "T3", "props": {"texture": "res://assets/new-platformer-pack/terrain_grass_horizontal_middle.png", "position": [-128, 0], "scale": [2, 2]}},
  {"type": "Sprite2D", "name": "T4", "props": {"texture": "res://assets/new-platformer-pack/terrain_grass_horizontal_middle.png", "position": [0, 0], "scale": [2, 2]}},
  {"type": "Sprite2D", "name": "T5", "props": {"texture": "res://assets/new-platformer-pack/terrain_grass_horizontal_middle.png", "position": [128, 0], "scale": [2, 2]}},
  {"type": "Sprite2D", "name": "T6", "props": {"texture": "res://assets/new-platformer-pack/terrain_grass_horizontal_middle.png", "position": [256, 0], "scale": [2, 2]}},
  {"type": "Sprite2D", "name": "T7", "props": {"texture": "res://assets/new-platformer-pack/terrain_grass_horizontal_middle.png", "position": [384, 0], "scale": [2, 2]}},
  {"type": "Sprite2D", "name": "T8", "props": {"texture": "res://assets/new-platformer-pack/terrain_grass_horizontal_right.png", "position": [512, 0], "scale": [2, 2]}}
]}
add_node {"parent": ".", "type": "CharacterBody2D", "name": "Player", "script": "res://scripts/Player.ts", "props": {"position": [200, 400]}, "children": [
  {"type": "CollisionShape2D", "props": {"size": [56, 84]}},
  {"type": "AnimatedSprite2D", "name": "Sprite", "props": {"spriteFrames": "res://assets/new-platformer-pack/player.frames.json", "animation": "idle", "offset": [0, -16]}}
]}
add_node {"parent": ".", "type": "AnimatedSprite2D", "name": "Slime", "props": {"spriteFrames": "res://assets/new-platformer-pack/slime.frames.json", "animation": "walk", "autoplay": "walk", "position": [800, 488]}}
add_node {"parent": ".", "type": "Sprite2D", "name": "Coin", "props": {"texture": "res://assets/new-platformer-pack/coin_gold.png", "position": [600, 380]}}
save_scene {}
```

## Test it

```mcp
play {}
step {"frames": 30, "watch": ["Player.isOnFloor", "Player/Sprite.animation"]}
send_input {"action": "move_left"}
step {"frames": 10, "watch": ["Player/Sprite.animation", "Player/Sprite.flipH", "Slime.frame"]}
```

The player lands and idles, then walks left with its sprite flipped while the slime animates on its own. `screenshot` (with the editor or player open) shows the art in place.

To keep art consistent, take the player, enemies, tiles and items from one pack, or packs of the same style and size. Most Kenney vector packs are drawn for 64x64 tiles; pixel packs come in 8, 16 and 18 px tiles, so set `"pixelArt": true` under `display` in `loom.project.json` and scale them up by a whole number.
