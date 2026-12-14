/**
 * Duration in seconds of a WAV (PCM) or Ogg (Vorbis or Opus) file, read from its headers without
 * decoding. Returns null for other formats (MP3) or files it can't parse. Pure byte parsing, so the
 * bridge, the editor and exports compute the same lengths.
 */
export function audioLength(bytes: Uint8Array): number | null {
  if (bytes.length < 12) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number, n = 4) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (tag(0) === "RIFF" && tag(8) === "WAVE") return wavLength(bytes, dv);
  if (tag(0) === "OggS") return oggLength(bytes, dv);
  return null;
}

function wavLength(bytes: Uint8Array, dv: DataView): number | null {
  let byteRate = 0;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = String.fromCharCode(...bytes.subarray(at, at + 4));
    const size = dv.getUint32(at + 4, true);
    if (id === "fmt " && at + 16 <= bytes.length) byteRate = dv.getUint32(at + 16, true);
    if (id === "data") return byteRate > 0 ? Math.min(size, bytes.length - at - 8) / byteRate : null;
    at += 8 + size + (size % 2);
  }
  return null;
}

function oggLength(bytes: Uint8Array, dv: DataView): number | null {
  // The first page's packet says the codec and sample rate.
  const segments = bytes[26] ?? 0;
  const body = 27 + segments;
  let rate = 0;
  let preSkip = 0;
  const head = String.fromCharCode(...bytes.subarray(body, body + 8));
  if (head.slice(1, 7) === "vorbis" && bytes[body] === 1) rate = dv.getUint32(body + 12, true);
  else if (head === "OpusHead") {
    rate = 48000;
    preSkip = dv.getUint16(body + 10, true);
  }
  if (!rate) return null;
  // The last page's granule position is the total sample count.
  for (let at = bytes.length - 27; at >= 0; at--) {
    if (bytes[at] === 0x4f && bytes[at + 1] === 0x67 && bytes[at + 2] === 0x67 && bytes[at + 3] === 0x53) {
      const lo = dv.getUint32(at + 6, true);
      const hi = dv.getUint32(at + 10, true);
      if (lo === 0xffffffff && hi === 0xffffffff) continue;
      return Math.max(0, hi * 2 ** 32 + lo - preSkip) / rate;
    }
  }
  return null;
}

/** Audio files the engine can play (by extension). */
export function isAudioPath(p: string): boolean {
  return /\.(wav|ogg|mp3)$/i.test(p);
}
