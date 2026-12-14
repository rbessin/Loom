import { describe, expect, test } from "vitest";
import {
  Button,
  Camera2D,
  CanvasLayer,
  Input,
  InputEvent,
  Node,
  Node2D,
  NodeRegistry,
  SceneTree,
  Vector2,
  instantiateScene,
  registerBuiltins,
  serializeScene,
  type SceneFile,
} from "../index";

function setup() {
  const tree = new SceneTree({ viewportSize: new Vector2(800, 600) });
  const main = new Node2D("Main");
  tree.changeSceneToNode(main);
  return { tree, main };
}

describe("mouse input", () => {
  test("button state, delayed events and motion relative", () => {
    const { tree, main } = setup();
    const seen: string[] = [];
    let held = false;
    main.input = (e: InputEvent) => {
      seen.push(
        `${e.kind}:${e.pressed ? "down" : "up"}@${e.position?.x},${e.position?.y}${e.relative ? ` rel ${e.relative.x},${e.relative.y}` : ""}`,
      );
    };
    main.process = () => {
      held = Input.isMouseButtonPressed(0);
    };
    tree.input.pushMouseMotion(10, 20);
    tree.input.pushMouseButton(0, true, 10, 20);
    tree.input.pushMouseMotion(30, 20, 1);
    tree.input.pushMouseButton(0, false, 30, 20, 2);
    expect(tree.input.pendingFrames).toBe(3);
    tree.step(1);
    expect(held).toBe(true);
    tree.step(1);
    expect(held).toBe(true);
    tree.step(1);
    expect(held).toBe(false);
    expect(tree.input.pendingFrames).toBe(0);
    expect(seen).toEqual([
      "mouseMotion:up@10,20 rel 10,20",
      "mouseButton:down@10,20",
      "mouseMotion:up@30,20 rel 20,0",
      "mouseButton:up@30,20",
    ]);
  });

  test("getGlobalMousePosition goes through the camera, or the CanvasLayer offset", () => {
    const { tree, main } = setup();
    const cam = new Camera2D();
    cam.position.set(1000, 1000);
    cam.zoom.set(2, 2);
    main.addChild(cam);
    cam.makeCurrent();
    const world = new Node2D("World");
    main.addChild(world);
    const hud = new CanvasLayer();
    hud.offset.set(5, 5);
    main.addChild(hud);
    const ui = new Node2D("Ui");
    ui.position.set(100, 100);
    hud.addChild(ui);
    tree.input.pushMouseMotion(500, 300);
    tree.step(1);
    expect(world.getGlobalMousePosition().toArray()).toEqual([1050, 1000]);
    expect(ui.getGlobalMousePosition().toArray()).toEqual([495, 295]);
    expect(ui.getLocalMousePosition().toArray()).toEqual([395, 195]);
    expect(world.canvasToScreen(new Vector2(1050, 1000)).toArray()).toEqual([500, 300]);
  });
});

describe("Button", () => {
  function withButton(inLayer: boolean) {
    const { tree, main } = setup();
    const b = new Button();
    b.position.set(200, 100);
    b.size.set(100, 40);
    if (inLayer) {
      const hud = new CanvasLayer();
      main.addChild(hud);
      hud.addChild(b);
    } else main.addChild(b);
    const log: string[] = [];
    for (const s of ["pressed", "buttonDown", "buttonUp", "mouseEntered", "mouseExited"] as const)
      b[s].connect(() => log.push(s));
    return { tree, main, b, log };
  }
  const click = (tree: SceneTree, x: number, y: number) => {
    tree.input.pushMouseMotion(x, y);
    tree.input.pushMouseButton(0, true, x, y);
    tree.input.pushMouseButton(0, false, x, y, 1);
    tree.step(2);
  };

  test("a click inside emits buttonDown, buttonUp and pressed; outside does nothing", () => {
    const { tree, b, log } = withButton(true);
    click(tree, 220, 110);
    expect(log).toEqual(["mouseEntered", "buttonDown", "buttonUp", "pressed"]);
    expect(b.isHovered()).toBe(true);
    log.length = 0;
    click(tree, 400, 400);
    expect(log).toEqual(["mouseExited"]);
  });

  test("hiding a held button cancels the press", () => {
    const { tree, b, log } = withButton(false);
    tree.input.pushMouseButton(0, true, 200, 100);
    tree.step(1);
    expect(b.isPressed()).toBe(true);
    b.visible = false;
    tree.input.pushMouseButton(0, false, 200, 100);
    tree.step(1);
    expect(b.isPressed()).toBe(false);
    b.visible = true;
    log.length = 0;
    tree.input.pushMouseMotion(200, 101);
    tree.step(1);
    expect(log).toEqual(["mouseEntered"]);
    expect(b.isPressed()).toBe(false);
  });

  test("releasing outside cancels, disabled ignores, and handled presses don't reach unhandledInput", () => {
    const { tree, main, b, log } = withButton(false);
    let unhandled = 0;
    main.unhandledInput = (e) => {
      if (e.kind === "mouseButton") unhandled++;
    };
    tree.input.pushMouseButton(0, true, 200, 100);
    tree.input.pushMouseMotion(500, 500, 1);
    tree.input.pushMouseButton(0, false, 500, 500, 2);
    tree.step(3);
    expect(log).toEqual(["mouseEntered", "buttonDown", "mouseExited", "buttonUp"]);
    expect(unhandled).toBe(0);
    log.length = 0;
    b.disabled = true;
    click(tree, 200, 100);
    expect(log).toEqual([]);
    expect(unhandled).toBe(2);
  });

  test("the topmost button gets the click: CanvasLayer over world, later sibling over earlier", () => {
    const { tree, main } = setup();
    const order: string[] = [];
    const make = (name: string, parent: Node) => {
      const b = new Button(name);
      b.position.set(100, 100);
      b.pressed.connect(() => order.push(name));
      parent.addChild(b);
    };
    make("World", main);
    const hud = new CanvasLayer();
    main.addChild(hud);
    make("Under", hud);
    make("Over", hud);
    click(tree, 100, 100);
    expect(order).toEqual(["Over"]);
  });

  test("serialization round-trip keeps its props", () => {
    const registry = registerBuiltins(new NodeRegistry());
    const ctx = {
      registry,
      editMode: true,
      loadScene: (): SceneFile => {
        throw new Error("none");
      },
    };
    const b = new Button("Start");
    b.text = "Start";
    b.size.set(200, 50);
    b.disabled = true;
    const file = serializeScene(b, ctx);
    expect(file.nodes[0]).toMatchObject({
      type: "Button",
      props: { text: "Start", size: [200, 50], disabled: true },
    });
    const back = instantiateScene(file, ctx).root as Button;
    expect([back.text, back.size.toArray(), back.disabled, back.centered]).toEqual([
      "Start",
      [200, 50],
      true,
      true,
    ]);
    expect(registry.info("Button").signals).toEqual(
      expect.arrayContaining(["pressed", "buttonDown", "buttonUp"]),
    );
  });
});
