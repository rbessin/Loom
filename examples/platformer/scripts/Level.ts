import { Label, Node2D, Vector2, print, prop } from "@loom/runtime";
import type { Player } from "./Player";

/** Keeps score and respawns the player. */
export class Level extends Node2D {
  @prop spawn = new Vector2(120, 500);
  deaths = 0;

  onCoinCollected(total: number) {
    this.$<Label>("Hud/Score").text = `Coins: ${total}   Deaths: ${this.deaths}`;
    print("coins", total);
  }

  onPlayerDied(cause: string) {
    this.deaths++;
    const player = this.$<Player>("Player");
    player.globalPosition = this.spawn.clone();
    player.velocity.set(0, 0);
    this.$<Label>("Hud/Score").text = `Coins: ${player.coins}   Deaths: ${this.deaths}`;
    print("player died:", cause);
  }
}
