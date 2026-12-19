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
  AnimatableBody2D,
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

  test("CharacterBody2D rides an AnimatableBody2D (sideways and up/down) and knows its floor", async () => {
    const { tree, level } = await world();
    class Platform extends AnimatableBody2D {
      t = 0;
      override physicsProcess(dt: number) {
        this.t += dt;
        this.position.x = 100 * Math.sin(this.t);
        this.position.y = 300 + 40 * Math.sin(this.t * 2);
      }
    }
    const plat = box(new Platform(), 120, 20) as Platform;
    plat.name = "Platform";
    plat.position.set(0, 300);
    level.addChild(plat);
    class Rider extends CharacterBody2D {
      override physicsProcess(dt: number) {
        if (!this.isOnFloor()) this.velocity.y += 980 * dt;
        this.velocity.x = 0;
        this.moveAndSlide();
      }
    }
    const r = box(new Rider(), 20, 20) as Rider;
    r.position.set(0, 270);
    level.addChild(r);
    tree.changeSceneToNode(level);
    tree.step(30);
    expect(r.isOnFloor()).toBe(true);
    expect(r.getFloorCollider()).toBe(plat);
    const offset = r.position.x - plat.position.x;
    for (let i = 0; i < 6; i++) {
      tree.step(20);
      // Stays where it landed on the platform and rests on its top edge.
      expect(Math.abs(r.position.x - plat.position.x - offset)).toBeLessThan(2);
      expect(Math.abs(r.position.y - (plat.position.y - 20))).toBeLessThan(3);
      expect(r.getFloorCollider()).toBe(plat);
    }
    expect(r.getPlatformVelocity().length()).toBeGreaterThan(0);
  });

  test("conveyor: StaticBody2D.constantLinearVelocity carries characters", async () => {
    const { tree, level } = await world();
    (level.getNode("Floor") as StaticBody2D).constantLinearVelocity = new Vector2(60, 0);
    class Idle extends CharacterBody2D {
      override physicsProcess(dt: number) {
        if (!this.isOnFloor()) this.velocity.y += 980 * dt;
        this.velocity.x = 0;
        this.moveAndSlide();
      }
    }
    const c = box(new Idle(), 20, 20) as Idle;
    c.position.set(0, 360);
    level.addChild(c);
    tree.changeSceneToNode(level);
    tree.step(60);
    expect(c.position.x).toBeGreaterThan(50);
    expect(c.position.x).toBeLessThan(62);
  });

  test("bounce 1 on a ball and the walls keeps its speed", async () => {
    const { tree, level } = await world();
    tree.physics!.gravity = new Vector2(0, 0);
    const wall = box(new StaticBody2D(), 40, 400) as StaticBody2D;
    wall.bounce = 1;
    wall.friction = 0;
    wall.position.set(300, 200);
    level.addChild(wall);
    const ball = new RigidBody2D();
    const sh = new CollisionShape2D();
    sh.shape = "circle";
    sh.radius = 10;
    ball.addChild(sh);
    ball.bounce = 1;
    ball.friction = 0;
    ball.initialVelocity = new Vector2(300, 0);
    ball.position.set(0, 200);
    level.addChild(ball);
    tree.changeSceneToNode(level);
    tree.step(90);
    expect(ball.linearVelocity.x).toBeLessThan(-290);
  });

  test("stomp recipe: landing on an enemy shows up as a slide collision with an upward normal", async () => {
    const { tree, level } = await world();
    const enemy = box(new CharacterBody2D(), 30, 30) as CharacterBody2D;
    enemy.name = "Enemy";
    enemy.position.set(0, 365);
    level.addChild(enemy);
    let stomped: string | null = null;
    class Jumper extends CharacterBody2D {
      override physicsProcess(dt: number) {
        this.velocity.y += 980 * dt;
        this.moveAndSlide();
        for (let i = 0; i < this.getSlideCollisionCount(); i++) {
          const c = this.getSlideCollision(i);
          if (c.getCollider() === enemy && c.getNormal().y < -0.7) stomped ??= c.getCollider()!.name;
        }
      }
    }
    const j = box(new Jumper(), 20, 20) as Jumper;
    j.position.set(0, 200);
    level.addChild(j);
    tree.changeSceneToNode(level);
    tree.step(60);
    expect(stomped).toBe("Enemy");
  });

  test("moveAndCollide stops at the first obstacle and reports travel, remainder and collider", async () => {
    const { tree, level } = await world();
    const b = box(new CharacterBody2D(), 20, 20) as CharacterBody2D;
    b.position.set(0, 300);
    level.addChild(b);
    tree.changeSceneToNode(level);
    tree.step(1);
    // Floor top is at 380, body bottom at 310: 70px of free motion out of 100.
    const probe = b.moveAndCollide(new Vector2(0, 100), true);
    expect(probe).not.toBeNull();
    expect(b.position.y).toBe(300);
    const c = b.moveAndCollide(new Vector2(0, 100))!;
    expect(c.getCollider()?.name).toBe("Floor");
    expect(c.getNormal().y).toBeCloseTo(-1, 3);
    expect(c.getAngle()).toBeCloseTo(0, 3);
    expect(c.getTravel().y).toBeCloseTo(70, 0);
    expect(c.getTravel().add(c.getRemainder()).y).toBeCloseTo(100, 6);
    expect(b.position.y).toBeCloseTo(370, 0);
    expect(c.getPosition().y).toBeCloseTo(380, 0);
    // Moving away from the surface it rests on is free.
    expect(b.moveAndCollide(new Vector2(0, -50))).toBeNull();
    expect(b.position.y).toBeCloseTo(320, 0);
    expect(b.moveAndCollide(new Vector2(25, 0))).toBeNull();
    // Normals and contact points are in world space on rotated obstacles too.
    const ramp = box(new StaticBody2D(), 200, 20);
    ramp.position.set(600, 300);
    ramp.rotation = Math.PI / 4;
    level.addChild(ramp);
    tree.step(1);
    b.position.set(600, 100);
    const r = b.moveAndCollide(new Vector2(0, 300))!;
    expect(r.getCollider()).toBe(ramp);
    expect(r.getNormal().x).toBeCloseTo(Math.SQRT1_2, 3);
    expect(r.getNormal().y).toBeCloseTo(-Math.SQRT1_2, 3);
    expect(r.getAngle()).toBeCloseTo(Math.PI / 4, 3);
    expect(r.getPosition().distanceTo(new Vector2(600, 300))).toBeLessThan(30);
  });

  test("moveAndCollide + bounce keeps a ball inside walls at constant speed", async () => {
    const { tree, level } = await world();
    for (const [x, y, w, h] of [
      [0, 0, 2000, 40],
      [-300, 200, 40, 400],
      [300, 200, 40, 400],
    ] as const) {
      const wall = box(new StaticBody2D(), w, h);
      wall.position.set(x, y);
      level.addChild(wall);
    }
    let hits = 0;
    class Ball extends CharacterBody2D {
      override physicsProcess(dt: number) {
        const c = this.moveAndCollide(this.velocity.mul(dt));
        if (c) {
          hits++;
          this.velocity = this.velocity.bounce(c.getNormal());
        }
      }
    }
    const ball = new Ball();
    ball.velocity.set(700, 500);
    const sh = new CollisionShape2D();
    sh.shape = "circle";
    sh.radius = 8;
    ball.addChild(sh);
    ball.position.set(0, 200);
    level.addChild(ball);
    tree.changeSceneToNode(level);
    tree.step(600);
    expect(hits).toBeGreaterThan(10);
    expect(ball.position.x).toBeGreaterThan(-280);
    expect(ball.position.x).toBeLessThan(280);
    expect(ball.position.y).toBeGreaterThan(20);
    expect(ball.position.y).toBeLessThan(380);
    expect(ball.velocity.length()).toBeCloseTo(new Vector2(700, 500).length(), 6);
  });

  test("RigidBody2D contactMonitor emits bodyEntered/bodyExited once per body and fills getCollidingBodies", async () => {
    const { tree, level } = await world();
    const events: string[] = [];
    const crate = box(new RigidBody2D(), 40, 40) as RigidBody2D;
    crate.contactMonitor = true;
    crate.position.set(0, 300);
    crate.bodyEntered.connect((b) => events.push(`+${b.name}`));
    crate.bodyExited.connect((b) => events.push(`-${b.name}`));
    const quiet = box(new RigidBody2D(), 40, 40) as RigidBody2D;
    quiet.position.set(200, 300);
    let quietEvents = 0;
    quiet.bodyEntered.connect(() => quietEvents++);
    const zone = box(new Area2D(), 400, 400);
    zone.position.set(0, 300);
    level.addChild(crate);
    level.addChild(quiet);
    level.addChild(zone);
    tree.changeSceneToNode(level);
    tree.step(90);
    expect(events).toEqual(["+Floor"]);
    expect(crate.getCollidingBodies().map((b) => b.name)).toEqual(["Floor"]);
    expect(quietEvents).toBe(0);
    expect(quiet.getCollidingBodies()).toEqual([]);
    crate.applyCentralImpulse(new Vector2(0, -600));
    tree.step(10);
    expect(events).toEqual(["+Floor", "-Floor"]);
    expect(crate.getCollidingBodies()).toEqual([]);
    tree.step(90);
    expect(events).toEqual(["+Floor", "-Floor", "+Floor"]);
    level.getNode("Floor").queueFree();
    tree.step(2);
    expect(events).toEqual(["+Floor", "-Floor", "+Floor", "-Floor"]);
  });

  test("contact signals fire for a ball hitting a character paddle", async () => {
    const { tree, level } = await world();
    tree.physics!.gravity = new Vector2(0, 0);
    const paddle = box(new CharacterBody2D(), 100, 20);
    paddle.name = "Paddle";
    paddle.position.set(0, 300);
    level.addChild(paddle);
    const ball = box(new RigidBody2D(), 16, 16) as RigidBody2D;
    ball.contactMonitor = true;
    ball.gravityScale = 0;
    ball.bounce = 1;
    ball.initialVelocity.set(0, 400);
    ball.position.set(0, 100);
    const hit: string[] = [];
    ball.bodyEntered.connect((b) => hit.push(b.name));
    level.addChild(ball);
    tree.changeSceneToNode(level);
    tree.step(60);
    expect(hit[0]).toBe("Paddle");
    expect(ball.linearVelocity.y).toBeLessThan(-300);
  });
});
