import { CharacterBody2D, prop } from "@loom/runtime";

/** Walks back and forth, turning around at walls and ledges. */
export class Enemy extends CharacterBody2D {
  @prop speed = 80;
  @prop({ enum: ["left", "right"] }) startDirection: "left" | "right" = "left";
  private dir = -1;

  override ready() {
    this.dir = this.startDirection === "left" ? -1 : 1;
    this.addToGroup("enemies");
  }

  override physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += 1500 * delta;
    this.velocity.x = this.dir * this.speed;
    this.moveAndSlide();
    if (this.isOnWall()) this.dir = -this.dir;
  }
}
