export * from "./math/math";
export { Vector2 } from "./math/Vector2";
export { Rect2 } from "./math/Rect2";
export { Transform2D } from "./math/Transform2D";
export { Color } from "./math/Color";
export { RandomNumberGenerator } from "./math/RandomNumberGenerator";

export { LoomError, closestMatch, didYouMean, levenshtein, listOrNone } from "./core/errors";
export { newId } from "./core/ids";
export { Logger, formatValue, type LogEntry, type LogLevel } from "./core/Logger";
export { Signal, signal, signalContext, type ConnectOptions, type Connection, type SignalCallback } from "./core/Signal";
export {
  prop,
  decodePropValue,
  encodePropValue,
  propValuesEqual,
  clonePropValue,
  describeValue,
  type PropDef,
  type PropHints,
  type PropType,
  type ResourceKind,
} from "./core/props";
export { Node, validateName, type ProcessMode } from "./core/Node";
export { NodeRegistry, type NodeClass, type NodeTypeInfo } from "./core/NodeRegistry";
export {
  SceneTree,
  getCurrentTree,
  print,
  pushWarning,
  pushError,
  randf,
  randfRange,
  randiRange,
  walk,
  type SceneTreeOptions,
  type SceneSource,
  type TreeChangeEvent,
} from "./core/SceneTree";

export { CanvasItem } from "./nodes/CanvasItem";
export { CanvasLayer } from "./nodes/CanvasLayer";
export { Node2D } from "./nodes/Node2D";
export { Sprite2D } from "./nodes/Sprite2D";
export { AnimatedSprite2D } from "./nodes/AnimatedSprite2D";
export { ColorRect } from "./nodes/ColorRect";
export { Label } from "./nodes/Label";
export { Button } from "./nodes/Button";
export { Timer } from "./nodes/Timer";
export { AudioStreamPlayer } from "./nodes/AudioStreamPlayer";
export { Tween, Tweener, PropertyTweener, IntervalTweener, CallbackTweener, MethodTweener, type TweenValue } from "./animation/Tween";
export { ease, TRANSITIONS, EASES, type TransitionType, type EaseType } from "./animation/easing";
export { Camera2D, screenToWorld, worldToScreen } from "./nodes/Camera2D";

export { CollisionObject2D } from "./physics/CollisionObject2D";
export { CollisionShape2D } from "./physics/CollisionShape2D";
export { StaticBody2D, AnimatableBody2D, RigidBody2D, CharacterBody2D, Area2D, KinematicCollision2D } from "./physics/bodies";
export type * from "./physics/PhysicsServer2D";
export { RapierPhysicsServer2D, initRapier } from "./physics/RapierPhysicsServer2D";

export type { Renderer } from "./render/Renderer";
export { NullRenderer } from "./render/Renderer";

export { Input, InputState } from "./input/Input";
export { InputEvent } from "./input/InputEvent";
export { InputMap, DEFAULT_INPUT_MAP, type InputBinding } from "./input/InputMap";

export * from "./scene/SceneFile";
export {
  instantiateScene,
  serializeScene,
  duplicateNode,
  diffProps,
  copyProps,
  replaceNode,
  hotSwapLiveNode,
  type SceneContext,
  type InstantiateResult,
} from "./scene/sceneIO";
export { loadScriptModule } from "./scene/scripts";
export { PackedScene, load } from "./scene/PackedScene";

export * from "./project/ProjectConfig";
export {
  SpriteFrames,
  parseSpriteFrames,
  isSpriteFramesPath,
  splitFrameRef,
  SPRITE_FRAMES_FORMAT,
  SPRITE_FRAMES_VERSION,
  type SpriteFramesFile,
  type SpriteFramesGrid,
  type SpriteAnimation,
  type FrameRect,
} from "./resources/SpriteFrames";
export { ResourceLibrary } from "./resources/ResourceLibrary";
export { NullAudioBackend, dbToLinear, type AudioBackend, type VoiceParams, type PlayRecord } from "./audio/AudioBackend";
export { audioLength, isAudioPath } from "./audio/audioLength";
export { registerBuiltins, defaultRegistry } from "./builtins";
export { describeScriptError, mapScriptPosition, registerScriptSourceMap, scriptLocation } from "./core/scriptErrors";
export { UserStorage, saveData, loadData, hasData, deleteData, listData, missingUserFile, type KeyValueStore } from "./storage/UserStorage";
