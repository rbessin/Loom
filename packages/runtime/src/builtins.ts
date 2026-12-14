import { Node } from "./core/Node";
import { NodeRegistry } from "./core/NodeRegistry";
import { AnimatedSprite2D } from "./nodes/AnimatedSprite2D";
import { Button } from "./nodes/Button";
import { AudioStreamPlayer } from "./nodes/AudioStreamPlayer";
import { Camera2D } from "./nodes/Camera2D";
import { CanvasItem } from "./nodes/CanvasItem";
import { CanvasLayer } from "./nodes/CanvasLayer";
import { ColorRect } from "./nodes/ColorRect";
import { Label } from "./nodes/Label";
import { Node2D } from "./nodes/Node2D";
import { Sprite2D } from "./nodes/Sprite2D";
import { Timer } from "./nodes/Timer";
import { AnimatableBody2D, Area2D, CharacterBody2D, RigidBody2D, StaticBody2D } from "./physics/bodies";
import { CollisionObject2D } from "./physics/CollisionObject2D";
import { CollisionShape2D } from "./physics/CollisionShape2D";

/** Registers every built-in node type. */
export function registerBuiltins(registry: NodeRegistry): NodeRegistry {
  registry.register(Node, { description: "Base node. No transform; use for grouping and pure logic." });
  registry.register(CanvasItem, { abstract: true, description: "Base for anything drawn in 2D (visible, modulate, zIndex)." });
  registry.register(Node2D, { description: "2D transform (position, rotation, scale). Base of all 2D nodes." });
  registry.register(Sprite2D, { description: "Draws an image, or one frame of a SpriteFrames file (texture \"res://x.frames.json#frame\")." });
  registry.register(AnimatedSprite2D, { description: "Plays animations from a SpriteFrames file (.frames.json): play(\"run\"), animationFinished. Make the file with create_sprite_frames." });
  registry.register(ColorRect, { description: "Solid-color rectangle, centered by default; cornerRadius rounds it (half the size = circle). Good for prototyping without art." });
  registry.register(Label, { description: "Draws text." });
  registry.register(Button, { description: "Clickable rectangle with text; emits pressed on click. Centered by default. Put it under a CanvasLayer for menus." });
  registry.register(Camera2D, { description: "Current camera's position is the screen center. Supports zoom, limits, smoothing." });
  registry.register(CanvasLayer, { description: "Draws its children in screen space, ignoring the camera. Use for HUDs and menus." });
  registry.register(AudioStreamPlayer, { description: "Plays a sound (WAV, OGG, MP3): play(), stop(), finished. One sound at a time; loop for music." });
  registry.register(Timer, { description: "Emits timeout after waitTime seconds (optionally repeating)." });
  registry.register(CollisionObject2D, { abstract: true, description: "Base of physics bodies and areas." });
  registry.register(CollisionShape2D, { description: "Gives its parent body/area a rectangle, circle or capsule shape." });
  registry.register(StaticBody2D, { description: "Physics body that doesn't move by itself (floors, walls). friction/bounce set its surface; constantLinearVelocity makes a conveyor." });
  registry.register(AnimatableBody2D, { description: "Body you move from code (moving platforms, doors, elevators). Set position in physicsProcess; CharacterBody2Ds standing on it ride along." });
  registry.register(RigidBody2D, { description: "Body simulated by physics (gravity, impulses, collisions)." });
  registry.register(CharacterBody2D, { description: "Body moved by code: set velocity, call moveAndSlide(). Use for players and enemies." });
  registry.register(Area2D, { description: "Detects overlapping bodies/areas (bodyEntered, areaEntered). Doesn't block movement." });
  return registry;
}

/** Shared registry with built-ins (scripts register into it at load time). */
export const defaultRegistry = registerBuiltins(new NodeRegistry());
