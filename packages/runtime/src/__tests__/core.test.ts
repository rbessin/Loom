import { describe, expect, test } from "vitest";
import { CanvasLayer, Label, Node, Node2D, SceneTree, Vector2, signal, prop, defaultRegistry, LoomError, Timer, InputMap, InputState } from "../index";

function tree(opts: ConstructorParameters<typeof SceneTree>[0] = {}) {
  return new SceneTree(opts);
}

class Recorder extends Node {
  static log: string[] = [];
  override enterTree() {
    Recorder.log.push(`enter:${this.name}`);
  }
  override ready() {
    Recorder.log.push(`ready:${this.name}`);
  }
  override exitTree() {
    Recorder.log.push(`exit:${this.name}`);
  }
}

describe("lifecycle", () => {
  test("enterTree top-down, ready bottom-up, exitTree bottom-up", () => {
    Recorder.log = [];
    const t = tree();
    const a = new Recorder("A");
    const b = new Recorder("B");
    const c = new Recorder("C");
    a.addChild(b);
    b.addChild(c);
    t.changeSceneToNode(a);
    expect(Recorder.log).toEqual(["enter:A", "enter:B", "enter:C", "ready:C", "ready:B", "ready:A"]);
    Recorder.log = [];
    t.root.removeChild(a);
    expect(Recorder.log).toEqual(["exit:C", "exit:B", "exit:A"]);
  });

  test("ready runs once unless requested again", () => {
    Recorder.log = [];
    const t = tree();
    const a = new Recorder("A");
    t.root.addChild(a);
    t.root.removeChild(a);
    t.root.addChild(a);
    expect(Recorder.log.filter((l) => l.startsWith("ready"))).toEqual(["ready:A"]);
    a.requestReady();
    t.root.removeChild(a);
    t.root.addChild(a);
    expect(Recorder.log.filter((l) => l.startsWith("ready"))).toEqual(["ready:A", "ready:A"]);
  });

  test("queueFree is deferred to the end of the frame", () => {
    const t = tree();
    const parent = new Node("P");
    t.changeSceneToNode(parent);
    const seen: string[] = [];
    class Killer extends Node {
      override process() {
        seen.push(this.name);
        this.queueFree();
        expect(this.isInsideTree()).toBe(true);
      }
    }
    parent.addChild(new Killer("K1"));
    parent.addChild(new Killer("K2"));
    t.step(1);
    expect(seen).toEqual(["K1", "K2"]);
    expect(parent.getChildCount()).toBe(0);
  });

  test("edit mode runs no hooks", () => {
    Recorder.log = [];
    const t = tree({ editMode: true });
    t.changeSceneToNode(new Recorder("A"));
    expect(Recorder.log).toEqual([]);
    expect(() => t.step(1)).toThrow(/edit mode/);
  });

  test("errors in hooks are logged with the node path, not thrown", () => {
    const t = tree();
    class Bad extends Node {
      override process() {
        throw new Error("boom");
      }
    }
    const root = new Node("Level");
    root.addChild(new Bad("Bad"));
    t.changeSceneToNode(root);
    t.step(3);
    const errs = t.logger.getEntries(0, "error");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.source).toBe("/Level/Bad.process");
    expect(errs[0]!.count).toBe(3);
  });
});

describe("paths", () => {
  const build = () => {
    const t = tree();
    const level = new Node2D("Level");
    const player = new Node2D("Player");
    const hitbox = new Node2D("Hitbox");
    const enemy = new Node2D("Enemy");
    level.addChild(player);
    player.addChild(hitbox);
    level.addChild(enemy);
    t.changeSceneToNode(level);
    return { t, level, player, hitbox, enemy };
  };

  test("absolute, relative and parent paths", () => {
    const { t, player, hitbox, enemy } = build();
    expect(player.getPath()).toBe("/Level/Player");
    expect(player.$("Hitbox")).toBe(hitbox);
    expect(hitbox.$("../../Enemy")).toBe(enemy);
    expect(hitbox.$("/Level/Enemy")).toBe(enemy);
    expect(t.getNode("/Level/Player/Hitbox")).toBe(hitbox);
    expect(hitbox.getPathTo(enemy)).toBe("../../Enemy");
  });

  test("missing node error suggests the fix and lists children", () => {
    const { t } = build();
    expect(() => t.getNode("/Level/Plyer")).toThrow(
      'No node at "/Level/Plyer". Did you mean "/Level/Player"? Children of /Level: Player, Enemy.',
    );
  });

  test("unique names with %", () => {
    const { player, hitbox, enemy } = build();
    hitbox.uniqueName = true;
    expect(enemy.$("%Hitbox")).toBe(hitbox);
    expect(() => player.$("%Hitbx")).toThrow(/Did you mean "Hitbox"/);
  });

  test("sibling names are made unique on add, rename conflicts throw", () => {
    const { level, player } = build();
    const dup = level.addChild(new Node2D("Player"));
    expect(dup.name).toBe("Player2");
    expect(() => (dup.name = "Player")).toThrow(/already has a child/);
    expect(() => (player.name = "a/b")).toThrow(/Invalid node name/);
  });
});

