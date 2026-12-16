import { describe, expect, it } from "vitest";
import type { ChatRequest, ChatResult, Provider } from "../types";
import { ModelTimeoutError, TIMEOUT_MESSAGE, withWatchdog, type StallInfo } from "./watchdog";

// Fake streams: one that never starts, one that goes silent, one that is slow but alive, one that fails twice.
const answer = (text = "ok"): ChatResult => ({ message: { role: "assistant", text, toolCalls: [] }, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, searches: 0 }, stop: "answered" });
const req = (over: Partial<ChatRequest> = {}): ChatRequest => ({ system: "s", messages: [], tools: [], allowTools: true, maxTokens: 10, ...over });
const limits = { firstAttemptMs: 60, retryMs: 160, firstEventMs: 100, silenceMs: 80, totalMs: 2000, webSilenceMs: 300, webTotalMs: 4000, pollMs: 5 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits until the watchdog aborts the request, as an SDK does: it rejects with an AbortError. */
const hang = (signal?: AbortSignal): Promise<never> =>
  new Promise((_, reject) => {
    const abort = () => reject(Object.assign(new Error("Request was aborted."), { name: "AbortError" }));
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort);
  });

function provider(steps: Array<(r: ChatRequest) => Promise<ChatResult>>): Provider & { calls: number } {
  const p = {
    id: "anthropic" as const,
    calls: 0,
    chat(r: ChatRequest) {
      const step = steps[Math.min(p.calls, steps.length - 1)]!;
      p.calls++;
      return step(r);
    },
  };
  return p;
}
const watched = (p: Provider) => {
  const stalls: StallInfo[] = [];
  return { stalls, provider: withWatchdog(p, { limits, onStall: (i) => stalls.push(i) }) };
};

describe("a stream that never starts", () => {
  it("is aborted after the first-event time and asked once more on a fresh connection", async () => {
    const p = provider([(r) => hang(r.signal), async () => answer("second try")]);
    const { stalls, provider: w } = watched(p);
    const result = await w.chat(req({ round: 2 }));
    expect(result.message.text).toBe("second try");
    expect(p.calls).toBe(2);
    expect(result.stalls).toBe(1);
    expect(result.warnings?.join()).toMatch(/stalled 1 time/);
    expect(stalls).toEqual([expect.objectContaining({ round: 2, attempt: 0, retried: true, reason: "first" })]);
    expect(stalls[0]!.ms).toBeGreaterThanOrEqual(55);
  });
});

describe("a stream that goes silent", () => {
  it("with no text shown yet, is aborted and asked again", async () => {
    const p = provider([async (r) => (r.onActivity?.(), r.onActivity?.(), hang(r.signal)), async () => answer()]);
    const { stalls, provider: w } = watched(p);
    expect((await w.chat(req())).stalls).toBe(1);
    expect(stalls[0]).toMatchObject({ reason: "silent", retried: true });
  });

  it("after text reached the player, is never asked again: the player gets the plain time-out message", async () => {
    const shown: string[] = [];
    const p = provider([async (r) => (r.onActivity?.(), r.onText?.("Part of an answer"), hang(r.signal))]);
    const { stalls, provider: w } = watched(p);
    const err = await w.chat(req({ onText: (d) => shown.push(d) })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelTimeoutError);
    expect((err as Error).message).toBe(TIMEOUT_MESSAGE);
    expect(p.calls).toBe(1);
    expect(shown).toEqual(["Part of an answer"]);
    expect(stalls).toEqual([expect.objectContaining({ retried: false, reason: "silent" })]);
  });
});

