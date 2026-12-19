import { AnimatedSprite2D, Area2D, Vector2, prop, randfRange } from "@loom/runtime";
import type { Bee } from "./Bee";

/** Drifts around the meadow and chases the bee when it comes close. */
export class Wasp extends Area2D {
  @prop wanderSpeed = 90;
  @prop chaseSpeed = 170;
  @prop chaseRadius = 240;

  private goal = new Vector2();
  private vel = new Vector2();

  override ready() {
    this.pickGoal();
    // Fade in so a new wasp never appears out of nowhere on top of the player.
    this.modulate.a = 0;
    this.monitoring = false;
    const t = this.createTween();
    t.tweenProperty(this, "modulate:a", 1, 0.8);
    t.tweenCallback(() => (this.monitoring = true));
  }

  override physicsProcess(delta: number) {
    const bee = this.getTree().getFirstNodeInGroup<Bee>("bee");
    let speed = this.wanderSpeed;
    let to = this.goal;
    if (bee && bee.globalPosition.distanceTo(this.globalPosition) < this.chaseRadius) {
      to = bee.globalPosition;
      speed = this.chaseSpeed;
    } else if (this.position.distanceTo(this.goal) < 12) {
      this.pickGoal();
    }
    const want = to.sub(this.position).normalized().mul(speed);
    this.vel = this.vel.lerp(want, Math.min(1, delta * 3));
    this.position = this.position.add(this.vel.mul(delta));
    const sprite = this.$<AnimatedSprite2D>("Sprite");
    if (this.vel.x > 5) sprite.flipH = true;
    else if (this.vel.x < -5) sprite.flipH = false;

    // Polled rather than bodyEntered: a wasp that stays on the bee stings again once its grace ends.
    if (bee && this.monitoring && this.overlapsBody(bee) && bee.sting(this.globalPosition)) {
      this.vel = this.position.sub(bee.position).normalized().mul(300);
    }
  }

  private pickGoal() {
    this.goal.set(randfRange(260, 1100), randfRange(120, 600));
  }
}
