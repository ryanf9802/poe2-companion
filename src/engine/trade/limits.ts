// Decision 0027. The trade site's rate limits, learned from its own response headers (GGG: "dynamic and can change at any time").
// Format: X-Rate-Limit-Rules lists rule names; X-Rate-Limit-<rule> is "max:periodSeconds:restrictedSeconds,..."; X-Rate-Limit-<rule>-State is "hits:periodSeconds:activeRestrictionSeconds,...".

export interface Rule {
  max: number;
  /** Seconds. */
  period: number;
  /** Seconds the restriction lasts when exceeded. */
  restricted: number;
}

export interface HeaderReader {
  get(name: string): string | null;
}

const triples = (s: string | null): number[][] =>
  (s ?? "")
    .split(",")
    .map((part) => part.trim().split(":").map(Number))
    .filter((p) => p.length === 3 && p.every((n) => Number.isFinite(n)));

/** Every rule the response announced, across rule names (ip, account...), with the server's own count of hits. */
export function parseLimits(h: HeaderReader): { rules: Rule[]; state: Array<{ hits: number; period: number; restricted: number }> } {
  const names = (h.get("x-rate-limit-rules") ?? "").split(",").map((n) => n.trim()).filter(Boolean);
  const rules: Rule[] = [];
  const state: Array<{ hits: number; period: number; restricted: number }> = [];
  for (const name of names) {
    for (const [max, period, restricted] of triples(h.get(`x-rate-limit-${name}`))) rules.push({ max: max!, period: period!, restricted: restricted! });
    for (const [hits, period, restricted] of triples(h.get(`x-rate-limit-${name}-state`))) state.push({ hits: hits!, period: period!, restricted: restricted! });
  }
  return { rules, state };
}

/** Seconds from a Retry-After header (a number of seconds; an HTTP date is read too). */
export function parseRetryAfter(value: string | null, nowMs: number): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  if (Number.isFinite(n)) return Math.max(0, n);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - nowMs) / 1000));
}

/**
 * Keeps this app's own requests and what the server says about them, per kind of request (search, fetch, data).
 * It stays one request below every limit: a limit of 5 allows 4 in its period.
 * No timers: it only answers "how long until the next request may be sent".
 */
export class Limiter {
  private readonly rules = new Map<string, Rule[]>();
  private readonly hits = new Map<string, number[]>();
  private readonly blockedUntil = new Map<string, number>();

  constructor(private readonly now: () => number) {}

  /** Milliseconds to wait before a request of this kind may be sent; 0 when it may go now. */
  wait(kind: string): number {
    const t = this.now();
    let wait = Math.max(0, (this.blockedUntil.get(kind) ?? 0) - t);
    const history = this.hits.get(kind) ?? [];
    for (const rule of this.rules.get(kind) ?? []) {
      const inWindow = history.filter((h) => h > t - rule.period * 1000).sort((a, b) => a - b);
      const allowed = Math.max(1, rule.max - 1);
      if (inWindow.length >= allowed) {
        // The request may go once enough old hits have left the window.
        const leaves = inWindow[inWindow.length - allowed]! + rule.period * 1000;
        wait = Math.max(wait, leaves - t);
      }
    }
    return wait;
  }

  /** Milliseconds the server itself has told us to wait (a restriction or a 429), apart from our own spacing. */
  serverWait(kind: string): number {
    return Math.max(0, (this.blockedUntil.get(kind) ?? 0) - this.now());
  }

  /** A request of this kind is being sent now. */
  record(kind: string): void {
    const list = this.hits.get(kind) ?? [];
    list.push(this.now());
    const longest = Math.max(60, ...(this.rules.get(kind) ?? []).map((r) => r.period)) * 1000;
    this.hits.set(kind, list.filter((h) => h > this.now() - longest));
  }

  /** Read the limits and the server's count from a response. Hits the server counts that we didn't send (a shared address) are kept too. */
  learn(kind: string, h: HeaderReader): void {
    const { rules, state } = parseLimits(h);
    if (rules.length) this.rules.set(kind, rules);
    const t = this.now();
    const list = this.hits.get(kind) ?? [];
    // Shortest window first. Hits the server counts that we don't are placed just outside the next shorter window, so a count that
    // only a longer window shows (a shared address, earlier sessions) can't fill the shorter ones.
    let shorter = 0;
    for (const s of [...state].sort((a, b) => a.period - b.period)) {
      const own = list.filter((x) => x > t - s.period * 1000).length;
      const at = shorter ? t - shorter * 1000 - 1 : t;
      for (let i = own; i < s.hits; i++) list.push(at);
      shorter = s.period;
      if (s.restricted > 0) this.blockedUntil.set(kind, Math.max(this.blockedUntil.get(kind) ?? 0, t + s.restricted * 1000));
    }
    this.hits.set(kind, list);
  }

  /** The server said to wait (429). */
  block(kind: string, seconds: number): void {
    this.blockedUntil.set(kind, Math.max(this.blockedUntil.get(kind) ?? 0, this.now() + seconds * 1000));
  }
}
