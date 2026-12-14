import { Color, didYouMean, listOrNone } from "@loom/runtime";
import { decodePng, encodePng, newBitmap } from "./assets";
import { ProjectError } from "./project";

// ------------------------------------------------------------------ SVG

/** Rasterizes SVG markup to a PNG (resvg, loaded on first use). `width` scales it, keeping the aspect ratio. */
export async function svgToPng(svg: string, width?: number): Promise<{ png: Buffer; width: number; height: number }> {
  if (!/<svg[\s>]/i.test(svg)) throw new ProjectError(`That isn't SVG markup: it needs an <svg> element, e.g. <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">...</svg>.`);
  let Resvg: typeof import("@resvg/resvg-js").Resvg;
  try {
    ({ Resvg } = await import("@resvg/resvg-js"));
  } catch (e) {
    throw new ProjectError(`The SVG renderer (@resvg/resvg-js) couldn't load on this platform: ${(e as Error).message}. Run pnpm install, or write the art with pixel_sprite instead.`);
  }
  let r: InstanceType<typeof Resvg>;
  try {
    r = new Resvg(svg, { fitTo: width ? { mode: "width", value: width } : { mode: "original" }, background: "rgba(0,0,0,0)", font: { loadSystemFonts: true } });
  } catch (e) {
    throw new ProjectError(`The SVG doesn't parse: ${(e as Error).message}`);
  }
  const img = r.render();
  if (img.width === 0 || img.height === 0) throw new ProjectError(`The SVG has no size. Give the <svg> element width and height (or a viewBox and the width argument).`);
  if (img.width > 4096 || img.height > 4096) throw new ProjectError(`The SVG renders at ${img.width}x${img.height}, over the 4096 px limit. Pass a smaller width.`);
  // Re-encode through pngjs so files are plain RGBA like every other generated image.
  const bmp = decodePng(img.asPng(), "svg");
  return { png: encodePng(bmp), width: img.width, height: img.height };
}

// ------------------------------------------------------------------ pixel sprites

/** Built-in palettes. Characters 0-9 then a-v index into them; "." is always transparent. */
export const PALETTES: Record<string, string[]> = {
  // PICO-8 (16 colors).
  pico8: ["#000000", "#1d2b53", "#7e2553", "#008751", "#ab5236", "#5f574f", "#c2c3c7", "#fff1e8", "#ff004d", "#ffa300", "#ffec27", "#00e436", "#29adff", "#83769c", "#ff77a8", "#ffccaa"],
  // Sweetie 16 by GrafxKid.
  sweetie16: ["#1a1c2c", "#5d275d", "#b13e53", "#ef7d57", "#ffcd75", "#a7f070", "#38b764", "#257179", "#29366f", "#3b5dc9", "#41a6f6", "#73eff7", "#f4f4f4", "#94b0c2", "#566c86", "#333c57"],
  // Endesga 32 by Endesga.
  endesga32: [
    "#be4a2f", "#d77643", "#ead4aa", "#e4a672", "#b86f50", "#733e39", "#3e2731", "#a22633", "#e43b44", "#f77622", "#feae34", "#fee761", "#63c74d", "#3e8948", "#265c42", "#193c3e",
    "#124e89", "#0099db", "#2ce8f5", "#ffffff", "#c0cbdc", "#8b9bb4", "#5a6988", "#3a4466", "#262b44", "#181425", "#ff0044", "#68386c", "#b55088", "#f6757a", "#e8b796", "#c28569",
  ],
  // Game Boy greens, darkest first.
  gameboy: ["#0f380f", "#306230", "#8bac0f", "#9bbc0f"],
};

const INDEX_CHARS = "0123456789abcdefghijklmnopqrstuv";

export interface PixelSpriteSpec {
  /** One or more frames, each a list of equal-length rows of palette characters. */
  frames: string[][];
  /** A built-in palette name, or a map from characters to colors ("#rrggbb" or names). */
  palette: string | Record<string, string>;
  /** Integer upscale (1-16). Default 1: keep it 1 and set display.pixelArt so the engine scales crisply. */
  scale?: number;
}

