import { describe, expect, it } from "vitest";
import shapes from "./testdata/fetch-shapes.json";
import { DOWN_WAIT_MS, MAX_LISTINGS, TradeClient, TradeError, tradeUserAgent, type StatsCache } from "./client";

interface Call {
  url: string;
  init: RequestInit;
}

function harness(replies: Array<{ status?: number; headers?: Record<string, string>; body?: unknown; text?: string } | Error>, o: { enabled?: () => boolean; store?: { load: () => Promise<StatsCache | undefined>; save: (c: StatsCache) => Promise<void> } } = {}) {
  const calls: Call[] = [];
  let t = 0;
  const sleeps: number[] = [];
  const client = new TradeClient({
    userAgent: tradeUserAgent("1.2.3"),
    enabled: o.enabled ?? (() => true),
    store: o.store,
    now: () => t,
    sleep: async (ms) => void (sleeps.push(ms), (t += ms)),
    fetchImpl: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const r = replies.shift() ?? { body: {} };
      if (r instanceof Error) throw r;
      return new Response(r.text ?? JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: r.headers });
    }) as typeof fetch,
  });
  return { client, calls, sleeps, advance: (ms: number) => (t += ms) };
}

const search = { body: { id: "q1", total: 2, result: ["a", "b"] } };

describe("TradeClient", () => {
  it("sends an honest User-Agent and nothing that identifies the player or a browser", async () => {
    const h = harness([search]);
    await h.client.begin().search("League", { query: {} });
    const headers = h.calls[0]!.init.headers as Record<string, string>;
    expect(headers["User-Agent"]).toBe("poe2-companion/1.2.3 (+https://github.com/ryanf9802/poe2-companion)");
    expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain("cookie");
    expect(JSON.stringify(headers)).not.toMatch(/POESESSID|Mozilla/);
    expect(h.calls[0]!.init.credentials).toBe("omit");
    expect(h.calls[0]!.url).toBe("https://www.pathofexile.com/api/trade2/search/poe2/League");
  });

  it("allows at most 3 searches and 1 fetch of 10 listings per check", async () => {
    const h = harness([search, search, search, { body: { result: [] } }]);
    const check = h.client.begin();
    for (let i = 0; i < 3; i++) await check.search("L", {});
    await expect(check.search("L", {})).rejects.toMatchObject({ kind: "limit" });
    const ids = Array.from({ length: 25 }, (_, i) => `id${i}`);
    await check.fetch("L", "q1", ids);
    await expect(check.fetch("L", "q1", ids)).rejects.toMatchObject({ kind: "limit" });
    expect(h.calls).toHaveLength(4);
    const fetchUrl = h.calls[3]!.url;
    expect(fetchUrl.split("fetch/")[1]!.split("?")[0]!.split(",")).toHaveLength(MAX_LISTINGS);
    // a new check starts fresh
    h.client.begin();
  });

  it("reads asking prices and drops listings with none", async () => {
    const h = harness([{ body: { result: [{ id: "a", listing: { price: { amount: 3, currency: "exalted" } } }, { id: "b", listing: {} }, null] } }]);
    expect(await h.client.begin().fetch("L", "q", ["a", "b"])).toEqual([{ id: "a", price: { amount: 3, currency: "exalted" } }, { id: "b" }]);
  });

  it("reads every kind of modifier a listing shows, each named by kind (implicit, explicit, desecrated, fractured)", async () => {
    const item = { implicitMods: ["+9% to all Elemental Resistances"], explicitMods: ["+86 to maximum Mana"], desecratedMods: ["+28% to Lightning Resistance"], fracturedMods: ["+12% to Cold Resistance"] };
    const h = harness([{ body: { result: [{ id: "a", listing: { price: { amount: 1, currency: "chaos" } }, item }] } }]);
    const [l] = await h.client.begin().fetch("L", "q", ["a"]);
    expect(l!.details?.mods).toEqual(["(implicit) +9% to all Elemental Resistances", "(explicit) +86 to maximum Mana", "(desecrated) +28% to Lightning Resistance", "(fractured) +12% to Cold Resistance"]);
  });

  it("reads the site's own dps and defence numbers and the modifiers from a fetch response, never a seller", async () => {
    const h = harness([{ body: shapes.weapon }, { body: shapes.armour }]);
    const weapon = await h.client.begin().fetch("L", "q", ["a"]);
    expect(weapon.map((l) => l.price?.amount)).toEqual([1, 2, 3]);
    expect(weapon[0]!.details).toEqual({ numbers: { dps: 330.2, pdps: 261.5, edps: 68.7 }, mods: ["(explicit) +25% to Critical Damage Bonus", "(explicit) 18% increased Attack Speed"] });
    expect(weapon.every((l) => (l.details?.numbers.pdps ?? 0) >= 228)).toBe(true);
    const armour = await h.client.begin().fetch("L", "q", ["a"]);
    expect(armour[0]!.details?.numbers).toEqual({ ar: 190, ev: 170 });
    expect(armour[2]!.price).toBeUndefined();
    expect(JSON.stringify([weapon, armour])).not.toMatch(/account|seller/i);
  });

  it("blames its own spacing, not the site, when its own limiter is what waits", async () => {
    const limits = { "X-Rate-Limit-Rules": "Ip", "X-Rate-Limit-Ip": "5:10:60", "X-Rate-Limit-Ip-State": "4:10:0" };
    const h = harness([{ ...search, headers: limits }, search]);
    const check = h.client.begin();
    await check.search("L", {});
    await expect(check.search("L", {})).rejects.toMatchObject({ kind: "rate_limited", message: expect.stringMatching(/^Too many price checks in a short time\. Try again in \d+ seconds\.$/) });
  });

  it("on 429 honours Retry-After, tells how long, and sends nothing more of that kind until then", async () => {
    const h = harness([{ status: 429, headers: { "Retry-After": "42" } }, search]);
    const check = h.client.begin();
    await expect(check.search("L", {})).rejects.toMatchObject({ kind: "rate_limited", retryAfter: 42 });
    await expect(check.search("L", {})).rejects.toMatchObject({ kind: "rate_limited", retryAfter: 42 });
    expect(h.calls).toHaveLength(1);
    h.advance(42_000);
    await h.client.begin().search("L", {});
    expect(h.calls).toHaveLength(2);
  });

  describe("when the trade site isn't answering", () => {
    const page = { status: 405, headers: { "content-type": "text/html" }, text: "<html><head><title>405 Not Allowed</title></head><body><center><h1>405 Not Allowed</h1></center><hr><center>openresty</center></body></html>" };

    it("calls a 405 with a page, a 5xx and an HTML or non-JSON reply 'down', with no status for the player", async () => {
      for (const reply of [page, { status: 502, text: "Bad gateway" }, { status: 503, headers: { "content-type": "text/html" }, text: "<!doctype html><p>busy" }, { status: 200, headers: { "content-type": "text/html" }, text: "<html>maintenance</html>" }, { status: 200, text: "not json at all" }]) {
        const h = harness([reply]);
        const err = await h.client.begin().search("L", {}).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(TradeError);
        expect(err).toMatchObject({ kind: "down", message: "the trade site seems to be down right now" });
        expect((err as Error).message).not.toMatch(/\d{3}|openresty|html/i);
      }
    });

    it("reports the status and whether it was HTML to the log, never the body", async () => {
      const seen: unknown[] = [];
      const h = harness([page]);
      const logged = new TradeClient({ userAgent: "x", enabled: () => true, onRequest: (i) => seen.push(i), fetchImpl: (async () => new Response(page.text, { status: 405, headers: page.headers })) as typeof fetch });
      await logged.begin().search("L", {}).catch(() => undefined);
      expect(seen).toEqual([expect.objectContaining({ method: "POST", status: 405, html: true })]);
      expect(JSON.stringify(seen)).not.toContain("openresty");
      void h;
    });

    it("leaves that endpoint alone for five minutes, says so, then tries normally; no retry loop", async () => {
      const h = harness([page, search]);
      await expect(h.client.begin().search("L", {})).rejects.toMatchObject({ kind: "down" });
      h.advance(60_000);
      const again = await h.client.begin().search("L", {}).catch((e: unknown) => e);
      expect(again).toMatchObject({ kind: "down" });
      expect((again as Error).message).toMatch(/trying again in about 4 minutes/);
      expect(h.calls).toHaveLength(1);
      h.advance(DOWN_WAIT_MS);
      expect((await h.client.begin().search("L", {})).total).toBe(2);
      expect(h.calls).toHaveLength(2);
    });

    it("only the failing endpoint waits, and 429, 403 and offline keep their own handling", async () => {
      const h = harness([page, { body: { result: [] } }]);
      await expect(h.client.begin().search("L", {})).rejects.toMatchObject({ kind: "down" });
      await expect(h.client.begin().fetch("L", "q", ["a"])).resolves.toEqual([]);
      const limited = harness([{ status: 429, headers: { "retry-after": "30" } }]);
      await expect(limited.client.begin().search("L", {})).rejects.toMatchObject({ kind: "rate_limited" });
      const blocked = harness([{ status: 403, text: "<html>forbidden</html>", headers: { "content-type": "text/html" } }]);
      await expect(blocked.client.begin().search("L", {})).rejects.toMatchObject({ kind: "blocked" });
      const offline = harness([new Error("fetch failed")]);
      await expect(offline.client.begin().search("L", {})).rejects.toMatchObject({ kind: "offline" });
    });

    it("keeps a JSON error as the ordinary failure", async () => {
      const h = harness([{ status: 400, body: { error: { message: "Invalid query" } } }]);
      await expect(h.client.begin().search("L", {})).rejects.toMatchObject({ kind: "failed", message: expect.stringContaining("400: Invalid query") });
    });
  });

  it("stops for good on 403", async () => {
    const h = harness([{ status: 403 }, search]);
    await expect(h.client.begin().search("L", {})).rejects.toMatchObject({ kind: "blocked" });
    await expect(h.client.begin().search("L", {})).rejects.toMatchObject({ kind: "blocked" });
    await expect(h.client.stats("1")).rejects.toMatchObject({ kind: "blocked" });
    expect(h.calls).toHaveLength(1);
  });

  it("does not retry: an error is one request", async () => {
    const h = harness([{ status: 400 }, new Error("down")]);
    await expect(h.client.begin().search("L", {})).rejects.toMatchObject({ kind: "failed" });
    await expect(h.client.begin().search("L", {})).rejects.toMatchObject({ kind: "offline" });
    expect(h.calls).toHaveLength(2);
  });

  it("sends nothing when the setting is off, and stops at once when it is turned off", async () => {
    let on = false;
    const h = harness([search, search], { enabled: () => on });
    await expect(h.client.begin().search("L", {})).rejects.toBeInstanceOf(TradeError);
    await expect(h.client.stats("1")).rejects.toMatchObject({ kind: "off" });
    expect(h.calls).toHaveLength(0);
    on = true;
    const check = h.client.begin();
    await check.search("L", {});
    on = false;
    await expect(check.search("L", {})).rejects.toMatchObject({ kind: "off" });
    expect(h.calls).toHaveLength(1);
  });

  it("waits a short while for a limit, but reports a long one instead of waiting", async () => {
    const limits = { "x-rate-limit-rules": "Ip", "x-rate-limit-ip": "2:60:60", "x-rate-limit-ip-state": "1:60:0" };
    const h = harness([{ ...search, headers: limits }, search]);
    const check = h.client.begin();
    await check.search("L", {});
    // one below a limit of 2 is 1: the next must wait out the 60 s window, which is reported, not slept
    await expect(check.search("L", {})).rejects.toMatchObject({ kind: "rate_limited", retryAfter: 60 });
    expect(h.sleeps).toEqual([]);
    expect(h.calls).toHaveLength(1);
  });

  it("caches the stat list on disk per game version", async () => {
    let saved: StatsCache | undefined;
    const store = { load: async () => saved, save: async (c: StatsCache) => void (saved = c) };
    const body = { result: [{ entries: [{ id: "explicit.stat_1", text: "+# to maximum Life", type: "explicit" }] }] };
    const h = harness([{ body }, { body }], { store });
    expect(await h.client.stats("0.5")).toHaveLength(1);
    expect(saved?.gameVersion).toBe("0.5");
    // a new run of the app reads it from disk
    const again = harness([], { store });
    expect(await again.client.stats("0.5")).toHaveLength(1);
    expect(again.calls).toHaveLength(0);
    // a new game version fetches again
    const later = harness([{ body }], { store });
    await later.client.stats("0.6");
    expect(later.calls).toHaveLength(1);
  });
});
