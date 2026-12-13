import { Area2D, CharacterBody2D, Input, Node2D, prop, signal } from "@loom/runtime";

/** Run and jump. Emits died when touching an enemy and coinCollected when picking up a coin. */
export class Player extends CharacterBody2D {
  @prop speed = 240;
  @prop({ min: 0 }) jumpVelocity = 620;
  @prop gravity = 1500;

  coins = 0;
  died = signal<[cause: string]>();
  coinCollected = signal<[total: number]>();

  override ready() {
    this.$<Area2D>("Hitbox").bodyEntered.connect(this.onHit);
  }

  override physicsProcess(delta: number) {
    if (!this.isOnFloor()) this.velocity.y += this.gravity * delta;
    if (Input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -this.jumpVelocity;
    // Short hop when jump is released early.
    if (Input.isActionJustReleased("jump") && this.velocity.y < 0) this.velocity.y *= 0.5;
    this.velocity.x = Input.getAxis("move_left", "move_right") * this.speed;
    this.moveAndSlide();
  }

  addCoin() {
    this.coins++;
    this.coinCollected.emit(this.coins);
  }

  onHit = (body: Node2D) => {
    if (body.isInGroup("enemies")) this.died.emit("enemy");
  };
}
