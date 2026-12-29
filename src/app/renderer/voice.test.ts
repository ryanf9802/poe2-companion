import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SECONDS, NONSTOP_MS, PAUSE_MS, RATE } from "../../engine/voice/audio";
import { ARMED_MS, voiceInput, type VoiceStatus } from "./voice";
import type { Mic } from "./microphone";

const tone = (seconds: number): Float32Array => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => 0.3 * Math.sin(i / 10));

/** A request the test answers when it likes. */
function answers<T>() {
  const waiting: Array<{ resolve: (v: T) => void; reject: (e: Error) => void }> = [];
  const ask = vi.fn((_wav: Uint8Array) => new Promise<T>((resolve, reject) => waiting.push({ resolve, reject })));
  return { ask, waiting };
}

async function setUp(options: { prepare?: Promise<{ ok: boolean }> } = {}) {
  const preview = answers<{ ok: boolean; text?: string }>();
  const final = answers<{ ok: boolean; text?: string }>();
  const states: VoiceStatus[] = [];
  const heard: string[] = [];
  let level: (value: number, now: number) => void = () => undefined;
  const mic: Mic = async (on) => {
    level = on;
    return { sofar: async () => tone(2), stop: async () => tone(2), abort: () => undefined };
  };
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
  /** This long of talking or of quiet, as the microphone reports it: a level every 50 ms. */
  const sound = async (ms: number, value: number) => {
    for (let at = 0; at < ms; at += 50) {
      await vi.advanceTimersByTimeAsync(50);
      level(value, Date.now());
    }
  };
  const talk = (ms: number) => sound(ms, 0.2);
  const pause = (ms: number) => sound(ms, 0.001);
  const shown = () => states.at(-1)!.preview;
  const settle = () => vi.advanceTimersByTimeAsync(0);
  return { voice, preview, final, heard, shown, states, talk, pause, settle };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("voice previews", () => {
  it("asks at a pause after speech, and shows what comes back", async () => {
    const t = await setUp();
    await t.talk(800);
    await t.pause(PAUSE_MS - 100);
    expect(t.preview.ask).not.toHaveBeenCalled();
    await t.pause(150);
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
    t.preview.waiting[0]!.resolve({ ok: true, text: "does this" });
    await t.settle();
    expect(t.shown()).toBe("does this");
  });

  it("asks during nonstop talking after two seconds, and again two seconds later", async () => {
    const t = await setUp();
    await t.talk(NONSTOP_MS - 100);
    expect(t.preview.ask).not.toHaveBeenCalled();
    await t.talk(200);
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
    t.preview.waiting[0]!.resolve({ ok: true, text: "one" });
    await t.talk(NONSTOP_MS - 200);
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
    await t.talk(400);
    expect(t.preview.ask).toHaveBeenCalledTimes(2);
  });

  it("is not set off again by silence, or by a click", async () => {
    const t = await setUp();
    await t.talk(800);
    await t.pause(600);
    t.preview.waiting[0]!.resolve({ ok: true, text: "one" });
    await t.pause(3000);
    await t.talk(50);
    await t.pause(3000);
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
  });

  it("waits for half a second of speech", async () => {
    const t = await setUp();
    await t.pause(1000);
    await t.talk(300);
    await t.pause(3000);
    expect(t.preview.ask).not.toHaveBeenCalled();
    await t.talk(300);
    await t.pause(500);
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
  });

  it("keeps one request in flight, and takes the next pause after it", async () => {
    const t = await setUp();
    await t.talk(800);
    await t.pause(500);
    await t.talk(3000);
    await t.pause(600);
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
    t.preview.waiting[0]!.resolve({ ok: true, text: "one" });
    await t.pause(100);
    expect(t.preview.ask).toHaveBeenCalledTimes(2);
  });

  it("asks nothing while the engine is being got ready, and queues nothing", async () => {
    let ready!: (v: { ok: boolean }) => void;
    const t = await setUp({ prepare: new Promise((r) => (ready = r)) });
    await t.talk(800);
    await t.pause(3000);
    expect(t.preview.ask).not.toHaveBeenCalled();
    ready({ ok: true });
    await t.pause(100);
    expect(t.preview.ask).toHaveBeenCalledTimes(1);
  });

  it("carries on silently when one fails", async () => {
    const t = await setUp();
    await t.talk(800);
    await t.pause(500);
    t.preview.waiting[0]!.reject(new Error("no"));
    await t.talk(300);
    await t.pause(500);
    t.preview.waiting[1]!.resolve({ ok: false });
    await t.talk(300);
    await t.pause(500);
    expect(t.preview.ask).toHaveBeenCalledTimes(3);
    expect(t.states.at(-1)).toMatchObject({ listening: "hold", preview: "" });
    expect(t.states.at(-1)!.text).toMatch(/Listening/);
  });

  it("keeps the preview marked as finishing after the release, and lets the final win over a late one", async () => {
    const t = await setUp();
    await t.talk(800);
    await t.pause(500);
    t.preview.waiting[0]!.resolve({ ok: true, text: "does this" });
    await t.talk(800);
    await t.pause(500);
    t.voice.stop();
    await t.settle();
    expect(t.shown()).toBe("does this …");
    // The second preview, still in flight, answers before the final does.
    t.preview.waiting[1]!.resolve({ ok: true, text: "stale" });
    await t.settle();
    expect(t.shown()).toBe("does this …");
    t.final.waiting[0]!.resolve({ ok: true, text: "does this work" });
    await t.settle();
    expect([t.heard, t.shown()]).toEqual([["does this work"], ""]);
    await t.talk(3000);
    expect(t.preview.ask).toHaveBeenCalledTimes(2);
  });

  it("skips a preview that was waiting for its moment at the release, and drops one answering after the final", async () => {
    const t = await setUp();
    await t.talk(800);
    await t.pause(500);
    await t.talk(800);
    t.voice.stop();
    await t.settle();
    t.final.waiting[0]!.resolve({ ok: true, text: "final" });
    await t.settle();
    t.preview.waiting[0]!.resolve({ ok: true, text: "stale" });
    await t.pause(600);
    expect([t.preview.ask.mock.calls.length, t.heard, t.shown()]).toEqual([1, ["final"], ""]);
  });

  it("clears the preview when cancelled, and stops at the cap", async () => {
    const t = await setUp();
    await t.talk(800);
    await t.pause(500);
    t.preview.waiting[0]!.resolve({ ok: true, text: "words" });
    await t.settle();
    t.voice.cancel();
    expect(t.shown()).toBe("");
    const u = await setUp();
    await vi.advanceTimersByTimeAsync(MAX_SECONDS * 1000);
    await u.talk(3000);
    expect(u.preview.ask).not.toHaveBeenCalled();
    expect(u.final.ask).toHaveBeenCalledTimes(1);
  });
});

describe("recording from the moment the key goes down", () => {
  function build(options: { broken?: boolean; slow?: boolean } = {}) {
    const samples = tone(2);
    const recording = { sofar: vi.fn(async () => samples), stop: vi.fn(async () => samples), abort: vi.fn() };
    let level: (value: number, now: number) => void = () => undefined;
    let opened!: () => void;
    const mic = vi.fn<Mic>(async (on) => {
      level = on;
      if (options.slow) await new Promise<void>((r) => (opened = r));
      if (options.broken) throw new Error("none");
      return recording;
    });
    const deps = {
      mic: () => mic,
      prepare: vi.fn(async () => ({ ok: true })),
      preview: vi.fn(async () => ({ ok: true, text: "p" })),
      transcribe: vi.fn(async (_wav: Uint8Array) => ({ ok: true, text: "words" })),
      status: vi.fn<(s: VoiceStatus) => void>(),
      heard: vi.fn(),
      measured: vi.fn(),
      keep: vi.fn(),
    };
    const voice = voiceInput(deps);
    const talk = async (ms: number) => {
      for (let at = 0; at < ms; at += 50) {
        await vi.advanceTimersByTimeAsync(50);
        level(0.2, Date.now());
      }
    };
    return { voice, deps, mic, recording, talk, open: () => opened() };
  }

  it("discards what a tap captured: no transcription, preview, download or trace", async () => {
    const t = build();
    t.voice.arm();
    await t.talk(250);
    t.voice.discard();
    await t.talk(3000);
    expect(t.recording.abort).toHaveBeenCalledTimes(1);
    expect(t.recording.stop).not.toHaveBeenCalled();
    for (const unused of [t.deps.prepare, t.deps.preview, t.deps.transcribe, t.deps.measured, t.deps.keep, t.deps.status]) expect(unused).not.toHaveBeenCalled();
  });

  it("closes an armed microphone by itself if the press is never settled", async () => {
    const t = build();
    t.voice.arm();
    await vi.advanceTimersByTimeAsync(ARMED_MS);
    expect(t.recording.abort).toHaveBeenCalledTimes(1);
  });

  it("closes a microphone that only opens after the tap", async () => {
    const t = build({ slow: true });
    t.voice.arm();
    t.voice.discard();
    t.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.recording.abort).toHaveBeenCalledTimes(1);
  });

  it("shows nothing while armed, and on a hold keeps the audio from the key going down", async () => {
    const t = build();
    const down = Date.now();
    t.voice.arm(down);
    await t.talk(300);
    expect(t.deps.status).not.toHaveBeenCalled();
    t.voice.start("hold");
    expect(t.deps.status.mock.calls.at(-1)![0].listening).toBe("hold");
    await t.talk(2000);
    t.voice.stop();
    await vi.advanceTimersByTimeAsync(0);
    // One microphone, opened at the key going down: all 2 s of it are written down.
    expect(t.mic).toHaveBeenCalledTimes(1);
    expect(t.deps.transcribe.mock.calls[0]![0].length).toBeGreaterThan(44 + 2 * RATE * 2 - 100);
    expect(t.deps.measured).toHaveBeenCalledWith({ micMs: 300, leadingSilenceMs: 0, seconds: 2 });
    expect(t.deps.keep).toHaveBeenCalledTimes(1);
    expect(t.deps.heard).toHaveBeenCalledWith("words");
  });

  it("says there is no microphone only if the press becomes a hold", async () => {
    const t = build({ broken: true });
    t.voice.arm();
    await vi.advanceTimersByTimeAsync(0);
    t.voice.discard();
    expect(t.deps.status).not.toHaveBeenCalled();
    t.voice.arm();
    await vi.advanceTimersByTimeAsync(0);
    t.voice.start("hold");
    expect(t.deps.status.mock.calls.at(-1)![0].text).toMatch(/No microphone/);
  });
});
