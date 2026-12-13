import { Area2D, Node2D, prop } from "@loom/runtime";

/** Gives the player a coin on contact, then disappears. */
export class Coin extends Area2D {
  @prop bobHeight = 4;
  private t = 0;
  private baseY = 0;

  override ready() {
    this.baseY = this.position.y;
    this.bodyEntered.connect(this.onBody);
  }

  override process(delta: number) {
    this.t += delta;
    this.position.y = this.baseY + Math.sin(this.t * 4) * this.bobHeight;
  }

  onBody = (body: Node2D) => {
    if (!body.isInGroup("player")) return;
    (body as unknown as { addCoin(): void }).addCoin();
    this.queueFree();
  };
}
