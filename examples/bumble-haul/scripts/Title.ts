import { AudioStreamPlayer, Button, Input, Node2D, Vector2 } from "@loom/runtime";

/** Title screen: Start button (or Enter/Space) goes to the meadow. */
export class Title extends Node2D {
  private starting = false;

  override ready() {
    this.$<Button>("Ui/Start").pressed.connect(this.start);
    const bee = this.$<Node2D>("Ui/Bee");
    const bob = this.createTween().setLoops();
    bob
      .tweenProperty(bee, "position:y", bee.position.y - 14, 0.7)
      .setTrans("sine")
      .setEase("inOut");
    bob.tweenProperty(bee, "position:y", bee.position.y, 0.7).setTrans("sine").setEase("inOut");
    const logo = this.$<Node2D>("Ui/Logo");
    logo.scale = new Vector2(0.7, 0.7);
    this.createTween().tweenProperty(logo, "scale", new Vector2(1, 1), 0.6).setTrans("back").setEase("out");
  }

  override process(_delta: number) {
    if (Input.isActionJustPressed("ui_accept")) this.start();
  }

  start = () => {
    if (this.starting) return;
    this.starting = true;
    this.$<AudioStreamPlayer>("Click").play();
    this.getTree().changeSceneToFile("res://scenes/Main.scene.json");
  };
}
