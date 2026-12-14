import { describe, expect, test } from "vitest";
import { Color, ColorRect, Node2D, SceneTree, Vector2, ease, TRANSITIONS, EASES } from "../index";

function setup() {
  const tree = new SceneTree();
  const main = new Node2D("Main");
  tree.changeSceneToNode(main);
  const box = new ColorRect();
  main.addChild(box);
  return { tree, main, box };
}
const round = (v: number) => Math.round(v * 1000) / 1000 + 0;

describe("Tween", () => {
  test("tweens a Vector2 prop in steps of 1/60 s, starting the next frame", () => {
    const { tree, box } = setup();
    const pos = box.position;
    box.createTween().tweenProperty(box, "position", new Vector2(60, 0), 1);
    expect(tree.getProcessedTweens()).toHaveLength(1);
    tree.step(30);
    expect(round(box.position.x)).toBe(30);
    expect(box.position).toBe(pos); // updated in place, no new Vector2 per frame
    tree.step(30);
    expect(box.position.toArray()).toEqual([60, 0]);
    expect(tree.getProcessedTweens()).toHaveLength(0);
  });

  test("sequence, parallel, sub-properties, relative, callbacks, signals", () => {
    const { tree, box } = setup();
    const log: string[] = [];
    const t = box.createTween();
    t.tweenProperty(box, "position:x", 10, 0.5);
    t.parallel().tweenProperty(box, "modulate:a", 0, 0.5);
    t.tweenInterval(0.25);
    t.tweenCallback(() => log.push(`callback at x=${box.position.x}`));
    t.tweenProperty(box, "position", new Vector2(5, 5), 0.25).asRelative();
    t.stepFinished.connect((i) => log.push(`step ${i}`));
    t.finished.connect(() => log.push("finished"));
    tree.step(30);
    expect([box.position.x, box.modulate.a]).toEqual([10, 0]);
    tree.step(30);
    expect(box.position.toArray()).toEqual([15, 5]);
    expect(log).toEqual(["step 0", "step 1", "callback at x=10", "step 2", "step 3", "finished"]);
    expect(t.isValid()).toBe(false);
  });

  test("easing, loops, from(), methods and speed", () => {
    const { tree, box } = setup();
    const t = box.createTween().setLoops(2);
    t.tweenProperty(box, "rotation", 1, 0.5).from(0).setTrans("quad").setEase("in");
    tree.step(15);
    expect(round(box.rotation)).toBe(0.25); // quad in at t = 0.5
    let loops = 0;
    t.loopFinished.connect(() => loops++);
    tree.step(30);
    expect([loops, round(box.rotation)]).toEqual([1, 0.25]);
    tree.step(15);
    expect([loops, box.rotation, t.isValid()]).toEqual([2, 1, false]);

    const values: number[] = [];
    box
      .createTween()
      .setSpeedScale(2)
      .tweenMethod((v: number) => values.push(round(v)), 0, 10, 1);
    tree.step(30);
    expect(values.at(-1)).toBe(10);
    expect(values).toHaveLength(30);
  });

  test("bound tweens stop when the node is freed and pause with it", () => {
    const { tree, main, box } = setup();
    const t = box.createTween();
    t.tweenProperty(box, "position:x", 100, 1);
    tree.step(6);
    box.processMode = "pausable";
    tree.paused = true;
    tree.step(30);
    expect(round(box.position.x)).toBe(10);
    tree.paused = false;
    box.queueFree();
    tree.step(1);
    tree.step(1);
    expect(t.isValid()).toBe(false);
    expect(tree.getProcessedTweens()).toHaveLength(0);
    expect(main.getChildCount()).toBe(0);
  });

  test("a bound node taken out of the tree pauses its tweens until it's added back", () => {
    const { tree, main, box } = setup();
    const t = box.createTween();
    t.tweenProperty(box, "position:x", 60, 1);
    tree.step(30);
    main.removeChild(box);
    tree.step(30);
    expect(t.isValid()).toBe(true);
    expect(round(box.position.x)).toBe(30);
    main.addChild(box);
    tree.step(30);
    expect(box.position.x).toBe(60);
    expect(t.isValid()).toBe(false);
  });

  test("physics process mode, Color values, kill and stop", () => {
    const { tree, box } = setup();
    const t = box.createTween().setProcessMode("physics");
    t.tweenProperty(box, "color", Color.fromHex("#000000"), 0.5);
    tree.step(15);
    expect(round(box.color.r)).toBe(0.5);
    t.kill();
    tree.step(15);
    expect(round(box.color.r)).toBe(0.5);
  });

  test("errors say what's wrong and what to do", () => {
    const { tree, box } = setup();
    const t = box.createTween();
    expect(() => t.tweenProperty(box, "positon", new Vector2(1, 1), 1)).toThrow(
      /no property "positon"\. Did you mean "position"\?/,
    );
    expect(() => t.tweenProperty(box, "position", 5, 1)).toThrow(
      /holds a Vector2, so the final value must be one too/,
    );
    expect(() => t.tweenProperty(box, "name", "x" as never, 1)).toThrow(/isn't a number, Vector2 or Color/);
    expect(() => t.setTrans("sin" as never)).toThrow(/Did you mean "sine"\?/);
    expect(() => new Node2D().createTween()).toThrow(/isn't in the scene tree yet/);
    // An empty tween logs an error instead of running forever.
    tree.step(1);
    expect(
      tree.logger
        .getEntries(0, "error")
        .map((e) => e.message)
        .join("\n"),
    ).toMatch(/nothing to animate/);
    // A forever loop that takes no time is stopped.
    box
      .createTween()
      .setLoops()
      .tweenCallback(() => {});
    tree.step(1);
    expect(
      tree.logger
        .getEntries(0, "error")
        .map((e) => e.message)
        .join("\n"),
    ).toMatch(/finished a whole loop in no time/);
    expect(tree.getProcessedTweens()).toHaveLength(0);
  });

  test("easing curves start at 0 and end at 1", () => {
    for (const tr of TRANSITIONS)
      for (const e of EASES) expect([round(ease(tr, e, 0)), round(ease(tr, e, 1))]).toEqual([0, 1]);
  });
});
