import { describe, expect, it } from "vitest";
import { rankEntries, rankingFacts, rankingRequest, rankingText, showRanking, showValue, withRanking, type RankDeps, type RankEntry } from "./compare";
import type { MarketCardData } from "./types";
import type { PriceOutcome } from "../trade/service";

const card = (name: string): MarketCardData => ({ type: "market", name, slot: "Unique", category: "", rows: [], loosen: [], notes: [], gameVersion: "0.4", searchName: name });
const cur = (name: string, amount = 1, fallback = false): RankEntry["check"] => ({ currency: { name, amount }, ...(fallback ? { fallback: card(name) } : {}) });
const estimate = (price: number, glut?: number): PriceOutcome =>
  ({ kind: "estimate", estimate: { price, low: price, high: price, used: 5, seen: 5, ...(glut ? { glut: { top: glut, cheapest: 1, total: 900, old: false } } : {}) }, units: {}, league: "L", searches: 1, loosened: false, headline: "", detail: "", numbers: [] }) as unknown as PriceOutcome;

describe("rankingRequest", () => {
  it.each([
    ["highest value?", "highest", true],
    ["which of these is the most valuable", "highest", true],
    ["which is worth the most?", "highest", true],
    ["Which is worth more?", "highest", true],
    ["i'm asking about all of those items what is the highest value", "highest", true],
    ["rank these", "highest", true],
    ["rank these by value", "highest", true],
    ["cheapest of these", "lowest", true],
    ["which is the cheapest?", "lowest", true],
    ["which is worth the least", "lowest", true],
    ["which unique is worth the most: windscream, kaom's roots, bonemeld", "highest", true],
  ])("%s is a pure ranking request (%s)", (q, order, pure) => {
    expect(rankingRequest(q)).toMatchObject({ order, pure });
  });

  it("reads the names a question lists", () => {
    expect(rankingRequest("which unique is worth the most: windscream, kaom's roots, bonemeld")?.names).toEqual(["windscream", "kaom's roots", "bonemeld"]);
    expect(rankingRequest("which is worth more, Headhunter or Mageblood?")?.names).toEqual(["Headhunter", "Mageblood"]);
    expect(rankingRequest("highest value?")?.names).toEqual([]);
  });

  it("is a ranking with more asked when the question wants something else too", () => {
    expect(rankingRequest("which is worth the most and should I sell it")).toMatchObject({ order: "highest", pure: false });
    expect(rankingRequest("which of these is the most valuable for my build")).toMatchObject({ pure: false });
  });

  it.each(["which is better for my build", "what is the best item for my build", "price check", "how much is this worth", "is this worth using", "order a pizza", "what does the highest tier of life give", "which is stronger"])(
    "%s is not a ranking by value (or is not a pure one)",
    (q) => {
      const r = rankingRequest(q);
      expect(!r || !r.pure).toBe(true);
    },
  );
  it.each(["which is better for my build", "price check", "how much is this worth", "order a pizza", "which is stronger"])("%s is no ranking at all", (q) => expect(rankingRequest(q)).toBeUndefined());
});

