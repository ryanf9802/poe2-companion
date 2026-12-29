import { describe, expect, it } from "vitest";
import { decodeWav, encodeWav, RATE, SilenceStop, speechSpan, trimSilence } from "./audio";

const tone = (seconds: number, level = 0.3): Float32Array => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => level * Math.sin((2 * Math.PI * 220 * i) / RATE));
const quiet = (seconds: number): Float32Array => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => (i % 2 ? 0.0005 : -0.0005));
const join = (...parts: Float32Array[]): Float32Array => Float32Array.from(parts.flatMap((p) => Array.from(p)));

describe("WAV", () => {
  it("round-trips 16-bit mono", () => {
    const wav = encodeWav(Float32Array.from([0, 0.5, -0.5, 1, -1, 2]));
    expect(wav.length).toBe(44 + 12);
    const { samples, rate } = decodeWav(wav);
    expect(rate).toBe(RATE);
    expect(Array.from(samples).map((v) => Math.round(v * 100) / 100)).toEqual([0, 0.5, -0.5, 1, -1, 1]);
  });
  it("refuses other files", () => {
    expect(() => decodeWav(new Uint8Array(100))).toThrow();
  });
});

describe("trimSilence", () => {
  it("cuts the silence at both ends and keeps a margin", () => {
    const out = trimSilence(join(quiet(2), tone(1), quiet(3)))!;
    expect(out.length / RATE).toBeGreaterThanOrEqual(1.45);
    expect(out.length / RATE).toBeLessThanOrEqual(1.56);
  });
  it("keeps a soft sound just before the first loud one", () => {
    // A quiet "t", under the threshold, 200 ms before the vowel.
    const out = trimSilence(join(quiet(1), tone(0.05, 0.006), quiet(0.15), tone(1), quiet(1)))!;
    expect(out.length / RATE).toBeGreaterThanOrEqual(1.2 + 0.25);
    expect(Math.max(...out.subarray(0, RATE * 0.1).map(Math.abs))).toBeGreaterThan(0.004);
  });
  it("says where the speech is", () => {
    expect(speechSpan(join(quiet(0.5), tone(1), quiet(0.5)))).toEqual({ from: RATE * 0.5, to: RATE * 1.5 });
  });
  it("finds nothing in silence, a click, or nothing at all", () => {
    expect(trimSilence(quiet(2))).toBeUndefined();
    expect(trimSilence(join(quiet(1), tone(0.02), quiet(1)))).toBeUndefined();
    expect(trimSilence(new Float32Array(0))).toBeUndefined();
  });
  it("keeps speech with no silence around it", () => {
    expect(trimSilence(tone(1))!.length).toBe(RATE);
  });
  it("keeps quiet speech over a quieter room", () => {
    expect(trimSilence(join(quiet(1), tone(1, 0.02), quiet(1)))).toBeDefined();
  });
});

describe("SilenceStop", () => {
  const run = (levels: Array<[ms: number, level: number]>): number | undefined => {
    const stop = new SilenceStop();
    let now = 0;
    for (const [ms, level] of levels) for (const end = now + ms; now < end; now += 50) if (stop.update(level, now)) return now;
    return undefined;
  };
  it("stops a while after the talking does, not in a short pause", () => {
    expect(run([[1000, 0.2], [800, 0.001], [1000, 0.2], [3000, 0.001]])).toBe(4300);
  });
  it("gives up when nothing is said", () => {
    expect(run([[20_000, 0.001]])).toBe(8000);
  });
  it("goes on while the talking does", () => {
    expect(run([[20_000, 0.2]])).toBeUndefined();
  });
});
