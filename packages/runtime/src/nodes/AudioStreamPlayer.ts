import { prop } from "../core/props";
import { signal } from "../core/Signal";
import { Node } from "../core/Node";
import { LoomError, didYouMean, listOrNone } from "../core/errors";
import type { VoiceParams } from "../audio/AudioBackend";

let nextVoice = 1;

/**
 * Plays a sound (not positional): music, UI and effect sounds. One sound at a time per player;
 * play() while playing restarts it. Use several players for overlapping sounds.
 *
 *   this.$<AudioStreamPlayer>("JumpSound").play();
 */
export class AudioStreamPlayer extends Node {
  static override readonly typeName: string = "AudioStreamPlayer";

  /** Sound file (`res://assets/jump.wav`; WAV, OGG or MP3). */
  @prop({ resource: "Audio" }) stream: string | null = null;
  /** Volume in decibels: 0 is unchanged, -6 about half as loud, -80 silent. */
  @prop({ min: -80, max: 24 }) volumeDb = 0;
  /** Playback speed and pitch (2 = an octave up and twice as fast). */
  @prop({ min: 0.01, max: 4 }) pitchScale = 1;
  /** Start playing when the game starts. */
  @prop autoplay = false;
  /** Restart from the beginning when it ends (music). */
  @prop loop = false;

  /** The sound reached its end (not emitted for loop or after stop()). MP3 lengths are unknown, so MP3s never emit it. */
  finished = signal();

  private readonly voice = nextVoice++;
  private _playing = false;
  private _position = 0;
  private _sentVolume = 0;
  private _sentPitch = 1;

  private params(): VoiceParams {
    return { volumeDb: this.volumeDb, pitchScale: this.pitchScale, loop: this.loop };
  }

  get playing(): boolean {
    return this._playing;
  }

  /** Starts playing from `fromPosition` seconds (restarts if already playing). */
  play(fromPosition = 0): void {
    if (!this.stream) {
      this.getTree().logger.error(`${this.getPath()}: play() needs a stream. Set stream to a sound file, e.g. "res://assets/jump.wav".`, this.getPath());
      return;
    }
    const tree = this.getTree();
    if (!tree.resources.hasAudio(this.stream)) {
      const known = tree.resources.audioPaths();
      tree.logger.error(
        new LoomError(`${this.getPath()}: sound "${this.stream}" isn't in the project.${didYouMean(this.stream, known)} Sounds: ${listOrNone(known)}.`).message,
        this.getPath(),
      );
    }
    this._playing = true;
    this._position = Math.max(0, fromPosition);
    this._sentVolume = this.volumeDb;
    this._sentPitch = this.pitchScale;
    tree.audio.play(this.voice, this.stream, this._position, this.params());
    tree._recordSound(this.getPath(), this.stream);
  }

  stop(): void {
    if (!this._playing) return;
    this._playing = false;
    this._position = 0;
    if (this.isInsideTree()) this.getTree().audio.stop(this.voice);
  }

  /** Seconds since the start of the sound. */
  getPlaybackPosition(): number {
    return this._position;
  }

  /** Length of the stream in seconds, or null when unknown (MP3, or no stream). */
  getStreamLength(): number | null {
    return this.stream && this.isInsideTree() ? this.getTree().resources.getAudioLength(this.stream) : null;
  }

  override _internalReady(): void {
    if (this.autoplay) this.play();
  }

  override _internalExitTree(): void {
    if (this._playing) {
      this._playing = false;
      this.getTree().audio.stop(this.voice);
    }
  }

  override _internalProcess(delta: number): void {
    if (!this._playing) return;
    const tree = this.getTree();
    if (this.volumeDb !== this._sentVolume || this.pitchScale !== this._sentPitch) {
      // Volume fades and pitch changes from scripts reach the backend once per frame.
      this._sentVolume = this.volumeDb;
      this._sentPitch = this.pitchScale;
      tree.audio.setParams(this.voice, this.params());
    }
    this._position += delta * this.pitchScale;
    const length = this.getStreamLength();
    if (length === null || this._position < length - 1e-9) return;
    if (this.loop && length > 0) {
      // The backend loops the sound itself; only the tracked position wraps.
      this._position = Math.max(0, this._position - length * Math.floor(this._position / length + 1e-9));
      return;
    }
    this._playing = false;
    this._position = length;
    tree.audio.stop(this.voice);
    this.finished.emit();
  }
}
