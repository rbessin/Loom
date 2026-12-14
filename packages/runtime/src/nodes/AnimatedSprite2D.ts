import { prop } from "../core/props";
import { signal } from "../core/Signal";
import { Vector2 } from "../math/Vector2";
import type { SpriteFrames } from "../resources/SpriteFrames";
import { Node2D } from "./Node2D";

/**
 * Plays animations from a SpriteFrames file (`*.frames.json`). Advances in process(), so a
 * stepped game animates deterministically, headless included.
 *
 *   this.$<AnimatedSprite2D>("Sprite").play("run");
 *   sprite.animationFinished.connect(() => sprite.play("idle"));
 */
export class AnimatedSprite2D extends Node2D {
  static override readonly typeName: string = "AnimatedSprite2D";

  /** SpriteFrames file with the animations (`res://assets/hero.frames.json`). */
  @prop({ resource: "SpriteFrames" }) spriteFrames: string | null = null;
  /** Current animation name. Changing it while playing restarts at frame 0. */
  @prop animation = "default";
  /** Animation to play when the game starts (empty: none). */
  @prop autoplay = "";
  /** Current frame index within the animation. */
  @prop({ type: "int", min: 0 }) frame = 0;
  /** Playback speed multiplier. Negative plays backwards. */
  @prop speedScale = 1;
  /** Draw centered on the node's position (otherwise the top-left corner is at the position). */
  @prop centered = true;
  /** Drawing offset from the node's position, in pixels. */
  @prop offset = new Vector2(0, 0);
  /** Mirror horizontally. */
  @prop flipH = false;
  /** Mirror vertically. */
  @prop flipV = false;

  /** A non-looping animation reached its end. */
  animationFinished = signal();
  /** A looping animation wrapped around. */
  animationLooped = signal();
  /** The current animation changed (play() with another name, or setting animation). */
  animationChanged = signal();
  /** The displayed frame changed. */
  frameChanged = signal();

  /** Progress through the current frame, 0..1. */
  frameProgress = 0;
  private _playing = false;
  private _customSpeed = 1;
  private _lastAnimation: string | null = null;
  private _lastFrame = 0;
  private _reported = "";

  /**
   * Plays an animation (default: the current one). Playing the animation that's already playing
   * continues it; another one starts at its first frame (or last frame with fromEnd).
   */
  play(name = "", customSpeed = 1, fromEnd = false): void {
    const next = name || this.animation;
    const anim = this.frames()?.animations.get(next);
    if (next !== this.animation) {
      this.animation = next;
      this.syncAnimation();
      if (fromEnd && anim) this.setFrameInternal(anim.frames.length - 1);
    } else if (!this._playing && anim && fromEnd && this.frame === 0) {
      this.setFrameInternal(anim.frames.length - 1);
    }
    this._customSpeed = customSpeed;
    this._playing = true;
  }

  /** Plays an animation backwards (from its last frame when starting it). */
  playBackwards(name = ""): void {
    this.play(name, -1, true);
  }

  /** Stops playing and keeps the current frame. play() resumes from it. */
  pause(): void {
    this._playing = false;
  }

  /** Stops playing and rewinds to frame 0. */
  stop(): void {
    this._playing = false;
    this.setFrameInternal(0);
  }

  isPlaying(): boolean {
    return this._playing;
  }

  /** Names of the animations in spriteFrames. */
  getAnimationNames(): string[] {
    return this.frames()?.getAnimationNames() ?? [];
  }

  /** Number of frames in the current animation (0 if it doesn't exist). */
  getFrameCount(): number {
    return this.frames()?.animations.get(this.animation)?.frames.length ?? 0;
  }

  /**
   * The frame being drawn as a texture reference (`res://x.frames.json#name`), or null when
   * spriteFrames or the animation is missing.
   */
  getFrameTexture(): string | null {
    const sf = this.frames();
    const anim = sf?.animations.get(this.animation);
    if (!sf || !anim) return null;
    const i = Math.min(Math.max(0, Math.floor(this.frame)), anim.frames.length - 1);
    return `${sf.path}#${anim.frames[i]}`;
  }

  /** @internal The loaded SpriteFrames, or null (reports a missing file once per path). */
  frames(): SpriteFrames | null {
    if (!this.spriteFrames || !this.isInsideTree()) return null;
    const lib = this.getTree().resources;
    const sf = lib.getSpriteFramesOrNull(this.spriteFrames);
    if (!sf) this.reportOnce(`missing:${this.spriteFrames}`, () => lib.getSpriteFrames(this.spriteFrames!));
    return sf;
  }

  override _internalEnterTree(): void {
    this._lastAnimation = this.animation;
    this._lastFrame = this.frame;
  }

  override _internalReady(): void {
    if (this.autoplay) this.play(this.autoplay);
  }

  override _internalProcess(delta: number): void {
    this.syncAnimation();
    if (!this._playing) return;
    const sf = this.frames();
    if (!sf) return;
    const anim = sf.animations.get(this.animation);
    if (!anim) {
      this.reportOnce(`anim:${sf.path}:${this.animation}`, () => sf.getAnimation(this.animation));
      return;
    }
    const speed = anim.fps * this.speedScale * this._customSpeed;
    if (speed === 0) return;
    const count = anim.frames.length;
    let frame = Math.min(Math.max(0, Math.floor(this.frame)), count - 1);
    let progress = this.frameProgress + Math.abs(speed) * delta;
    const forward = speed > 0;
    // Allocation-free: advance whole frames while progress overflows. The epsilon keeps
    // fps-aligned tick counts exact (6 ticks of 1/60 s at 10 fps is one frame, not 0.9999...).
    while (progress >= 1 - 1e-9) {
      progress = Math.max(0, progress - 1);
      if (forward ? frame < count - 1 : frame > 0) {
        frame += forward ? 1 : -1;
        this.setFrameInternal(frame, progress);
        continue;
      }
      if (anim.loop) {
        frame = forward ? 0 : count - 1;
        this.setFrameInternal(frame, progress);
        this.animationLooped.emit();
        continue;
      }
      this._playing = false;
      this.frameProgress = 1;
      this.animationFinished.emit();
      return;
    }
    this.frameProgress = progress;
  }

  /** Detects `animation` or `frame` set directly (props are plain fields). */
  private syncAnimation(): void {
    if (this._lastAnimation !== this.animation) {
      this._lastAnimation = this.animation;
      this.setFrameInternal(0);
      this.animationChanged.emit();
    } else if (this._lastFrame !== this.frame) {
      this.setFrameInternal(this.frame);
    }
  }

  private setFrameInternal(frame: number, progress = 0): void {
    this.frame = frame;
    this.frameProgress = progress;
    if (this._lastFrame !== frame) {
      this._lastFrame = frame;
      this.frameChanged.emit();
    }
  }

  private reportOnce(key: string, check: () => unknown): void {
    if (this._reported === key) return;
    this._reported = key;
    try {
      check();
    } catch (e) {
      this.getTree().logger.error((e as Error).message, this.getPath());
    }
  }
}
