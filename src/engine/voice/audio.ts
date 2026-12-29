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
 * Louder than this is speech, going by the levels of a recording so far (one per short stretch). The level of the room is the quiet tenth: speech
 * stands well above it (and above the loudest part, in a recording with no quiet at all). The trimming and the preview's pauses both use it.
 */
export function speechThreshold(levels: readonly number[]): number {
  const sorted = [...levels].sort((a, b) => a - b);
  const noise = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  const peak = sorted.at(-1) ?? 0;
  return Math.max(FLOOR, Math.min(noise * 3, peak * 0.15));
}

/** The silence kept before the first speech and after the last: a soft "t" or "h" is quieter than the threshold and comes before it. */
export const PAD_SECONDS = 0.25;

/**
 * The recording without its leading and trailing silence (`PAD_SECONDS` is kept on each side), or undefined when there is nothing that sounds like
 * speech in it: whisper makes words up for silence, so silence is never sent to it.
 */
export function trimSilence(samples: Float32Array, rate = RATE): Float32Array | undefined {
  const found = speechSpan(samples, rate);
  if (!found) return undefined;
  const pad = Math.round(rate * PAD_SECONDS);
  return samples.subarray(Math.max(0, found.from - pad), Math.min(samples.length, found.to + pad));
}

/** Where the speech starts and ends (sample positions), or undefined when nothing sounds like speech. */
export function speechSpan(samples: Float32Array, rate = RATE): { from: number; to: number } | undefined {
  const frame = Math.round(rate * FRAME_SECONDS);
  const levels: number[] = [];
  for (let at = 0; at + frame <= samples.length; at += frame) levels.push(rms(samples, at, at + frame));
  if (!levels.length) return undefined;
  const threshold = speechThreshold(levels);
  const loud = levels.map((l) => l > threshold);
  // A single loud frame is a click (the key being pressed), not a word.
  const first = loud.findIndex((l, i) => l && loud[i + 1] && loud[i + 2]);
  if (first < 0) return undefined;
  let last = loud.length - 1;
  while (last > first && !(loud[last] && loud[last - 1] && loud[last - 2])) last--;
  return { from: first * frame, to: (last + 1) * frame };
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

/** A pause this long after new speech is a moment to show what has been heard. */
export const PAUSE_MS = 400;
/** Talking this long without such a pause gets a preview anyway. */
export const NONSTOP_MS = 2000;
/** There is no preview before this much has been said. */
export const PREVIEW_MIN_SPEECH_MS = 500;

/**
 * When to write down the recording so far: at a pause after something new was said, or after two seconds of talking with none. Feed it the level of
 * each short stretch as it is recorded (every twentieth of a second); silence alone never makes it due again.
 */
export class PauseTrigger {
  private readonly frames: { level: number; at: number; ms: number }[] = [];
  /** Frames before this one have been in a preview. */
  private taken = 0;

  hear(level: number, now: number): void {
    const last = this.frames.at(-1);
    this.frames.push({ level, at: now, ms: last ? Math.min(now - last.at, 100) : 50 });
  }

  due(): boolean {
    const threshold = speechThreshold(this.frames.map((f) => f.level));
    const loud = this.frames.map((f) => f.level > threshold);
    let spoken = 0;
    let fresh: number | undefined;
    let lastLoud = 0;
    for (let i = 0; i < this.frames.length; i++) {
      if (!loud[i]) continue;
      spoken += this.frames[i]!.ms;
      lastLoud = this.frames[i]!.at;
      // Two in a row: one loud stretch alone is a click.
      if (fresh === undefined && i >= this.taken && loud[i + 1]) fresh = this.frames[i]!.at;
    }
    if (spoken < PREVIEW_MIN_SPEECH_MS || fresh === undefined) return false;
    const now = this.frames.at(-1)!.at;
    return now - lastLoud >= PAUSE_MS || now - fresh >= NONSTOP_MS;
  }

  /** A preview of everything heard so far has been asked for. */
  took(): void {
    this.taken = this.frames.length;
  }
}