/** Turns character grids into a PNG strip (one cell per frame), using only the palette's colors. */
export function pixelSprite(spec: PixelSpriteSpec): { png: Buffer; frameSize: [number, number]; colors: number } {
  const colors = new Map<string, [number, number, number, number]>();
  colors.set(".", [0, 0, 0, 0]);
  if (typeof spec.palette === "string") {
    const pal = PALETTES[spec.palette];
    if (!pal) throw new ProjectError(`No palette "${spec.palette}".${didYouMean(spec.palette, Object.keys(PALETTES))} Palettes: ${Object.keys(PALETTES).join(", ")}, or pass a map like {"k": "#000000", "r": "#e43b44"}.`);
    pal.forEach((hex, i) => colors.set(INDEX_CHARS[i]!, rgba(hex)));
  } else {
    for (const [ch, hex] of Object.entries(spec.palette)) {
      if ([...ch].length !== 1) throw new ProjectError(`Palette keys are single characters; got "${ch}".`);
      if (ch === ".") throw new ProjectError(`"." is always transparent; pick another character for ${hex}.`);
      colors.set(ch, rgba(hex));
    }
  }
  if (!spec.frames.length || !spec.frames[0]!.length) throw new ProjectError(`Give at least one frame with at least one row, e.g. [["..k..", ".kyk.", "..k.."]].`);
  const h = spec.frames[0]!.length;
  const w = [...spec.frames[0]![0]!].length;
  if (w > 256 || h > 256) throw new ProjectError(`Pixel sprites are at most 256x256 per frame (got ${w}x${h}).`);
  const scale = spec.scale ?? 1;
  if (!Number.isInteger(scale) || scale < 1 || scale > 16) throw new ProjectError(`scale must be a whole number from 1 to 16 (got ${scale}).`);
  const out = newBitmap(w * spec.frames.length * scale, h * scale);
  const used = new Set<string>();
  spec.frames.forEach((rows, f) => {
    if (rows.length !== h) throw new ProjectError(`Frame ${f} has ${rows.length} rows; frame 0 has ${h}. All frames must be the same size.`);
    rows.forEach((row, y) => {
      const chars = [...row];
      if (chars.length !== w) throw new ProjectError(`Frame ${f}, row ${y} is ${chars.length} characters wide; it must be ${w}: "${row}".`);
      chars.forEach((ch, x) => {
        const c = colors.get(ch);
        if (!c) {
          throw new ProjectError(
            `Frame ${f}, row ${y}, column ${x}: "${ch}" isn't in the palette. Use "." for transparent or one of: ${listOrNone([...colors.keys()].filter((k) => k !== "."), 40)}.`,
          );
        }
        if (ch !== ".") used.add(ch);
        for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) out.data.set(c, (((y * scale + sy) * out.width) + (f * w + x) * scale + sx) * 4);
      });
    });
  });
  return { png: encodePng(out), frameSize: [w * scale, h * scale], colors: used.size };
}

function rgba(s: string): [number, number, number, number] {
  const c = Color.parse(s);
  if (!c) throw new ProjectError(`"${s}" isn't a color. Use "#rrggbb", "#rrggbbaa" or a name like "red".`);
  return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255), Math.round(c.a * 255)];
}

// ------------------------------------------------------------------ sound effects (sfxr)

/**
 * sfxr parameters (DrPetter's sfxr, as in jsfxr): all 0..1 except where noted (slides and
 * the like go -1..1). Defaults describe a plain square-wave beep.
 */
export interface SfxParams {
  waveType: "square" | "sawtooth" | "sine" | "noise";
  attack: number;
  sustain: number;
  punch: number;
  decay: number;
  /** Start frequency (0..1; 0.3 is about 440 Hz). */
  frequency: number;
  /** Frequency floor: a slide stops here. */
  minFrequency: number;
  /** -1..1: pitch falls (negative) or rises over time. */
  slide: number;
  /** -1..1: change of the slide. */
  deltaSlide: number;
  vibratoDepth: number;
  vibratoSpeed: number;
  /** -1..1: pitch jump partway through (coins: positive). */
  arpeggioMod: number;
  arpeggioSpeed: number;
  /** Square wave duty (0..1). */
  duty: number;
  /** -1..1. */
  dutySweep: number;
  repeatSpeed: number;
  /** -1..1. */
  flangerOffset: number;
  /** -1..1. */
  flangerSweep: number;
  lowPassCutoff: number;
  /** -1..1. */
  lowPassSweep: number;
  lowPassResonance: number;
  highPassCutoff: number;
  /** -1..1. */
  highPassSweep: number;
  /** Master volume 0..1. */
  volume: number;
}

