import {
  AudioStreamPlayer,
  Area2D,
  Button,
  Label,
  Node2D,
  Sprite2D,
  Vector2,
  load,
  prop,
  randfRange,
} from "@loom/runtime";
import type { Bee } from "./Bee";

const WaspScene = load("res://scenes/Wasp.scene.json");

/** Runs a round: honey delivered at the hive, lives, wasp waves, and the win/lose panel. */
export class Main extends Node2D {
  @prop goal = 12;
  @prop lives = 3;
  /** One more wasp joins for every this much honey. */
  @prop honeyPerWasp = 3;

  honey = 0;
  over = false;

  private get bee() {
    return this.$<Bee>("World/Bee");
  }

  override ready() {
    this.bee.pollenChanged.connect(this.onPollen);
    this.bee.stung.connect(this.onStung);
    this.$<Button>("Hud/Panel/Retry").pressed.connect(this.onRetry);
    this.$<Button>("Hud/Panel/Menu").pressed.connect(this.onMenu);
    this.$<Node2D>("Hud/Panel").visible = false;
    this.updateHud();
    this.spawnWasp();
    const hint = this.createTween();
    hint.tweenInterval(7);
    hint.tweenProperty(this.$<Node2D>("Hud/Hint"), "modulate:a", 0, 0.8);
    hint.parallel().tweenProperty(this.$<Node2D>("Hud/HintBg"), "modulate:a", 0, 0.8);
  }

  override physicsProcess(_delta: number) {
    if (this.over) return;
    if (this.bee.pollen > 0 && this.$<Area2D>("World/Hive").overlapsBody(this.bee)) this.deliver();
  }

  private deliver() {
    const n = this.bee.unload();
    this.honey = Math.min(this.goal, this.honey + n);
    this.$<AudioStreamPlayer>("Sfx/Deliver").play();
    this.updateHud();
    this.pop(this.$<Node2D>("Hud/Bar/HoneyIcon"), 1.5);
    this.pop(this.$<Node2D>("World/Hive/Sprite"), 1.15);
    if (this.honey >= this.goal) return this.finish(true);
    const wanted = 1 + Math.floor(this.honey / this.honeyPerWasp);
    while (this.getTree().getNodesInGroup("wasps").length < wanted) this.spawnWasp();
  }

  onPollen = (_count: number) => this.updateHud();

  onStung = () => {
    if (this.over) return;
    this.lives--;
    this.$<AudioStreamPlayer>("Sfx/Hurt").play();
    this.updateHud();
    // Screen shake: jolt the world and ease it back.
    const world = this.$<Node2D>("World");
    world.position = new Vector2(12, -6);
    this.createTween()
      .tweenProperty(world, "position", new Vector2(0, 0), 0.35)
      .setTrans("elastic")
      .setEase("out");
    if (this.lives <= 0) this.finish(false);
  };

  private spawnWasp() {
    const w = WaspScene.instantiate<Area2D>();
    // Enter from the right half, away from the hive on the left.
    w.position = new Vector2(randfRange(700, 1100), randfRange(140, 600));
    this.$<Node2D>("World/Wasps").addChild(w);
  }

  private updateHud() {
    for (let i = 0; i < 3; i++) {
      this.$<Sprite2D>(`Hud/Bar/Heart${i + 1}`).texture =
        i < this.lives
          ? "res://assets/new-platformer-pack/hud_heart.png"
          : "res://assets/new-platformer-pack/hud_heart_empty.png";
      this.$<Sprite2D>(`Hud/Bar/Pollen${i + 1}`).modulate.a = i < this.bee.pollen ? 1 : 0.25;
    }
    this.$<Label>("Hud/Bar/Honey").text = `${this.honey} / ${this.goal}`;
  }

  private pop(node: Node2D, size: number) {
    const base = node.scale.clone();
    node.scale = base.mul(size);
    this.createTween().tweenProperty(node, "scale", base, 0.4).setTrans("back").setEase("out");
  }

  private finish(won: boolean) {
    this.over = true;
    this.bee.processMode = "disabled";
    this.$<Node2D>("World/Wasps").processMode = "disabled";
    this.$<AudioStreamPlayer>(won ? "Sfx/Win" : "Sfx/Lose").play();
    const panel = this.$<Node2D>("Hud/Panel");
    this.$<Label>("Hud/Panel/Title").text = won ? "The hive is full!" : "Stung out!";
    this.$<Label>("Hud/Panel/Detail").text = won
      ? `You hauled ${this.goal} honey with ${this.lives} ${this.lives === 1 ? "life" : "lives"} to spare.`
      : `You hauled ${this.honey} of ${this.goal} honey.`;
    panel.visible = true;
    panel.scale = new Vector2(0.6, 0.6);
    panel.modulate.a = 0;
    const t = this.createTween();
    t.tweenProperty(panel, "scale", new Vector2(1, 1), 0.45).setTrans("back").setEase("out");
    t.parallel().tweenProperty(panel, "modulate:a", 1, 0.25);
  }

  onRetry = () => {
    this.$<AudioStreamPlayer>("Sfx/Click").play();
    this.getTree().reloadCurrentScene();
  };

  onMenu = () => {
    this.$<AudioStreamPlayer>("Sfx/Click").play();
    this.getTree().changeSceneToFile("res://scenes/Title.scene.json");
  };
}
