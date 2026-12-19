import {
  AnimatedSprite2D,
  AudioStreamPlayer,
  CharacterBody2D,
  Input,
  Vector2,
  prop,
  signal,
} from "@loom/runtime";

/** The player: a bumblebee that flies in eight directions and carries up to maxPollen pollen. */
export class Bee extends CharacterBody2D {
  @prop speed = 320;
  @prop acceleration = 1800;
  @prop maxPollen = 3;
  /** Seconds of invulnerability after a sting. */
  @prop graceTime = 1.5;

  pollen = 0;
  grace = 0;
  pollenChanged = signal<[count: number]>();
  stung = signal<[]>();

  private target = new Vector2();

  override physicsProcess(delta: number) {
    const dir = Input.getVector("move_left", "move_right", "move_up", "move_down");
    this.target.set(dir.x * this.speed, dir.y * this.speed);
    this.velocity = this.velocity.moveToward(this.target, this.acceleration * delta);
    this.moveAndSlide();

    // Stay inside the meadow (below the HUD bar).
    this.position.x = Math.min(1120, Math.max(32, this.position.x));
    this.position.y = Math.min(620, Math.max(96, this.position.y));

    const sprite = this.$<AnimatedSprite2D>("Sprite");
    if (this.velocity.x > 20) sprite.flipH = true;
    else if (this.velocity.x < -20) sprite.flipH = false;
    sprite.rotation = (this.velocity.x / this.speed) * 0.12;
    sprite.speedScale = 1 + this.velocity.length() / this.speed;

    if (this.grace > 0) {
      this.grace -= delta;
      sprite.visible = this.grace <= 0 || Math.floor(this.grace * 12) % 2 === 0;
    }
  }

  isFull(): boolean {
    return this.pollen >= this.maxPollen;
  }

  /** Called by a flower. Returns false when the bee can't carry more. */
  addPollen(): boolean {
    if (this.isFull()) return false;
    this.pollen++;
    this.$<AudioStreamPlayer>(this.isFull() ? "FullSound" : "PollenSound").play();
    this.pollenChanged.emit(this.pollen);
    return true;
  }

  /** Called by the hive: hands over everything carried. */
  unload(): number {
    const n = this.pollen;
    if (n > 0) {
      this.pollen = 0;
      this.pollenChanged.emit(0);
    }
    return n;
  }

  /** Called by a wasp at `from`. Drops the pollen, knocks the bee away and starts the grace period. */
  sting(from: Vector2): boolean {
    if (this.grace > 0) return false;
    this.grace = this.graceTime;
    this.pollen = 0;
    this.pollenChanged.emit(0);
    this.velocity = this.globalPosition
      .sub(from)
      .normalized()
      .mul(this.speed * 1.6);
    this.stung.emit();
    return true;
  }
}
