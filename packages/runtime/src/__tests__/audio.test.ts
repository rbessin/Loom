import { describe, expect, test } from "vitest";
import { AudioStreamPlayer, audioLength, instantiateScene, NodeRegistry, NullAudioBackend, registerBuiltins, ResourceLibrary, SceneTree, serializeScene, type SceneFile } from "../index";

/** A silent 16-bit mono PCM WAV of `seconds` at `rate` Hz. */
export function wav(seconds: number, rate = 8000): Uint8Array {
  const n = Math.round(seconds * rate);
  const b = new Uint8Array(44 + n * 2);
  const dv = new DataView(b.buffer);
  const tag = (at: number, s: string) => [...s].forEach((c, i) => (b[at + i] = c.charCodeAt(0)));
  tag(0, "RIFF");
  dv.setUint32(4, 36 + n * 2, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  tag(36, "data");
  dv.setUint32(40, n * 2, true);
  return b;
}

/** Two Ogg pages: a Vorbis identification header (44.1 kHz) and a last page at `samples`. */
function ogg(samples: number): Uint8Array {
  const page = (granule: number, packet: Uint8Array) => {
    const b = new Uint8Array(27 + 1 + packet.length);
    const dv = new DataView(b.buffer);
    b.set([0x4f, 0x67, 0x67, 0x53]);
    dv.setUint32(6, granule, true);
    b[26] = 1;
    b[27] = packet.length;
    b.set(packet, 28);
    return b;
  };
  const id = new Uint8Array(30);
  id.set([1, ..."vorbis"].map((c) => (typeof c === "string" ? c.charCodeAt(0) : c)));
  new DataView(id.buffer).setUint32(12, 44100, true);
  const a = page(0, id);
  const z = page(samples, new Uint8Array(4));
  const out = new Uint8Array(a.length + z.length);
  out.set(a);
  out.set(z, a.length);
  return out;
}

function makeTree(): { tree: SceneTree; audio: NullAudioBackend } {
  const resources = new ResourceLibrary();
  resources.setAudioLength("res://assets/jump.wav", 0.5);
  resources.setAudioLength("res://assets/song.mp3", null);
  const audio = new NullAudioBackend();
  return { tree: new SceneTree({ resources, audio }), audio };
}

function addPlayer(tree: SceneTree, props: Partial<AudioStreamPlayer> = {}): AudioStreamPlayer {
  const p = new AudioStreamPlayer("Sfx");
  p.stream = "res://assets/jump.wav";
  Object.assign(p, props);
  tree.changeSceneToNode(p);
  return p;
}

describe("audioLength", () => {
  test("reads WAV and Ogg Vorbis durations from headers", () => {
    expect(audioLength(wav(0.5))).toBeCloseTo(0.5, 6);
    expect(audioLength(ogg(88200))).toBeCloseTo(2, 6);
    expect(audioLength(new Uint8Array([0xff, 0xfb, 0x90, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
});

describe("AudioStreamPlayer", () => {
  test("plays, tracks position by frame time and emits finished at the end", () => {
    const { tree, audio } = makeTree();
    const p = addPlayer(tree);
    let finished = 0;
    p.finished.connect(() => finished++);
    p.play();
    expect(audio.plays).toEqual([{ id: expect.any(Number), stream: "res://assets/jump.wav", fromPosition: 0, params: { volumeDb: 0, pitchScale: 1, loop: false } }]);
    tree.step(29);
    expect(p.playing).toBe(true);
    expect(p.getPlaybackPosition()).toBeCloseTo(29 / 60, 6);
    tree.step(1);
    expect(p.playing).toBe(false);
    expect(finished).toBe(1);
    expect(audio.active.size).toBe(0);
  });

  test("pitchScale changes speed; loop wraps without finishing", () => {
    const { tree } = makeTree();
    const fast = addPlayer(tree, { pitchScale: 2, loop: true });
    let finished = 0;
    fast.finished.connect(() => finished++);
    fast.play();
    tree.step(20);
    expect(fast.getPlaybackPosition()).toBeCloseTo((40 / 60) % 0.5, 6);
    expect(fast.playing).toBe(true);
    expect(finished).toBe(0);
  });

  test("autoplay, stop, leaving the tree, and unknown lengths", () => {
    const { tree, audio } = makeTree();
    const p = addPlayer(tree, { autoplay: true });
    expect(p.playing).toBe(true);
    p.stop();
    expect(p.playing).toBe(false);
    expect(audio.active.size).toBe(0);
    p.stream = "res://assets/song.mp3";
    p.play();
    tree.step(600);
    expect(p.playing).toBe(true);
    expect(p.getStreamLength()).toBeNull();
    p.queueFree();
    tree.step(1);
    expect(audio.active.size).toBe(0);
  });

  test("a missing sound is logged with the closest name", () => {
    const { tree } = makeTree();
    const p = addPlayer(tree, { stream: "res://assets/jmup.wav" });
    p.play();
    const errors = tree.logger.getEntries(0, "error");
    expect(errors[0]!.message).toMatch(/sound "res:\/\/assets\/jmup.wav" isn't in the project. Did you mean "res:\/\/assets\/jump.wav"\?/);
  });

  test("props round-trip through a scene file", () => {
    const registry = registerBuiltins(new NodeRegistry());
    const file: SceneFile = {
      format: "loom.scene",
      version: 1,
      nodes: [{ id: "aaaaaaaa", name: "Music", type: "AudioStreamPlayer", props: { stream: "res://assets/song.ogg", volumeDb: -6, pitchScale: 1.5, autoplay: true, loop: true } }],
      connections: [],
    };
    const ctx = { registry, editMode: true, loadScene: () => file };
    const { root } = instantiateScene(file, ctx);
    expect(serializeScene(root, ctx).nodes[0]!.props).toEqual(file.nodes[0]!.props);
    // Edit mode plays nothing.
    const tree = new SceneTree({ editMode: true, audio: new NullAudioBackend() });
    tree.changeSceneToNode(root);
    expect((tree.audio as NullAudioBackend).plays).toHaveLength(0);
  });
});
