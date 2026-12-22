import { Limiter, parseRetryAfter } from "./limits";

// Decision 0027. The trade site's search and fetch, under strict limits. No Electron here.
// These endpoints are not documented by GGG; their terms of use don't allow undocumented endpoints. See the decision.

export const TRADE_BASE = "https://www.pathofexile.com/api/trade2";
export const REALM = "poe2";
export const MAX_SEARCHES = 3;
export const MAX_FETCHES = 1;
export const MAX_LISTINGS = 10;
/** A wait this short is sat out inside a price check the player asked for; a longer one is reported instead. */
export const MAX_WAIT_MS = 3000;
/** A batch (a ranking of several items) sits out a longer wait per request, as its progress line says; the search and fetch limits per item stay. */
export const PATIENT_WAIT_MS = 20_000;

export const tradeUserAgent = (version: string): string => `poe2-companion/${version} (+https://github.com/ryanf9802/poe2-companion)`;

/** The longest the app leaves an endpoint alone after the trade site failed to answer (a 405 or 5xx, or a page that isn't JSON). */
export const DOWN_WAIT_MS = 5 * 60_000;

export type TradeFailure = "rate_limited" | "blocked" | "offline" | "failed" | "off" | "limit" | "down";

export class TradeError extends Error {
  constructor(
    readonly kind: TradeFailure,
    message: string,
    /** Seconds, for rate_limited. */
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export interface SearchResponse {
  id: string;
  total: number;
  /** Listing ids, cheapest first (the query sorts by price). */
  result: string[];
}

export interface Listing {
  id: string;
  /** The asking price as the site gives it: an amount and a currency id such as "exalted". Absent when the listing has none. */
  price?: { amount: number; currency: string };
  /** How many the listing holds, for a stackable: its price is for the whole stack. */
  stackSize?: number;
  /** When it was listed (the site's timestamp), for the hand-run check. */
  indexed?: string;
  /** The site's own numbers for the item (dps, pdps, edps, ar, ev, es) and its explicit modifiers, for the hand-run check. Never the seller. */
  details?: { numbers: Record<string, number>; mods: string[] };
}

export interface StatEntry {
  id: string;
  text: string;
  type: string;
}

export interface StatsCache {
  gameVersion: string;
  entries: StatEntry[];
}

export interface StatsStore {
  load(): Promise<StatsCache | undefined>;
  save(cache: StatsCache): Promise<void>;
}

/** What one price check may do: 3 searches and 1 fetch of up to 10 listings, and nothing more. */
export interface TradeCheck {
  search(league: string, query: unknown): Promise<SearchResponse>;
  fetch(league: string, queryId: string, ids: string[]): Promise<Listing[]>;
}

export interface TradeApi {
  /** The stat list (mod text to stat id), from disk when it is for this game version. */
  stats(gameVersion: string): Promise<StatEntry[]>;
  /** Start one price check. A patient one (one of a batch) waits longer for the site's limits before giving up. */
  begin(opts?: { patient?: boolean }): TradeCheck;
}

export interface TradeClientOptions {
  userAgent: string;
  /** Read before every request, so turning the setting off stops a check at once. */
  enabled: () => boolean;
  store?: StatsStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Called with a line for every request made, for the log and the hand-run check. */
  onRequest?: (info: { method: string; url: string; status?: number; limits?: Record<string, string>; html?: boolean }) => void;
  /** Called with each search's query and the site's total, for the hand-run check. */
  onSearch?: (query: unknown, total: number) => void;
  /** Called with the fetched listings (no seller details are ever read), for the hand-run check. */
  onListings?: (listings: Listing[]) => void;
}

export class TradeClient implements TradeApi {
  private readonly limiter: Limiter;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  /** After a 401 or 403 nothing more is sent until the app restarts. */
  private halted?: string;
  /** Endpoints (by kind) the trade site failed to answer, and until when they are left alone. */
  private readonly downUntil = new Map<string, { until: number; since: number }>();
  private statsMemory?: StatsCache;

  constructor(private readonly o: TradeClientOptions) {
    this.now = o.now ?? Date.now;
    this.limiter = new Limiter(this.now);
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async stats(gameVersion: string): Promise<StatEntry[]> {
    if (this.statsMemory?.gameVersion === gameVersion) return this.statsMemory.entries;
    const saved = await this.o.store?.load().catch(() => undefined);
    if (saved && saved.gameVersion === gameVersion && saved.entries.length) {
      this.statsMemory = saved;
      return saved.entries;
    }
    const body = (await this.request("data", "GET", `${TRADE_BASE}/data/stats`)) as { result?: Array<{ entries?: Array<{ id?: string; text?: string; type?: string }> }> };
    const entries: StatEntry[] = [];
    for (const group of body.result ?? []) for (const e of group.entries ?? []) if (e.id && e.text) entries.push({ id: e.id, text: e.text, type: e.type ?? e.id.split(".")[0]! });
    if (!entries.length) throw new TradeError("failed", "The trade site's stat list was empty.");
    this.statsMemory = { gameVersion, entries };
    await this.o.store?.save(this.statsMemory).catch(() => undefined);
    return entries;
  }

  begin(opts?: { patient?: boolean }): TradeCheck {
    const maxWait = opts?.patient ? PATIENT_WAIT_MS : MAX_WAIT_MS;
    let searches = 0;
    let fetches = 0;
    return {
      search: async (league, query) => {
        if (++searches > MAX_SEARCHES) throw new TradeError("limit", "A price check makes at most 3 searches.");
        const body = (await this.request("search", "POST", `${TRADE_BASE}/search/${REALM}/${encodeURIComponent(league)}`, query, maxWait)) as { id?: string; total?: number; result?: string[] };
        this.o.onSearch?.(query, Number(body.total ?? body.result?.length ?? 0));
        return { id: String(body.id ?? ""), total: Number(body.total ?? body.result?.length ?? 0), result: body.result ?? [] };
      },
      fetch: async (league, queryId, ids) => {
        if (++fetches > MAX_FETCHES) throw new TradeError("limit", "A price check makes one fetch.");
        const wanted = ids.slice(0, MAX_LISTINGS);
        if (!wanted.length) return [];
        void league;
        const url = `${TRADE_BASE}/fetch/${wanted.map(encodeURIComponent).join(",")}?query=${encodeURIComponent(queryId)}&realm=${REALM}`;
        const body = (await this.request("fetch", "GET", url, undefined, maxWait)) as { result?: Array<{ id?: string; listing?: { indexed?: string; price?: { amount?: number; currency?: string } }; item?: { extended?: Record<string, unknown>; implicitMods?: string[]; explicitMods?: string[]; desecratedMods?: string[]; fracturedMods?: string[]; stackSize?: number } } | null> };
        const listings = (body.result ?? [])
          .filter((r): r is NonNullable<typeof r> => !!r)
          .map((r) => {
            const p = r.listing?.price;
            const price = p && typeof p.amount === "number" && p.amount > 0 && typeof p.currency === "string" ? { amount: p.amount, currency: p.currency } : undefined;
            const numbers: Record<string, number> = {};
            for (const k of ["dps", "pdps", "edps", "ar", "ev", "es"]) {
              const v = r.item?.extended?.[k];
              if (typeof v === "number") numbers[k] = v;
            }
            // Every kind of modifier the listing shows, each tagged with its kind (the site keeps them apart: implicitMods, explicitMods, desecratedMods, fracturedMods).
            const kinds: Array<[string, string[] | undefined]> = [["implicit", r.item?.implicitMods], ["explicit", r.item?.explicitMods], ["desecrated", r.item?.desecratedMods], ["fractured", r.item?.fracturedMods]];
            const mods = kinds.flatMap(([kind, list]) => (list ?? []).filter((m): m is string => typeof m === "string").map((m) => `(${kind}) ${m}`));
            const stackSize = typeof r.item?.stackSize === "number" && r.item.stackSize > 0 ? r.item.stackSize : undefined;
            return { id: String(r.id ?? ""), ...(price ? { price } : {}), ...(stackSize ? { stackSize } : {}), ...(r.listing?.indexed ? { indexed: r.listing.indexed } : {}), ...(Object.keys(numbers).length || mods.length ? { details: { numbers, mods } } : {}) };
          });
        this.o.onListings?.(listings);
        return listings;
      },
    };
  }

  private async request(kind: string, method: "GET" | "POST", url: string, body?: unknown, maxWait = MAX_WAIT_MS): Promise<unknown> {
    if (!this.o.enabled()) throw new TradeError("off", "Trade lookups are turned off.");
    if (this.halted) throw new TradeError("blocked", this.halted);
    const down = this.downUntil.get(kind);
    if (down && this.now() < down.until) {
      const minutes = Math.max(1, Math.ceil((down.until - this.now()) / 60_000));
      throw new TradeError("down", `the trade site isn't answering (it failed a few minutes ago; trying again in about ${minutes} minute${minutes === 1 ? "" : "s"})`);
    }
    const wait = this.limiter.wait(kind);
    if (wait > maxWait) {
      const seconds = Math.ceil(wait / 1000);
      // The server said to wait, or it is this app's own spacing of requests that does.
      const server = this.limiter.serverWait(kind) >= wait;
      throw new TradeError("rate_limited", server ? `The trade site is rate limiting this app. Try again in ${seconds} seconds.` : `Too many price checks in a short time. Try again in ${seconds} seconds.`, seconds);
    }
    if (wait > 0) {
      await this.sleep(wait);
      if (!this.o.enabled()) throw new TradeError("off", "Trade lookups are turned off.");
    }
    this.limiter.record(kind);
    let res: Response;
    try {
      // No cookies, no login, no browser User-Agent.
      res = await (this.o.fetchImpl ?? fetch)(url, {
        method,
        headers: { "User-Agent": this.o.userAgent, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        credentials: "omit",
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      this.o.onRequest?.({ method, url });
      throw new TradeError("offline", `Couldn't reach the trade site (${err instanceof Error ? err.message : "network error"}).`);
    }
    this.limiter.learn(kind, res.headers);
    const limits: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      if (k.startsWith("x-rate-limit") || k === "retry-after") limits[k] = v;
    });
    const text = await res.text().catch(() => "");
    const html = /html/i.test(res.headers.get("content-type") ?? "") || /^\s*<(!doctype|html)/i.test(text);
    this.o.onRequest?.({ method, url, status: res.status, limits, html });
    // The site is down when it answers 405 or 5xx, or answers with a page instead of data: say so, and leave that endpoint alone for a while.
    const json = (): unknown => {
      try {
        return JSON.parse(text);
      } catch {
        return undefined;
      }
    };
    const notAnswering = (): TradeError => {
      this.downUntil.set(kind, { until: this.now() + DOWN_WAIT_MS, since: this.now() });
      return new TradeError("down", "the trade site seems to be down right now");
    };
    if (res.status === 429) {
      const seconds = Math.max(1, Math.ceil(parseRetryAfter(res.headers.get("retry-after"), this.now()) ?? 60));
      this.limiter.block(kind, seconds);
      throw new TradeError("rate_limited", `The trade site is rate limiting this app. Try again in ${seconds} seconds.`, seconds);
    }
    if (res.status === 401 || res.status === 403) {
      this.halted = `The trade site refused the request (${res.status}), so price lookups are paused until the app restarts.`;
      throw new TradeError("blocked", this.halted);
    }
    if (res.status === 405 || res.status >= 500 || html) throw notAnswering();
    const parsed = json();
    if (!res.ok) {
      const detail = (parsed as { error?: { message?: string } } | undefined)?.error?.message;
      if (parsed === undefined) throw notAnswering();
      throw new TradeError("failed", `The trade site answered ${res.status}${detail ? `: ${detail}` : ""}.`);
    }
    if (parsed === undefined) throw notAnswering();
    return parsed;
  }
}