describe("rankEntries", () => {
  const deps = (over: Partial<RankDeps> = {}): RankDeps => ({ rate: async (n: string, a: number) => ({ "Orb of Chance": 0.1, "Divine Orb": 100 })[n]! * a, divineInExalted: async () => 100, ...over });

  it("shows a listing row in the currency it asks, and orders it by its worth", async () => {
    const vaal = { ...estimate(12), estimate: { price: 12, asks: { price: { amount: 3, currency: "Vaal Orb" } } } } as unknown as PriceOutcome;
    const r = await rankEntries([{ name: "A", check: { card: card("A") } }, { name: "B", check: { card: card("B") } }], deps({ estimate: async (c: MarketCardData) => (c.name === "A" ? estimate(5) : vaal) }));
    const s = showRanking(r);
    expect(s.headline).toBe("Highest: B, about 3 Vaal Orbs.");
    expect(s.table).toContain("| 2 | A | about 5 Exalted |");
    expect(s.numbers).toContain("3");
  });


  it("ranks exchange items and listings together, highest first, and keeps the unpriced ones last with their reasons", async () => {
    const entries: RankEntry[] = [
      { name: "Apron", check: { card: card("Apron") } },
      { name: "Omen of Chance", check: cur("Orb of Chance", 10) },
      { name: "Ring", check: { card: card("Ring") } },
      { name: "Divine", check: cur("Divine Orb", 3) },
      { name: "Odd", check: { message: "That can't be priced this way." } },
    ];
    const estimates: Record<string, PriceOutcome> = { Apron: estimate(2), Ring: { kind: "none", reason: "no similar listings found", settled: true } };
    const r = await rankEntries(entries, deps({ estimate: async (c: MarketCardData) => estimates[c.name ?? ""]! }));
    expect(r.rows.map((x) => x.name)).toEqual(["Divine", "Apron", "Omen of Chance", "Ring", "Odd"]);
    expect(r.rows.map((x) => x.exalted)).toEqual([300, 2, 1, undefined, undefined]);
    expect(r.rows[0]).toMatchObject({ source: "exchange rate" });
    expect(r.rows[3]).toMatchObject({ reason: "no similar listings found" });
    const s = showRanking(r);
    expect(s.headline).toBe("Highest: Divine, about 3 Divine (about 300 Exalted).");
    expect(s.table).toContain("| 2 | Apron | about 2 Exalted | listings, estimate |");
    expect(s.table).toContain("| - | Ring | no price | no similar listings found |");
    expect(s.note).toContain("3 of 5 priced");
  });

  it("ranks lowest first when asked", async () => {
    const r = await rankEntries([{ name: "A", check: cur("Divine Orb") }, { name: "B", check: cur("Orb of Chance") }], deps(), { order: "lowest" });
    expect(r.rows.map((x) => x.name)).toEqual(["B", "A"]);
    expect(showRanking(r).headline).toMatch(/^Lowest: B, /);
  });

  it("prices one after another, the exchange's items first, and reports progress", async () => {
    const log: string[] = [];
    let running = 0;
    let most = 0;
    const slow = async <T,>(v: T): Promise<T> => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 2));
      running--;
      return v;
    };
    const entries: RankEntry[] = [
      { name: "U1", check: { card: card("U1") } },
      { name: "C1", check: cur("Orb of Chance") },
      { name: "U2", check: { card: card("U2") } },
      { name: "C2", check: cur("Divine Orb") },
    ];
    const progress: string[] = [];
    await rankEntries(
      entries,
      deps({
        rate: (n: string, a: number) => (log.push(`rate ${n}`), slow(1 * a)),
        estimate: (c: MarketCardData) => (log.push(`trade ${c.name}`), slow(estimate(3))),
      }),
      { onProgress: (d, t, n) => progress.push(`${d}/${t} ${n}`) },
    );
    expect(log).toEqual(["rate Orb of Chance", "rate Divine Orb", "trade U1", "trade U2"]);
    expect(most).toBe(1);
    expect(progress).toEqual(["1/4 C1", "2/4 C2", "3/4 U1", "4/4 U2"]);
  });

  it("with the trade lookup off prices the exchange's items and says why the rest have no price", async () => {
    const r = await rankEntries([{ name: "Ring", check: { card: card("Ring") } }, { name: "Omen", check: cur("Orb of Chance") }], deps());
    expect(r.rows[0]).toMatchObject({ name: "Omen", exalted: 0.1 });
    expect(r.rows[1]!.reason).toMatch(/trade lookups are off/);
  });

  it("searches an item the exchange doesn't list by name, and says when the exchange can't be read", async () => {
    const trade: string[] = [];
    const nameOnly = async (n: string): Promise<number> => {
      throw new Error(`Nobody traded ${n} on the exchange in the last full hour.`);
    };
    const r = await rankEntries([{ name: "Rune", check: cur("Rune", 1, true) }], deps({ rate: nameOnly, estimate: async (c: MarketCardData) => (trade.push(c.name ?? ""), estimate(4)) }));
    expect(trade).toEqual(["Rune"]);
    expect(r.rows[0]).toMatchObject({ exalted: 4 });
    const down = await rankEntries([{ name: "Omen", check: cur("Orb of Chance", 1, true) }], deps({ rate: async () => { throw new Error("The currency exchange data isn't available right now (503)."); } }));
    expect(down.rows[0]!.reason).toMatch(/exchange could not be read/);
  });

  it("after a rate limit longer than a batch waits, the rest of the trade items say so and are not tried", async () => {
    const asked: string[] = [];
    const r = await rankEntries(
      [1, 2, 3].map((i) => ({ name: `U${i}`, check: { card: card(`U${i}`) } })),
      deps({ estimate: async (c: MarketCardData) => (asked.push(c.name ?? ""), c.name === "U1" ? { kind: "none", reason: "limited", retryAfter: 42 } : estimate(1)) }),
    );
    expect(asked).toEqual(["U1"]);
    expect(r.rows.map((x) => x.reason)).toEqual(Array(3).fill("the trade site is rate limiting this app, try again in 42 seconds"));
  });

  it("stops asking the trade site when the batch has taken its time", async () => {
    let t = 0;
    const r = await rankEntries(
      [1, 2, 3].map((i) => ({ name: `U${i}`, check: { card: card(`U${i}`) } })),
      deps({ now: () => t, estimate: async () => ((t += 70_000), estimate(2)) }),
      { budgetMs: 100_000 },
    );
    expect(r.rows.map((x) => x.exalted)).toEqual([2, 2, undefined]);
    expect(r.rows[2]!.reason).toMatch(/ran out of time/);
  });

  it("prices at most 12 items by default and says how many were left out", async () => {
    const entries = Array.from({ length: 15 }, (_, i) => ({ name: `C${i}`, check: cur("Orb of Chance") }));
    const r = await rankEntries(entries, deps());
    expect(r.rows).toHaveLength(12);
    expect(r.cut).toBe(3);
    expect(showRanking(r).note).toContain("Only the first 12 are priced; 3 more were left out.");
    expect((await rankEntries(entries, deps(), { cap: 4 })).rows).toHaveLength(4);
  });

  it("names rows with one name apart, and marks a glut as at most", async () => {
    const r = await rankEntries([{ name: "Ring", check: { card: card("Ring") } }, { name: "Ring", check: { card: card("Ring") } }], deps({ estimate: async () => estimate(2, 5) }));
    expect(r.rows.map((x) => x.name)).toEqual(["Ring", "Ring (2)"]);
    expect(r.rows[0]).toMatchObject({ exalted: 5, atMost: true });
    expect(showRanking(r).headline).toBe("Highest: Ring, at most about 5 Exalted (tied).");
  });
});

