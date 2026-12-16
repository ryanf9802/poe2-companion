import type { ChatRequest, ChatResult, Provider } from "../types";

// Some model requests stall: the connection is up but nothing arrives, for half a minute or more, and then it either picks up or ends in
// "Connection error.". The SDKs wait minutes for that (a stream may stay silent for 5 minutes, and they never retry once the response has begun),
// so the player sees a hang. This layer watches every call and, in the few cases where it is safe, tries once more on a fresh connection.
// All the numbers are here.

export const WATCHDOG = {
  /** No first stream event this long after the request: abort and try again once. */
  firstEventMs: 12_000,
  /** A stream that has started goes silent this long (the SDK drops pings, so only real events count): abort; retried once if no text was shown yet. */
  silenceMs: 20_000,
  /** The whole question, all rounds and lookups included. */
  totalMs: 60_000,
  /** A web search round is legitimately slow and quiet while the search runs: more room. */
  webSilenceMs: 45_000,
  webTotalMs: 150_000,
  /** How often the clock is looked at. */
  pollMs: 500,
  /** Tries of one call after a stall or a dropped connection, once no text has reached the player. */
  retries: 1,
  /** The panel says "Still working..." instead of dots after this long without text. */
  stillWorkingMs: 8_000,
};

export type WatchdogLimits = typeof WATCHDOG;

export const TIMEOUT_MESSAGE = "The AI didn't answer in time. Try again.";

/** The question ran out of time, or a stall couldn't be recovered from. The message is for the player. */
export class ModelTimeoutError extends Error {
  constructor() {
    super(TIMEOUT_MESSAGE);
  }
}

export interface StallInfo {
  /** How long the stalled attempt ran. */
  ms: number;
  /** The model call of the question this was (0 is the first). */
  round: number;
  /** Another try follows on a fresh connection. */
  retried: boolean;
  /** "first": nothing arrived; "silent": the stream went quiet; "deadline": the question's time ran out; "connection": the connection dropped. */
  reason: "first" | "silent" | "deadline" | "connection";
}

export interface WatchdogOptions {
  onStall?: (info: StallInfo) => void;
  limits?: Partial<WatchdogLimits>;
  now?: () => number;
}

/** A connection that dropped or never opened (not an answer from the provider: those have a status). */
const DROPPED = /connection error|terminated|fetch failed|socket|ECONNRESET|other side closed|network/i;
const isDropped = (err: unknown): boolean => !(err as { status?: number }).status && (err as { name?: string }).name !== "AbortError" && DROPPED.test(err instanceof Error ? `${err.name} ${err.message}` : String(err));

/** The question's time limit, for the loop to hold all of its rounds to. */
export const questionDeadline = (webSearch: boolean, now = Date.now(), limits: Partial<WatchdogLimits> = {}): number => now + (webSearch ? (limits.webTotalMs ?? WATCHDOG.webTotalMs) : (limits.totalMs ?? WATCHDOG.totalMs));

export function withWatchdog(inner: Provider, o: WatchdogOptions = {}): Provider {
  const L = { ...WATCHDOG, ...o.limits };
  const now = o.now ?? Date.now;
  return {
    id: inner.id,
    async chat(req: ChatRequest): Promise<ChatResult> {
      const silence = req.webSearch ? L.webSilenceMs : L.silenceMs;
      const deadline = req.deadline ?? questionDeadline(!!req.webSearch, now(), L);
      let stalls = 0;
      for (let attempt = 0; ; attempt++) {
        const started = now();
        const abort = new AbortController();
        let events = 0;
        let last = started;
        let text = false;
        let reason: StallInfo["reason"] | undefined;
        const watch = setInterval(() => {
          const t = now();
          if (t >= deadline) reason = "deadline";
          else if (!events && t - started >= L.firstEventMs) reason = "first";
          else if (events && t - last >= silence) reason = "silent";
          if (reason) abort.abort();
        }, L.pollMs);
        try {
          const result = await inner.chat({
            ...req,
            signal: abort.signal,
            onActivity: () => {
              events++;
              last = now();
              req.onActivity?.();
            },
            ...(req.onText
              ? {
                  onText: (d: string) => {
                    text = true;
                    req.onText!(d);
                  },
                }
              : {}),
          });
          return stalls ? { ...result, stalls, warnings: [...(result.warnings ?? []), `the model stalled ${stalls} time${stalls === 1 ? "" : "s"}; asked again`] } : result;
        } catch (err) {
          const why = reason ?? (isDropped(err) ? "connection" : undefined);
          if (!why) throw err;
          const ms = now() - started;
          const canRetry = why !== "deadline" && !text && attempt < L.retries && now() < deadline - L.firstEventMs;
          o.onStall?.({ ms, round: req.round ?? 0, retried: canRetry, reason: why });
          if (!canRetry) {
            if (why === "connection" && !reason) throw err;
            throw new ModelTimeoutError();
          }
          stalls++;
        } finally {
          clearInterval(watch);
        }
      }
    },
  };
}
