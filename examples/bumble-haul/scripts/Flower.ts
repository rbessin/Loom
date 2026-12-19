import { Area2D, Color, Sprite2D, Vector2, prop } from "@loom/runtime";
import type { Bee } from "./Bee";

/** Gives the bee one pollen, wilts, and blooms again after regrowTime seconds. */
export class Flower extends Area2D {
  @prop regrowTime = 6;

  hasPollen = true;
  private wait = 0;

  override ready() {
    // Gentle sway, offset per flower so the meadow doesn't move in lockstep.
    const head = this.$<Sprite2D>("Sprite");
    const sway = this.createTween().setLoops();
    sway
      .tweenProperty(head, "rotation", 0.06, 1.1 + (this.position.x % 7) * 0.05)
      .setTrans("sine")
      .setEase("inOut");
    sway
      .tweenProperty(head, "rotation", -0.06, 1.1 + (this.position.y % 5) * 0.05)
      .setTrans("sine")
      .setEase("inOut");
    const glow = this.$<Sprite2D>("Pollen");
    const pulse = this.createTween().setLoops();
    pulse.tweenProperty(glow, "scale", new Vector2(1.25, 1.25), 0.5).setTrans("sine");
    pulse.tweenProperty(glow, "scale", new Vector2(1, 1), 0.5).setTrans("sine");
  }

  override physicsProcess(delta: number) {
    if (!this.hasPollen) {
      this.wait -= delta;
      if (this.wait <= 0) this.bloom();
      return;
    }
    for (const body of this.getOverlappingBodies()) {
      if (body.isInGroup("bee") && (body as Bee).addPollen()) {
        this.wilt();
        return;
      }
    }
  }

  private wilt() {
    this.hasPollen = false;
    this.wait = this.regrowTime;
    this.$<Sprite2D>("Pollen").visible = false;
    const t = this.createTween();
    t.tweenProperty(this.$<Sprite2D>("Sprite"), "modulate", Color.fromHex("#8a8a8a"), 0.25);
    t.parallel()
      .tweenProperty(this.$<Sprite2D>("Sprite"), "scale", new Vector2(0.85, 0.85), 0.25)
      .setTrans("back");
  }

  private bloom() {
    this.hasPollen = true;
    const glow = this.$<Sprite2D>("Pollen");
    glow.visible = true;
    const t = this.createTween();
    t.tweenProperty(this.$<Sprite2D>("Sprite"), "modulate", Color.fromHex("#ffffff"), 0.3);
    t.parallel()
      .tweenProperty(this.$<Sprite2D>("Sprite"), "scale", new Vector2(1, 1), 0.4)
      .setTrans("back")
      .setEase("out");
  }
}