export const SFX_DEFAULTS: SfxParams = {
  waveType: "square",
  attack: 0,
  sustain: 0.3,
  punch: 0,
  decay: 0.4,
  frequency: 0.3,
  minFrequency: 0,
  slide: 0,
  deltaSlide: 0,
  vibratoDepth: 0,
  vibratoSpeed: 0,
  arpeggioMod: 0,
  arpeggioSpeed: 0,
  duty: 0,
  dutySweep: 0,
  repeatSpeed: 0,
  flangerOffset: 0,
  flangerSweep: 0,
  lowPassCutoff: 1,
  lowPassSweep: 0,
  lowPassResonance: 0,
  highPassCutoff: 0,
  highPassSweep: 0,
  volume: 0.5,
};

/** Seeded PRNG (mulberry32) so a preset + seed always gives the same sound. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SFX_PRESETS = ["pickup", "laser", "explosion", "powerup", "hit", "jump", "blip", "click"] as const;
export type SfxPreset = (typeof SFX_PRESETS)[number];

/** sfxr's generators, seeded: each seed is a different variation of the same kind of sound. */
export function sfxPreset(preset: SfxPreset, seed = 1): SfxParams {
  const r = rng(seed);
  const p: SfxParams = { ...SFX_DEFAULTS };
  switch (preset) {
    case "pickup":
      p.frequency = 0.4 + r() * 0.5;
      p.sustain = r() * 0.1;
      p.decay = 0.1 + r() * 0.4;
      p.punch = 0.3 + r() * 0.3;
      if (r() < 0.5) {
        p.arpeggioSpeed = 0.5 + r() * 0.2;
        p.arpeggioMod = 0.2 + r() * 0.4;
      }
      break;
    case "laser": {
      const w = Math.floor(r() * 3);
      p.waveType = w === 2 && r() < 0.5 ? "sine" : w === 1 ? "sawtooth" : "square";
      p.frequency = 0.5 + r() * 0.5;
      p.minFrequency = Math.max(0.2, p.frequency - 0.2 - r() * 0.6);
      p.slide = -0.15 - r() * 0.2;
      if (r() < 0.33) {
        p.frequency = 0.3 + r() * 0.6;
        p.minFrequency = r() * 0.1;
        p.slide = -0.35 - r() * 0.3;
      }
      if (r() < 0.5) {
        p.duty = r() * 0.5;
        p.dutySweep = r() * 0.2;
      } else {
        p.duty = 0.4 + r() * 0.5;
        p.dutySweep = -r() * 0.7;
      }
      p.sustain = 0.1 + r() * 0.2;
      p.decay = r() * 0.4;
      if (r() < 0.5) p.punch = r() * 0.3;
      if (r() < 0.33) {
        p.flangerOffset = r() * 0.2;
        p.flangerSweep = -r() * 0.2;
      }
      if (r() < 0.5) p.highPassCutoff = r() * 0.3;
      break;
    }
    case "explosion":
      p.waveType = "noise";
      if (r() < 0.5) {
        p.frequency = 0.1 + r() * 0.4;
        p.slide = -0.1 + r() * 0.4;
      } else {
        p.frequency = 0.2 + r() * 0.7;
        p.slide = -0.2 - r() * 0.2;
      }
      p.frequency *= p.frequency;
      if (r() < 0.2) p.slide = 0;
      if (r() < 0.33) p.repeatSpeed = 0.3 + r() * 0.5;
      p.sustain = 0.1 + r() * 0.3;
      p.decay = r() * 0.5;
      if (r() < 0.5) {
        p.flangerOffset = -0.3 + r() * 0.9;
        p.flangerSweep = -r() * 0.3;
      }
      p.punch = 0.2 + r() * 0.6;
      if (r() < 0.5) {
        p.vibratoDepth = r() * 0.7;
        p.vibratoSpeed = r() * 0.6;
      }
      if (r() < 0.33) {
        p.arpeggioSpeed = 0.6 + r() * 0.3;
        p.arpeggioMod = 0.8 - r() * 1.6;
      }
      break;
    case "powerup":
      if (r() < 0.5) p.waveType = "sawtooth";
      else p.duty = r() * 0.6;
      if (r() < 0.5) {
        p.frequency = 0.2 + r() * 0.3;
        p.slide = 0.1 + r() * 0.4;
        p.repeatSpeed = 0.4 + r() * 0.4;
      } else {
        p.frequency = 0.2 + r() * 0.3;
        p.slide = 0.05 + r() * 0.2;
        if (r() < 0.5) {
          p.vibratoDepth = r() * 0.7;
          p.vibratoSpeed = r() * 0.6;
        }
      }
      p.sustain = r() * 0.4;
      p.decay = 0.1 + r() * 0.4;
      break;
    case "hit":
      p.waveType = (["square", "sawtooth", "noise"] as const)[Math.floor(r() * 3)]!;
      if (p.waveType === "square") p.duty = r() * 0.6;
      p.frequency = 0.2 + r() * 0.6;
      p.slide = -0.3 - r() * 0.4;
      p.sustain = r() * 0.1;
      p.decay = 0.1 + r() * 0.2;
      if (r() < 0.5) p.highPassCutoff = r() * 0.3;
      break;
    case "jump":
      p.duty = r() * 0.6;
      p.frequency = 0.3 + r() * 0.3;
      p.slide = 0.1 + r() * 0.2;
      p.sustain = 0.1 + r() * 0.3;
      p.decay = 0.1 + r() * 0.2;
      if (r() < 0.5) p.highPassCutoff = r() * 0.3;
      if (r() < 0.5) p.lowPassCutoff = 1 - r() * 0.6;
      break;
    case "blip":
      p.waveType = r() < 0.5 ? "square" : "sawtooth";
      if (p.waveType === "square") p.duty = r() * 0.6;
      p.frequency = 0.2 + r() * 0.4;
      p.sustain = 0.1 + r() * 0.1;
      p.decay = r() * 0.2;
      p.highPassCutoff = 0.1;
      break;
    case "click":
      p.waveType = "noise";
      p.frequency = 0.6 + r() * 0.3;
      p.sustain = 0.01;
      p.decay = 0.05 + r() * 0.05;
      p.highPassCutoff = 0.2 + r() * 0.3;
      break;
  }
  return p;
}

