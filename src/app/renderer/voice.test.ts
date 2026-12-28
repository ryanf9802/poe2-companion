import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SECONDS, RATE } from "../../engine/voice/audio";
import { PREVIEW_MS, voiceInput, type VoiceStatus } from "./voice";
import type { Mic } from "./microphone";

const tone = (seconds: number): Float32Array => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => 0.3 * Math.sin(i / 10));

/** A request the test answers when it likes. */
function answers<T>() {
  const waiting: Array<{ resolve: (v: T) => void; reject: (e: Error) => void }> = [];
  const ask = vi.fn((_wav: Uint8Array) => new Promise<T>((resolve, reject) => waiting.push({ resolve, reject })));
  return { ask, waiting };
}

async function setUp(options: { prepare?: Promise<{ ok: boolean }>; audio?: () => Float32Array } = {}) {
  const preview = answers<{ ok: boolean; text?: string }>();
  const final = answers<{ ok: boolean; text?: string }>();
  const states: VoiceStatus[] = [];
  const heard: string[] = [];
  const started = Date.now();
  // Half a second of speech for every second that passes is plenty: it grows with each tick.
  const audio = options.audio ?? (() => tone((Date.now() - started) / 1000));
  const mic: Mic = async () => ({ sofar: async () => audio(), stop: async () => tone(2), abort: () => undefined });
  const voice = voiceInput({
    mic: () => mic,
    prepare: () => options.prepare ?? Promise.resolve({ ok: true }),
    preview: preview.ask,
    transcribe: final.ask,
    status: (s) => states.push(s),
    heard: (text) => heard.push(text),
  });
  voice.start("hold");
  await vi.advanceTimersByTimeAsync(0);
  const shown = () => states.at(-1)!.preview;
  const tick = (n = 1) => vi.advanceTimersByTimeAsync(PREVIEW_MS * n);
  return { voice, preview, final, heard, shown, tick, states };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("voice previews", () => {
  it("asks about every 700 ms and shows what comes back", async () => {
    const t = await setUp();
    await t.tick();
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
    t.preview.waiting[0]!.resolve({ ok: true, text: "does this" });
    await t.tick();
    expect(t.shown()).toBe("does this");
    expect(t.preview.ask).toHaveBeenCalledTimes(2);
  });

  it("keeps one request in flight and skips the ticks while it is", async () => {
    const t = await setUp();
    await t.tick(5);
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
    t.preview.waiting[0]!.resolve({ ok: true, text: "one" });
    await t.tick();
    expect(t.preview.ask).toHaveBeenCalledTimes(2);
  });

  it("waits for half a second of audio, and for speech in it", async () => {
    let audio = tone(0.4);
    const t = await setUp({ audio: () => audio });
    await t.tick(2);
    audio = new Float32Array(RATE * 2);
    await t.tick(2);
    expect(t.preview.ask).not.toHaveBeenCalled();
    audio = tone(1);
    await t.tick();
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
  });

  it("does not ask again when nothing more has been said", async () => {
    const t = await setUp({ audio: () => tone(1) });
    await t.tick();
    t.preview.waiting[0]!.resolve({ ok: true, text: "one" });
    await t.tick(4);
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
  });

  it("asks nothing while the engine is being got ready, and queues nothing", async () => {
    let ready!: (v: { ok: boolean }) => void;
    const t = await setUp({ prepare: new Promise((r) => (ready = r)) });
    await t.tick(5);
    expect(t.preview.ask).not.toHaveBeenCalled();
    ready({ ok: true });
    await t.tick();
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
  });

  it("carries on silently when one fails", async () => {
    const t = await setUp();
    await t.tick();
    t.preview.waiting[0]!.reject(new Error("no"));
    await t.tick();
    t.preview.waiting[1]!.resolve({ ok: false });
    await t.tick();
    expect(t.preview.ask).toHaveBeenCalledTimes(3);
    expect(t.states.at(-1)).toMatchObject({ listening: "hold", preview: "" });
    expect(t.states.at(-1)!.text).toMatch(/Listening/);
  });

  it("keeps the preview marked as finishing after the release, and lets the final win over a late one", async () => {
    const t = await setUp();
    await t.tick();
    t.preview.waiting[0]!.resolve({ ok: true, text: "does this" });
    await t.tick();
    t.voice.stop();
    await t.tick(0);
    expect(t.shown()).toBe("does this …");
    // The second preview, still in flight, answers before the final does.
    t.preview.waiting[1]!.resolve({ ok: true, text: "stale" });
    await t.tick(0);
    expect(t.shown()).toBe("does this …");
    t.final.waiting[0]!.resolve({ ok: true, text: "does this work" });
    await t.tick(3);
    expect(t.heard).toEqual(["does this work"]);
    expect(t.shown()).toBe("");
    expect(t.preview.ask).toHaveBeenCalledTimes(2);
  });

  it("drops a preview that answers after the final", async () => {
    const t = await setUp();
    await t.tick();
    t.voice.stop();
    await t.tick(0);
    t.final.waiting[0]!.resolve({ ok: true, text: "final" });
    await t.tick(0);
    t.preview.waiting[0]!.resolve({ ok: true, text: "stale" });
    await t.tick(0);
    expect([t.heard, t.shown()]).toEqual([["final"], ""]);
  });

  it("clears the preview when cancelled, and stops at the cap", async () => {
    const t = await setUp();
    await t.tick();
    t.preview.waiting[0]!.resolve({ ok: true, text: "words" });
    await t.tick(0);
    t.voice.cancel();
    expect(t.shown()).toBe("");
    const u = await setUp();
    await vi.advanceTimersByTimeAsync(MAX_SECONDS * 1000);
    u.preview.waiting[0]?.resolve({ ok: true, text: "late" });
    const asked = u.preview.ask.mock.calls.length;
    await u.tick(5);
    expect(u.preview.ask.mock.calls.length).toBe(asked);
    expect(u.final.ask).toHaveBeenCalledTimes(1);
  });
});