describe("the ranking's text", () => {
  const r = { order: "highest" as const, divine: 100, cut: 0, rows: [{ name: "A", exalted: 250, source: "exchange rate" }, { name: "B", exalted: 0.5, source: "exchange rate" }, { name: "C", source: "", reason: "no similar listings found" }] };

  it("leads with one bold line that names the top item and every number stays allowed", () => {
    const s = showRanking(r);
    expect(s.headline).toBe("Highest: A, about 2.5 Divine (about 250 Exalted).");
    expect(s.numbers).toEqual(expect.arrayContaining(["2.5", "250", "0.5", "2", "3"]));
    expect(rankingText(s).startsWith(`**${s.headline}**\n\n| # |`)).toBe(true);
  });

  it("gives the model the whole ranking and the line to lead with", () => {
    const facts = rankingFacts(r, showRanking(r));
    expect(facts).toContain("1. A: about 2.5 Divine");
    expect(facts).toContain("2. B: under 1 Exalted");
    expect(facts).toContain("- C: no price (no similar listings found).");
    expect(facts).toContain("**Highest: A,");
  });

  it("puts the line and the table into a model's answer that left them out, and never twice", () => {
    const s = showRanking(r);
    const added = withRanking("A is the one to sell first.", s);
    expect(added.startsWith(`**${s.headline}**\n\n| # |`)).toBe(true);
    expect(added).toContain("A is the one to sell first.");
    expect(withRanking(added, s)).toBe(added);
    const own = withRanking(`**${s.headline}**\n\nSell A first.`, s);
    expect(own.match(/Highest: A/g)).toHaveLength(1);
    expect(own).toContain("| A |");
  });

  it("shows prices in Divine only from one Divine up", () => {
    expect(showValue(40, 100).text).toBe("about 40 Exalted");
    expect(showValue(100, 100).text).toBe("about 1 Divine (about 100 Exalted)");
    expect(showValue(0.4, 100).text).toBe("under 1 Exalted");
  });
});
