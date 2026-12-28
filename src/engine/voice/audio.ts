// Audio for voice input (decision 0034): 16 kHz mono samples, the WAV the engine reads, silence trimming and the mic button's "they stopped talking".
// Pure: the panel page and the bench both use it.

export const RATE = 16_000;
/** The longest one recording: whisper reads 30 seconds at a time and a question is far shorter. */
export const MAX_SECONDS = 30;

/** A 16-bit mono PCM WAV file. */
export function encodeWav(samples: Float32Array, rate = RATE): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(out.buffer);
  const tag = (at: number, text: string): void => {
    for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i);
  };
  tag(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, Math.round(v < 0 ? v * 32768 : v * 32767), true);
  }
  return out;
}

/** Read a 16-bit PCM WAV (mixed down to mono). Throws on anything else. */
export function decodeWav(data: Uint8Array): { samples: Float32Array; rate: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (at: number): string => String.fromCharCode(...data.subarray(at, at + 4));
  if (data.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("not a WAV file");
  let channels = 0;
  let rate = 0;
  let bits = 0;
  for (let at = 12; at + 8 <= data.length; ) {
    const size = view.getUint32(at + 4, true);
    if (tag(at) === "fmt ") {
      channels = view.getUint16(at + 10, true);
      rate = view.getUint32(at + 12, true);
      bits = view.getUint16(at + 22, true);
    } else if (tag(at) === "data") {
      if (bits !== 16 || !channels) throw new Error("only 16-bit PCM WAV is read");
      const frames = Math.floor(Math.min(size, data.length - at - 8) / (2 * channels));
      const samples = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += view.getInt16(at + 8 + (i * channels + c) * 2, true);
        samples[i] = sum / channels / 32768;
      }
      return { samples, rate };
    }
    at += 8 + size + (size % 2);
  }
  throw new Error("the WAV file has no audio");
}

const FRAME_SECONDS = 0.02;
/** Quieter than this is never speech (about -48 dBFS). */
const FLOOR = 0.004;

export function rms(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i]! * samples[i]!;
  return to > from ? Math.sqrt(sum / (to - from)) : 0;
}

/**
 * The recording without its leading and trailing silence (a quarter second is kept on each side), or undefined when there is nothing that sounds like
 * speech in it: whisper makes words up for silence, so silence is never sent to it.
 */
export function trimSilence(samples: Float32Array, rate = RATE): Float32Array | undefined {
  const frame = Math.round(rate * FRAME_SECONDS);
  const levels: number[] = [];
  for (let at = 0; at + frame <= samples.length; at += frame) levels.push(rms(samples, at, at + frame));
  if (!levels.length) return undefined;
  const sorted = [...levels].sort((a, b) => a - b);
  // The level of the room: the quiet tenth. Speech stands well above it (and above the loudest part, in a recording with no quiet at all).
  const noise = sorted[Math.floor(sorted.length * 0.1)]!;
  const peak = sorted[sorted.length - 1]!;
  const threshold = Math.max(FLOOR, Math.min(noise * 3, peak * 0.15));
  const loud = levels.map((l) => l > threshold);
  // A single loud frame is a click (the key being pressed), not a word.
  const first = loud.findIndex((l, i) => l && loud[i + 1] && loud[i + 2]);
  if (first < 0) return undefined;
  let last = loud.length - 1;
  while (last > first && !(loud[last] && loud[last - 1] && loud[last - 2])) last--;
  const pad = Math.round(rate * 0.25);
  return samples.subarray(Math.max(0, first * frame - pad), Math.min(samples.length, (last + 1) * frame + pad));
}

/** Stops a mic-button recording: a second and a half of quiet after speech, or eight seconds with none. Feed it the level of each short stretch. */
export class SilenceStop {
  private noise = FLOOR / 2;
  private loudSince: number | undefined;
  private quietSince: number | undefined;
  private heard = false;
  private start: number | undefined;
  constructor(
    private readonly quietMs = 1500,
    private readonly nothingMs = 8000,
  ) {}
  /** True when the recording should end. `now` in ms. */
  update(level: number, now: number): boolean {
    this.start ??= now;
    const loud = level > Math.max(FLOOR * 2, this.noise * 3);
    if (!loud) this.noise = this.noise * 0.9 + level * 0.1;
    if (loud) {
      this.loudSince ??= now;
      this.quietSince = undefined;
      if (now - this.loudSince >= 100) this.heard = true;
    } else {
      this.loudSince = undefined;
      this.quietSince ??= now;
    }
    if (this.heard) return this.quietSince !== undefined && now - this.quietSince >= this.quietMs;
    return now - this.start >= this.nothingMs;
  }
}