describe("signals", () => {
  test("typed emit, oneShot, safe disconnect during emit", () => {
    class Emitter extends Node {
      hit = signal<[amount: number]>();
    }
    const e = new Emitter();
    const got: number[] = [];
    const a = (n: number) => {
      got.push(n);
      if (e.hit.isConnected(b)) e.hit.disconnect(b);
    };
    const b = (n: number) => got.push(n * 10);
    e.hit.connect(a);
    e.hit.connect(b);
    e.hit.connect((n) => got.push(n * 100), { oneShot: true });
    e.hit.emit(1);
    e.hit.emit(2);
    expect(got).toEqual([1, 100, 2]);
    expect(e.getSignals().has("hit")).toBe(true);
    expect(e.hit.name).toBe("hit");
  });

  test("connections made in ready() are removed when the listener is freed", () => {
    const t = tree();
    class Bus extends Node {
      ping = signal();
    }
    class Listener extends Node {
      count = 0;
      override ready() {
        (this.getParent() as Bus).ping.connect(() => this.count++);
      }
    }
    const bus = new Bus("Bus");
    const l = new Listener("L");
    bus.addChild(l);
    t.changeSceneToNode(bus);
    bus.ping.emit();
    expect(l.count).toBe(1);
    l.free();
    expect(bus.ping.getConnections()).toHaveLength(0);
  });

  test("unknown signal error lists available signals", () => {
    expect(() => new Timer().getSignal("timout")).toThrow(/Did you mean "timeout"\? Signals: .*timeout/);
  });
});

describe("groups and processing", () => {
  test("groups in tree order and callGroup", () => {
    const t = tree();
    const root = new Node("R");
    const hits: string[] = [];
    class E extends Node {
      hurt(n: number) {
        hits.push(`${this.name}:${n}`);
      }
    }
    for (const n of ["B", "A"]) {
      const e = new E(n);
      e.addToGroup("enemies");
      root.addChild(e);
    }
    t.changeSceneToNode(root);
    expect(t.getNodesInGroup("enemies").map((n) => n.name)).toEqual(["B", "A"]);
    t.callGroup("enemies", "hurt", 5);
    expect(hits).toEqual(["B:5", "A:5"]);
  });

  test("process priority and pause modes", () => {
    const t = tree();
    const order: string[] = [];
    class P extends Node {
      override process() {
        order.push(this.name);
      }
    }
    const root = new Node("R");
    const a = new P("a");
    const b = new P("b");
    const c = new P("c");
    b.processPriority = -1;
    c.processMode = "always";
    root.addChild(a);
    root.addChild(b);
    root.addChild(c);
    t.changeSceneToNode(root);
    t.step(1);
    expect(order).toEqual(["b", "a", "c"]);
    order.length = 0;
    t.paused = true;
    t.step(1);
    expect(order).toEqual(["c"]);
  });

  test("Timer emits on schedule", () => {
    const t = tree();
    const timer = new Timer();
    timer.waitTime = 0.5;
    timer.autostart = true;
    let fired = 0;
    timer.timeout.connect(() => fired++);
    t.changeSceneToNode(timer);
    t.step(29);
    expect(fired).toBe(0);
    t.step(1);
    expect(fired).toBe(1);
    t.step(30);
    expect(fired).toBe(2);
  });
});

describe("determinism", () => {
  test("same seed and steps give identical results", () => {
    const run = () => {
      const t = tree({ seed: 42 });
      class Walker extends Node2D {
        override physicsProcess(dt: number) {
          this.position.x += t.rng.randfRange(-1, 1) * 100 * dt;
          this.position.y += t.rng.randfRange(-1, 1) * 100 * dt;
        }
      }
      const root = new Node2D("R");
      for (let i = 0; i < 5; i++) root.addChild(new Walker(`W${i}`));
      t.changeSceneToNode(root);
      t.step(300);
      return root.getChildren().map((c) => (c as Node2D).position.toArray());
    };
    expect(run()).toEqual(run());
  });
});

