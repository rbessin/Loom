import { dbToLinear, type AudioBackend, type VoiceParams } from "@loom/runtime";

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * Plays sounds with the Web Audio API for browser hosts. Buffers are fetched and decoded on first
 * use (call preload to avoid the delay). Browsers start audio suspended until the page gets a
 * click or key press; the backend resumes then, and sounds started earlier are skipped.
 */
export class WebAudioBackend implements AudioBackend {
  readonly name = "webaudio";
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private voices = new Map<number, Voice>();
  /** Bumped by play/stop so a play whose buffer is still loading doesn't start after a stop. */
  private generation = new Map<number, number>();

  constructor(
    private readonly resolveUrl: (resPath: string) => string | null,
    private readonly onError?: (message: string) => void,
  ) {
    if (typeof window !== "undefined") {
      const resume = () => void this.ctx?.resume();
      window.addEventListener("pointerdown", resume);
      window.addEventListener("keydown", resume);
    }
  }

  private context(): AudioContext | null {
    if (!this.ctx && typeof AudioContext !== "undefined") this.ctx = new AudioContext();
    return this.ctx;
  }

  /** Fetches and decodes a sound ahead of time. */
  preload(stream: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(stream);
    if (!p) {
      const ctx = this.context();
      const url = this.resolveUrl(stream);
      p =
        ctx && url
          ? fetch(url)
              .then((r) => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.arrayBuffer();
              })
              .then((b) => ctx.decodeAudioData(b))
              .catch((e: unknown) => {
                this.onError?.(`Couldn't load sound ${stream}: ${(e as Error)?.message ?? e}`);
                return null;
              })
          : Promise.resolve(null);
      this.buffers.set(stream, p);
    }
    return p;
  }

  /** Forget a cached sound (it changed on disk). */
  invalidate(stream: string): void {
    this.buffers.delete(stream);
  }

  play(id: number, stream: string, fromPosition: number, params: VoiceParams): void {
    this.stop(id);
    const gen = (this.generation.get(id) ?? 0) + 1;
    this.generation.set(id, gen);
    void this.preload(stream).then((buffer) => {
      const ctx = this.ctx;
      if (!buffer || !ctx || this.generation.get(id) !== gen || ctx.state !== "running") return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      source.connect(gain).connect(ctx.destination);
      const voice = { source, gain };
      this.apply(voice, params);
      source.onended = () => {
        if (this.voices.get(id) === voice) this.voices.delete(id);
      };
      this.voices.set(id, voice);
      source.start(0, Math.min(fromPosition, buffer.duration));
    });
  }

  stop(id: number): void {
    this.generation.set(id, (this.generation.get(id) ?? 0) + 1);
    const v = this.voices.get(id);
    if (!v) return;
    this.voices.delete(id);
    try {
      v.source.stop();
    } catch {
      // Already stopped.
    }
    v.source.disconnect();
    v.gain.disconnect();
  }

  setParams(id: number, params: VoiceParams): void {
    const v = this.voices.get(id);
    if (v) this.apply(v, params);
  }

  stopAll(): void {
    for (const id of [...this.voices.keys()]) this.stop(id);
    this.generation.clear();
  }

  private apply(v: Voice, params: VoiceParams): void {
    v.gain.gain.value = dbToLinear(params.volumeDb);
    v.source.playbackRate.value = params.pitchScale;
    v.source.loop = params.loop;
  }
}
