import { describe, expect, it } from "vitest";
import type { MarketCardData } from "../market/types";
import { TradeError, type Listing, type TradeApi } from "./client";
import { STATS, UNIQUE_CARD } from "./fixtures";
import { ANY_BASE, PriceService } from "./service";

// Decision 0027: a unique is searched on its base type, and by name alone only when nothing is listed there. No request is made.

type Sent = { query: { type?: string; stats: Array<{ filters: unknown[] }> } };

async function check(card: MarketCardData, total: (q: Sent["query"]) => number) {
  const listings: Listing[] = Array.from({ length: 10 }, (_, i) => ({ id: `l${i}`, price: { amount: 3, currency: "exalted" } }));
  const sent: Array<Sent["query"]> = [];
  const api: TradeApi = {
    stats: async () => [...STATS, { id: "explicit.stat_move", text: "#% increased Movement Speed", type: "explicit" }],
    begin: () => ({
      search: async (_l, query) => {
        const q = (query as Sent).query;
        sent.push(q);
        const n = total(q);
        return { id: "q", total: n, result: listings.slice(0, n).map((l) => l.id) };
      },
      fetch: async (_l, _q, ids) => listings.filter((l) => ids.includes(l.id)),
    }),
  };
  const o = await new PriceService({ api, enabled: () => true, league: async () => "Test", exaltedPer: async () => undefined }).check(card);
  return { o, sent: sent.map((q) => [q.type, q.stats[0]!.filters.length > 0]), detail: o.kind === "estimate" ? o.detail : "" };
}

const card = UNIQUE_CARD();
const BASE = "Leather Boots";

describe("a unique's price check", () => {
  it("stays on its base when that is listed", async () => {
    const r = await check(card, () => 10);
    expect(r.sent).toEqual([[BASE, true]]);
    expect(r.detail).not.toContain(ANY_BASE);
  });

  it("drops the rolls before the base when the rolls find too few", async () => {
    const r = await check(card, (q) => (q.stats[0]!.filters.length ? 2 : 10));
    expect(r.sent).toEqual([[BASE, true], [BASE, true], [BASE, false]]);
    expect(r.detail).not.toContain(ANY_BASE);
  });

  it("searches by name alone, and says so, when nothing is listed on the base", async () => {
    const r = await check(card, (q) => (q.type ? 0 : 10));
    expect(r.sent).toEqual([[BASE, true], [BASE, false], [undefined, false]]);
    expect(r.o.kind === "estimate" && r.o.loosened).toBe(true);
    expect(r.detail).toContain(ANY_BASE);
  });

  it("does the same when the site refuses the base's name", async () => {
    const r = await check(card, (q) => {
      if (q.type) throw new TradeError("failed", "The trade site answered 400: Unknown item base type.");
      return 10;
    });
    expect(r.sent).toHaveLength(3);
    expect(r.detail).toContain(ANY_BASE);
  });

  it("does not hide a real failure", async () => {
    const r = await check(card, () => {
      throw new TradeError("down", "the trade site seems to be down right now");
    });
    expect(r.o).toMatchObject({ kind: "none", reason: "the trade site seems to be down right now" });
    expect(r.sent).toHaveLength(1);
  });
});
