import { beforeAll, describe, expect, test } from "vitest";
import {
  Area2D,
  CharacterBody2D,
  CollisionShape2D,
  InputMap,
  InputState,
  Node2D,
  RapierPhysicsServer2D,
  RigidBody2D,
  SceneTree,
  StaticBody2D,
  Vector2,
  initRapier,
  type CollisionObject2D,
} from "../index";

beforeAll(async () => {
  await initRapier();
});

async function world() {
  const physics = await RapierPhysicsServer2D.create(new Vector2(0, 980));
  const input = new InputState(InputMap.fromJSON({ left: ["KeyA"], right: ["KeyD"], jump: ["Space"] }));
  const tree = new SceneTree({ physics, input });
  const level = new Node2D("Level");
  const floor = new StaticBody2D();
  floor.name = "Floor";
  floor.position.set(0, 400);
  const fs = new CollisionShape2D();
  fs.size.set(2000, 40);
  floor.addChild(fs);
  level.addChild(floor);
  return { tree, level, input };
}

function box(body: CollisionObject2D, w: number, h: number) {
  const s = new CollisionShape2D();
  s.size.set(w, h);
  body.addChild(s);
  return body;
}

describe("physics", () => {
  test("rigid body falls and rests on the floor", async () => {
    const { tree, level } = await world();
    const crate = box(new RigidBody2D(), 40, 40) as RigidBody2D;
    crate.position.set(0, 0);
    level.addChild(crate);
    tree.changeSceneToNode(level);
    tree.step(180);
    // Floor top at 380, crate half-height 20 -> resting y ~ 360.
    expect(crate.position.y).toBeGreaterThan(355);
    expect(crate.position.y).toBeLessThan(362);
  });

  test("CharacterBody2D lands, reports floor, walks and jumps", async () => {
    const { tree, level, input } = await world();
    class Player extends CharacterBody2D {
      override physicsProcess(dt: number) {
        if (!this.isOnFloor()) this.velocity.y += 980 * dt;
        if (this.getTree().input.isActionJustPressed("jump") && this.isOnFloor()) this.velocity.y = -500;
        this.velocity.x = this.getTree().input.getAxis("left", "right") * 200;
        this.moveAndSlide();
      }
    }
    const p = box(new Player(), 24, 40) as Player;
    p.name = "Player";
    p.position.set(0, 300);
    level.addChild(p);
    tree.changeSceneToNode(level);
    tree.step(90);
    expect(p.isOnFloor()).toBe(true);
    expect(p.position.y).toBeGreaterThan(358);
    expect(p.position.y).toBeLessThan(361);
    expect(p.velocity.y).toBe(0);

    input.pushKey("KeyD", true);
    tree.step(60);
    expect(p.position.x).toBeGreaterThan(190);
    expect(p.position.x).toBeLessThan(210);
    input.pushKey("KeyD", false);

    input.pushKey("Space", true);
    tree.step(1);
    input.pushKey("Space", false);
    expect(p.isOnFloor()).toBe(false);
    tree.step(15);
    expect(p.position.y).toBeLessThan(300);
    tree.step(120);
    expect(p.isOnFloor()).toBe(true);
  });

  test("CharacterBody2D stops at walls", async () => {
    const { tree, level } = await world();
    const wall = box(new StaticBody2D(), 40, 400);
    wall.position.set(200, 200);
    level.addChild(wall);
    class Runner extends CharacterBody2D {
      override physicsProcess(dt: number) {
        this.velocity.y += 980 * dt;
        this.velocity.x = 300;
        this.moveAndSlide();
      }
    }
    const r = box(new Runner(), 20, 20) as Runner;
    r.position.set(0, 360);
    level.addChild(r);
    tree.changeSceneToNode(level);
    tree.step(120);
    expect(r.isOnWall()).toBe(true);
    expect(r.position.x).toBeLessThan(171);
    expect(r.position.x).toBeGreaterThan(165);
  });

  test("Area2D emits bodyEntered/bodyExited", async () => {
    const { tree, level } = await world();
    const area = box(new Area2D(), 100, 100) as Area2D;
    area.name = "Zone";
    area.position.set(0, 330);
    level.addChild(area);
    const crate = box(new RigidBody2D(), 20, 20) as RigidBody2D;
    crate.name = "Crate";
    crate.position.set(0, 100);
    level.addChild(crate);
    const events: string[] = [];
    area.bodyEntered.connect((b) => events.push(`in:${b.name}`));
    area.bodyExited.connect((b) => events.push(`out:${b.name}`));
    tree.changeSceneToNode(level);
    tree.step(120);
    expect(events).toEqual(["in:Crate"]);
    expect(area.getOverlappingBodies().map((b) => b.name)).toContain("Crate");
    crate.queueFree();
    tree.step(2);
    expect(events).toEqual(["in:Crate", "out:Crate"]);
  });

  test("Area2D on a kinematic character detects static-free overlap with another area", async () => {
    const { tree, level } = await world();
    const pickup = box(new Area2D(), 20, 20) as Area2D;
    pickup.name = "Coin";
    pickup.position.set(100, 360);
    level.addChild(pickup);
    class Walker extends CharacterBody2D {
      override physicsProcess(dt: number) {
        this.velocity.y += 980 * dt;
        this.velocity.x = 150;
        this.moveAndSlide();
      }
    }
    const w = box(new Walker(), 20, 40) as Walker;
    w.name = "Walker";
    w.position.set(0, 355);
    level.addChild(w);
    const got: string[] = [];
    pickup.bodyEntered.connect((b) => got.push(b.name));
    tree.changeSceneToNode(level);
    tree.step(60);
    expect(got).toEqual(["Walker"]);
  });

  test("physics is deterministic", async () => {
    const run = async () => {
      const { tree, level } = await world();
      for (let i = 0; i < 10; i++) {
        const c = box(new RigidBody2D(), 20, 20) as RigidBody2D;
        c.position.set(i * 7 - 30, -i * 25);
        c.rotation = i * 0.3;
        level.addChild(c);
      }
      tree.changeSceneToNode(level);
      tree.step(200);
      return level.getChildren().map((c) => (c as Node2D).position.toArray().map((v) => v.toFixed(6)));
    };
    expect(await run()).toEqual(await run());
  });
});
