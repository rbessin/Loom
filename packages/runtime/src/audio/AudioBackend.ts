/** Playback settings of one voice. */
export interface VoiceParams {
  /** Volume in decibels (0 = unchanged, -80 = silent). */
  volumeDb: number;
  /** Playback rate; also changes pitch (1 = normal). */
  pitchScale: number;
  /** Restart at the end. */
  loop: boolean;
}

/**
 * Plays sounds for a scene tree. The runtime never touches Web Audio itself: the browser hosts pass
 * a WebAudioBackend (@loom/render-pixi), headless runs use NullAudioBackend. Timing (positions,
 * `finished`) is tracked by the nodes from frame deltas and known stream lengths, so it's
 * deterministic and identical headless and in the browser.
 */
export interface AudioBackend {
  readonly name: string;
  /** Starts (or restarts) voice `id` playing `stream` (res:// path) from `fromPosition` seconds. */
  play(id: number, stream: string, fromPosition: number, params: VoiceParams): void;
  stop(id: number): void;
  setParams(id: number, params: VoiceParams): void;
  /** Stops every voice (the game stopped). */
  stopAll(): void;
}

/** One play() call, as recorded by NullAudioBackend. */
export interface PlayRecord {
  id: number;
  stream: string;
  fromPosition: number;
  params: VoiceParams;
}

/** Plays nothing; remembers what was played (tests and headless agents can inspect it). */
export class NullAudioBackend implements AudioBackend {
  readonly name = "null";
  readonly plays: PlayRecord[] = [];
  readonly active = new Set<number>();
  play(id: number, stream: string, fromPosition: number, params: VoiceParams): void {
    this.plays.push({ id, stream, fromPosition, params: { ...params } });
    this.active.add(id);
  }
  stop(id: number): void {
    this.active.delete(id);
  }
  setParams(): void {}
  stopAll(): void {
    this.active.clear();
  }
}

export function dbToLinear(db: number): number {
  return db <= -80 ? 0 : Math.pow(10, db / 20);
}
