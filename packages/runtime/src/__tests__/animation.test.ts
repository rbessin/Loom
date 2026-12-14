import { describe, expect, test } from "vitest";
import {
  AnimatedSprite2D,
  instantiateScene,
  NodeRegistry,
  parseSpriteFrames,
  registerBuiltins,
  ResourceLibrary,
  SceneTree,
  serializeScene,
  splitFrameRef,
  type SceneFile,
} from "../index";

const HERO = {
  format: "loom.spriteframes",
  version: 1,
  image: "res://assets/hero.png",
  grid: { frameSize: [16, 16], columns: 4, rows: 2, margin: [1, 1], spacing: [2, 2] },
  frames: { hurt: [100, 0, 16, 20] },
  animations: {
    idle: { frames: [0, 1], fps: 2, loop: true },
    run: { frames: [4, 5, 6, 7], fps: 10, loop: true },
    attack: { frames: ["2", "3", "hurt"], fps: 6, loop: false },
  },
};

function makeTree(edit = false): { tree: SceneTree; registry: NodeRegistry } {
  const resources = new ResourceLibrary();
  resources.setSpriteFrames("res://assets/hero.frames.json", HERO);
  return { tree: new SceneTree({ resources, editMode: edit }), registry: registerBuiltins(new NodeRegistry()) };
}

function addSprite(tree: SceneTree, props: Partial<AnimatedSprite2D> = {}): AnimatedSprite2D {
  const s = new AnimatedSprite2D("Hero");
  s.spriteFrames = "res://assets/hero.frames.json";
  s.animation = "idle";
  Object.assign(s, props);
  tree.changeSceneToNode(s);
  return s;
}

describe("SpriteFrames files", () => {
  test("grid cells are named by index and named frames win", () => {
    const sf = parseSpriteFrames(HERO, "res://assets/hero.frames.json");
    expect(sf.getFrameRect("0")).toEqual([1, 1, 16, 16]);
    expect(sf.getFrameRect("5")).toEqual([1 + 18, 1 + 18, 16, 16]);
    expect(sf.getFrameRect("hurt")).toEqual([100, 0, 16, 20]);
    expect(sf.frameNames).toHaveLength(9);
    expect(sf.getAnimation("attack").frames).toEqual(["2", "3", "hurt"]);
  });

  test("errors name what is wrong and what exists", () => {
    const sf = parseSpriteFrames(HERO, "res://h.frames.json");
    expect(() => sf.getAnimation("runn")).toThrow(/no animation "runn". Did you mean "run"\? Animations: idle, run, attack/);
    expect(() => sf.getFrameRect("hrt")).toThrow(/Did you mean "hurt"/);
    expect(() => parseSpriteFrames({ ...HERO, animations: { a: { frames: [99], fps: 5, loop: true } } }, "res://h.frames.json")).toThrow(
      /animation "a" uses frame "99", which isn't in the file/,
    );
    expect(() => parseSpriteFrames({ ...HERO, grid: undefined, frames: undefined }, "res://h.frames.json")).toThrow(/needs "grid" or "frames"/);
    expect(() => parseSpriteFrames({ ...HERO, animations: { a: { frames: [0], fps: 0, loop: true } } }, "res://h.frames.json")).toThrow(/"fps" must be a number > 0/);
    expect(() => new ResourceLibrary().getSpriteFrames("res://x.frames.json")).toThrow(/isn't loaded.*create_sprite_frames/);
  });

  test("frame references split into file and frame", () => {
    expect(splitFrameRef("res://a.frames.json#walk_0")).toEqual({ path: "res://a.frames.json", frame: "walk_0" });
    expect(splitFrameRef("res://a.png")).toEqual({ path: "res://a.png", frame: null });
  });
});

describe("AnimatedSprite2D", () => {
  test("autoplay starts on ready and loops at fps", () => {
    const { tree } = makeTree();
    const s = addSprite(tree, { autoplay: "run", animation: "idle" });
    let looped = 0;
    let changed = 0;
    s.animationLooped.connect(() => looped++);
    s.frameChanged.connect(() => changed++);
    expect(s.isPlaying()).toBe(true);
    expect(s.animation).toBe("run");
    // 10 fps at 60 Hz: one frame every 6 ticks.
    tree.step(6);
    expect(s.frame).toBe(1);
    tree.step(18);
    expect(s.frame).toBe(0);
    expect(looped).toBe(1);
    expect(changed).toBe(4);
    expect(s.getFrameTexture()).toBe("res://assets/hero.frames.json#4");
  });

  test("a non-looping animation stops on its last frame and emits animationFinished", () => {
    const { tree } = makeTree();
    const s = addSprite(tree);
    let finished = 0;
    s.animationFinished.connect(() => finished++);
    s.play("attack");
    tree.step(60);
    expect(finished).toBe(1);
    expect(s.isPlaying()).toBe(false);
    expect(s.frame).toBe(2);
    expect(s.getFrameTexture()).toBe("res://assets/hero.frames.json#hurt");
  });

  test("playBackwards, pause, stop and changing animation", () => {
    const { tree } = makeTree();
    const s = addSprite(tree);
    s.playBackwards("run");
    expect(s.frame).toBe(3);
    tree.step(6);
    expect(s.frame).toBe(2);
    s.pause();
    tree.step(30);
    expect(s.frame).toBe(2);
    s.play();
    let changed = 0;
    s.animationChanged.connect(() => changed++);
    s.animation = "idle";
    tree.step(1);
    expect(changed).toBe(1);
    expect(s.frame).toBe(0);
    s.stop();
    expect(s.isPlaying()).toBe(false);
    expect(s.frame).toBe(0);
  });

  test("a missing animation is logged once with the closest name", () => {
    const { tree } = makeTree();
    const s = addSprite(tree);
    s.play("rnu");
    tree.step(10);
    const errors = tree.logger.getEntries(0, "error");
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toMatch(/no animation "rnu". Did you mean "run"\?/);
    expect(errors[0]!.source).toBe("/Hero");
  });

  test("speedScale and stepping are deterministic", () => {
    const run = () => {
      const { tree } = makeTree();
      const s = addSprite(tree, { autoplay: "run", speedScale: 1.7 });
      const seen: number[] = [];
      s.frameChanged.connect(() => seen.push(s.frame));
      tree.step(123);
      return seen;
    };
    expect(run()).toEqual(run());
    expect(run().length).toBe(Math.floor((123 / 60) * 10 * 1.7));
  });

  test("props round-trip through a scene file and nothing plays in edit mode", () => {
    const { tree, registry } = makeTree(true);
    const file: SceneFile = {
      format: "loom.scene",
      version: 1,
      nodes: [
        {
          id: "aaaaaaaa",
          name: "Hero",
          type: "AnimatedSprite2D",
          props: { spriteFrames: "res://assets/hero.frames.json", animation: "run", autoplay: "run", frame: 2, speedScale: 0.5, flipH: true },
        },
      ],
      connections: [],
    };
    const ctx = { registry, editMode: true, loadScene: () => file };
    const { root } = instantiateScene(file, ctx);
    tree.changeSceneToNode(root);
    tree.advance(1);
    const s = root as AnimatedSprite2D;
    expect(s.frame).toBe(2);
    expect(s.isPlaying()).toBe(false);
    expect(serializeScene(root, ctx).nodes[0]!.props).toEqual(file.nodes[0]!.props);
    expect(registry.info("AnimatedSprite2D").signals).toEqual(expect.arrayContaining(["animationFinished", "animationLooped", "animationChanged", "frameChanged"]));
  });
});