const SAMPLE_RATE = 44100;

/**
 * Renders sfxr parameters to 16-bit mono PCM at 44.1 kHz (a port of sfxr's synth loop, with 8x
 * supersampling as in the original). Deterministic: the noise generator is seeded.
 */
export function renderSfx(params: SfxParams, seed = 1): Int16Array {
  const p = params;
  const r = rng(seed ^ 0x5f3759df);
  const waveIndex = ["square", "sawtooth", "sine", "noise"].indexOf(p.waveType);
  let fperiod = 100 / (p.frequency * p.frequency + 0.001);
  const fmaxperiod = 100 / (p.minFrequency * p.minFrequency + 0.001);
  let fslide = 1 - Math.pow(p.slide, 3) * 0.01;
  const fdslide = -Math.pow(p.deltaSlide, 3) * 0.000001;
  let squareDuty = 0.5 - p.duty * 0.5;
  const squareSlide = -p.dutySweep * 0.00005;
  let arpMod = p.arpeggioMod >= 0 ? 1 - Math.pow(p.arpeggioMod, 2) * 0.9 : 1 + Math.pow(p.arpeggioMod, 2) * 10;
  let arpTime = 0;
  let arpLimit = Math.floor(Math.pow(1 - p.arpeggioSpeed, 2) * 20000 + 32);
  if (p.arpeggioSpeed === 1) arpLimit = 0;
  const envLength = [Math.floor(p.attack * p.attack * 100000), Math.floor(p.sustain * p.sustain * 100000), Math.floor(p.decay * p.decay * 100000)];
  const total = envLength[0]! + envLength[1]! + envLength[2]!;
  const out = new Int16Array(Math.min(total, SAMPLE_RATE * 10));
  let fltp = 0;
  let fltdp = 0;
  let fltw = Math.pow(p.lowPassCutoff, 3) * 0.1;
  const fltwd = 1 + p.lowPassSweep * 0.0001;
  let fltdmp = 5 / (1 + Math.pow(p.lowPassResonance, 2) * 20) * (0.01 + fltw);
  if (fltdmp > 0.8) fltdmp = 0.8;
  let fltphp = 0;
  let flthp = Math.pow(p.highPassCutoff, 2) * 0.1;
  const flthpd = 1 + p.highPassSweep * 0.0003;
  let vibPhase = 0;
  const vibSpeed = Math.pow(p.vibratoSpeed, 2) * 0.01;
  const vibAmp = p.vibratoDepth * 0.5;
  let phaserOffset = Math.pow(p.flangerOffset, 2) * 1020 * Math.sign(p.flangerOffset);
  const phaserDelta = Math.pow(p.flangerSweep, 2) * Math.sign(p.flangerSweep);
  const phaserBuffer = new Float32Array(1024);
  let ipp = 0;
  const noise = new Float32Array(32);
  for (let i = 0; i < 32; i++) noise[i] = r() * 2 - 1;
  let repTime = 0;
  const repLimit = p.repeatSpeed === 0 ? 0 : Math.floor(Math.pow(1 - p.repeatSpeed, 2) * 20000 + 32);
  let phase = 0;
  let envStage = 0;
  let envTime = 0;
  const startPeriod = fperiod;
  const startSlide = fslide;
  const startArpMod = arpMod;
  for (let t = 0; t < out.length; t++) {
    if (repLimit !== 0 && ++repTime >= repLimit) {
      repTime = 0;
      fperiod = startPeriod;
      fslide = startSlide;
      arpMod = startArpMod;
      arpTime = 0;
    }
    if (arpLimit !== 0 && ++arpTime >= arpLimit) {
      arpLimit = 0;
      fperiod *= arpMod;
    }
    fslide += fdslide;
    fperiod *= fslide;
    if (fperiod > fmaxperiod) {
      fperiod = fmaxperiod;
      if (p.minFrequency > 0) break;
    }
    let rfperiod = fperiod;
    if (vibAmp > 0) {
      vibPhase += vibSpeed;
      rfperiod = fperiod * (1 + Math.sin(vibPhase) * vibAmp);
    }
    const period = Math.max(8, Math.floor(rfperiod));
    squareDuty = Math.min(0.5, Math.max(0, squareDuty + squareSlide));
    if (++envTime > envLength[envStage]!) {
      envTime = 0;
      while (++envStage < 3 && envLength[envStage] === 0);
      if (envStage >= 3) break;
    }
    const envLen = envLength[envStage]! || 1;
    const envVol = envStage === 0 ? envTime / envLen : envStage === 1 ? 1 + Math.pow(1 - envTime / envLen, 1) * 2 * p.punch : 1 - envTime / envLen;
    phaserOffset += phaserDelta;
    const iphase = Math.min(1023, Math.abs(Math.floor(phaserOffset)));
    if (flthpd !== 0) flthp = Math.min(0.1, Math.max(0.00001, flthp * flthpd));
    let sample = 0;
    for (let si = 0; si < 8; si++) {
      phase++;
      if (phase >= period) {
        phase %= period;
        if (waveIndex === 3) for (let i = 0; i < 32; i++) noise[i] = r() * 2 - 1;
      }
      const fp = phase / period;
      let s: number;
      if (waveIndex === 0) s = fp < squareDuty ? 0.5 : -0.5;
      else if (waveIndex === 1) s = 1 - fp * 2;
      else if (waveIndex === 2) s = Math.sin(fp * 2 * Math.PI);
      else s = noise[Math.floor((phase * 32) / period)]!;
      // Low-pass filter.
      const pp = fltp;
      fltw = Math.min(0.1, Math.max(0, fltw * fltwd));
      if (p.lowPassCutoff !== 1) {
        fltdp += (s - fltp) * fltw;
        fltdp -= fltdp * fltdmp;
      } else {
        fltp = s;
        fltdp = 0;
      }
      fltp += fltdp;
      // High-pass filter.
      fltphp += fltp - pp;
      fltphp -= fltphp * flthp;
      s = fltphp;
      // Flanger.
      phaserBuffer[ipp & 1023] = s;
      s += phaserBuffer[(ipp - iphase + 1024) & 1023]!;
      ipp = (ipp + 1) & 1023;
      sample += s * envVol;
    }
    const v = Math.max(-1, Math.min(1, (sample / 8) * p.volume * 2));
    out[t] = Math.round(v * 32767);
  }
  // Trim trailing silence after an early stop (min frequency reached).
  let end = out.length;
  while (end > 0 && out[end - 1] === 0) end--;
  return out.subarray(0, Math.max(end, 1));
}

/** Wraps 16-bit mono samples in a WAV file. */
export function wavFile(samples: Int16Array, rate = SAMPLE_RATE): Buffer {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + samples.length * 2, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(samples[i]!, 44 + i * 2);
  return b;
}

/** Peak level of the samples (0..1), to tell an agent whether a sound is audible. */
export function peak(samples: Int16Array): number {
  let m = 0;
  for (const s of samples) m = Math.max(m, Math.abs(s));
  return m / 32767;
}