describe("input", () => {
  test("justPressed is true for exactly one physics step and one process frame", () => {
    const input = new InputState(InputMap.fromJSON({ jump: ["Space"] }));
    const t = tree({ input });
    const seen: string[] = [];
    class P extends Node {
      override physicsProcess() {
        if (t.input.isActionJustPressed("jump")) seen.push(`phys${t.physicsFrames}`);
      }
      override process() {
        if (t.input.isActionJustPressed("jump")) seen.push(`proc${t.processFrames}`);
      }
    }
    t.changeSceneToNode(new P());
    t.step(2);
    input.pushKey("Space", true);
    t.step(3);
    expect(seen).toEqual(["phys3", "proc3"]);
    expect(input.isActionPressed("jump")).toBe(true);
    expect(() => input.isActionPressed("jmp")).toThrow(/Did you mean "jump"/);
  });
});

describe("props", () => {
  test("schema from @prop with inferred types and defaults", () => {
    class Player extends Node2D {
      @prop speed = 200;
      @prop({ min: 0, max: 10, type: "int" }) lives = 3;
      @prop label = "p1";
      notAProp = 5;
    }
    defaultRegistry.registerScript("res://Player.ts", Player);
    const info = defaultRegistry.infoForClass(Player);
    const byName = Object.fromEntries(info.props.map((p) => [p.name, p]));
    expect(byName.speed!.type).toBe("float");
    expect(byName.lives!.type).toBe("int");
    expect(byName.position!.type).toBe("vector2");
    expect(byName.position!.declaredBy).toBe("Node2D");
    expect(byName.notAProp).toBeUndefined();
    expect(info.base).toBe("Node2D");
    expect(info.nativeType).toBe("Node2D");
    // Base class metadata must not be polluted by the subclass.
    expect(defaultRegistry.info("Node2D").props.some((p) => p.name === "speed")).toBe(false);
  });

  test("declaredBy names the class that declared the prop, not a subclass without decorators", () => {
    const animatable = defaultRegistry.info("AnimatableBody2D").props.find((p) => p.name === "friction");
    expect(animatable!.declaredBy).toBe("StaticBody2D");
    class Plain extends Node2D {}
    defaultRegistry.registerScript("res://Plain.ts", Plain);
    expect(defaultRegistry.infoForClass(Plain).props.every((p) => p.declaredBy !== "Plain")).toBe(true);
  });

  test("unknown prop error", () => {
    const n = new Node2D("N");
    expect(() => defaultRegistry.getPropDef(n, "positon")).toThrow(/Did you mean "position"/);
  });

  test("registry errors", () => {
    expect(() => defaultRegistry.create("Sprite")).toThrow(/Unknown node type "Sprite". Did you mean "Sprite2D"/);
    expect(() => defaultRegistry.create("CollisionObject2D")).toThrow(/abstract/);
    expect(LoomError).toBeDefined();
  });

  test("Node2D global transforms", () => {
    const a = new Node2D("A");
    const b = new Node2D("B");
    a.addChild(b);
    a.position.set(100, 0);
    a.rotation = Math.PI / 2;
    b.position.set(10, 0);
    const g = b.globalPosition;
    expect(g.x).toBeCloseTo(100);
    expect(g.y).toBeCloseTo(10);
    b.globalPosition = new Vector2(0, 0);
    expect(b.globalPosition.x).toBeCloseTo(0);
    expect(b.globalPosition.y).toBeCloseTo(0);
  });
});

describe("CanvasLayer", () => {
  test("of() finds the nearest layer, is null in the world, and hiding the layer hides its items", () => {
    const root = new Node2D("Root");
    const world = new Node2D("World");
    const hud = new CanvasLayer("Hud");
    const label = new Label("Score");
    root.addChild(world);
    root.addChild(hud);
    hud.addChild(label);
    tree().changeSceneToNode(root);
    expect(CanvasLayer.of(label)).toBe(hud);
    expect(CanvasLayer.of(world)).toBeNull();
    expect(label.isVisibleInTree()).toBe(true);
    hud.visible = false;
    expect(label.isVisibleInTree()).toBe(false);
    expect(defaultRegistry.has("CanvasLayer")).toBe(true);
  });
});