describe("a stream that is slow but alive", () => {
  it("is never cut off: events arriving keep it going past every limit", async () => {
    const p = provider([
      async (r) => {
        for (let i = 0; i < 12; i++) {
          await sleep(30);
          r.onActivity?.();
        }
        r.onText?.("late text");
        return answer("slow answer");
      },
    ]);
    const { stalls, provider: w } = watched(p);
    const t0 = Date.now();
    const result = await w.chat(req());
    expect(Date.now() - t0).toBeGreaterThan(300);
    expect(result.message.text).toBe("slow answer");
    expect(result.stalls).toBeUndefined();
    expect(p.calls).toBe(1);
    expect(stalls).toEqual([]);
  });

  it("a web search round may be quiet for longer than an ordinary one", async () => {
    const quiet = async (r: ChatRequest): Promise<ChatResult> => (r.onActivity?.(), Promise.race([sleep(150).then(() => answer("searched")), hang(r.signal)]));
    expect((await watched(provider([quiet])).provider.chat(req({ webSearch: { maxUses: 2, blockedDomains: [] } }))).message.text).toBe("searched");
    const plain = watched(provider([quiet, async () => answer()]));
    expect((await plain.provider.chat(req())).stalls).toBe(1);
  });
});

describe("the first try is impatient and the retry patient", () => {
  it("a silence of 100 ms ends the first try (limit 60) but not the retry (limit 160)", async () => {
    const quietThenText = async (r: ChatRequest): Promise<ChatResult> => (r.onActivity?.(), await Promise.race([sleep(100).then(() => answer("slow but alive")), hang(r.signal)]));
    const p = provider([quietThenText, quietThenText]);
    const { stalls, provider: w } = watched(p);
    const result = await w.chat(req());
    expect(result.message.text).toBe("slow but alive");
    expect(p.calls).toBe(2);
    expect(stalls).toEqual([expect.objectContaining({ attempt: 0, reason: "silent", retried: true })]);
    expect(result.stallInfo).toEqual(stalls);
  });

  it("a web search round has no impatient first try", async () => {
    const quiet = async (r: ChatRequest): Promise<ChatResult> => (r.onActivity?.(), Promise.race([sleep(90).then(() => answer("searched")), hang(r.signal)]));
    const p = provider([quiet]);
    expect((await watched(p).provider.chat(req({ webSearch: { maxUses: 1, blockedDomains: [] } }))).message.text).toBe("searched");
    expect(p.calls).toBe(1);
  });

  it("the timeout error carries every stall, for the eval report", async () => {
    const err = (await watched(provider([(r) => hang(r.signal)])).provider.chat(req()).catch((e: unknown) => e)) as ModelTimeoutError;
    expect(err.stalls.map((s) => [s.attempt, s.reason, s.retried])).toEqual([[0, "first", true], [1, "first", false]]);
  });
});

describe("a stream that fails twice", () => {
  it("is asked again once, then gives the plain message", async () => {
    const p = provider([(r) => hang(r.signal)]);
    const { stalls, provider: w } = watched(p);
    const err = await w.chat(req()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelTimeoutError);
    expect(p.calls).toBe(2);
    expect(stalls.map((s) => s.retried)).toEqual([true, false]);
    expect(stalls.map((s) => s.attempt)).toEqual([0, 1]);
    expect(stalls[1]!.ms).toBeGreaterThanOrEqual(150);
  });

  it("a dropped connection before any text is tried again once, and then the error is the SDK's own", async () => {
    const drop = async (): Promise<ChatResult> => {
      throw new Error("Connection error.");
    };
    const once = provider([drop, async () => answer("recovered")]);
    expect((await watched(once).provider.chat(req())).message.text).toBe("recovered");
    const twice = provider([drop]);
    await expect(watched(twice).provider.chat(req())).rejects.toThrow("Connection error.");
    expect(twice.calls).toBe(2);
  });

  it("an answer from the provider (a status) is passed on at once, never asked again", async () => {
    const p = provider([async () => Promise.reject(Object.assign(new Error("401 invalid x-api-key"), { status: 401 }))]);
    await expect(watched(p).provider.chat(req())).rejects.toThrow(/401/);
    expect(p.calls).toBe(1);
  });
});

describe("the question's time", () => {
  it("running out ends the call with the plain message, with no new try", async () => {
    const p = provider([async (r) => (r.onActivity?.(), hang(r.signal))]);
    const { stalls, provider: w } = watched(p);
    const err = await w.chat(req({ deadline: Date.now() + 40 })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelTimeoutError);
    expect(p.calls).toBe(1);
    expect(stalls[0]).toMatchObject({ reason: "deadline", retried: false });
  });
});
