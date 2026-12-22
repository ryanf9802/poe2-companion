import { describe, expect, it } from "vitest";
import { ExchangeRates, type CategoryPrices } from "../exchange";
import { categoriesFrom, CATEGORY_MIN_MEMBERS, findCategory, summariseCategory, tradeSample } from "./category";
import { nameCheck, type NameContext } from "./byname";
import { rankEntries, rankingRequest, rankingText, showRanking, type RankDeps, type RankEntry } from "./compare";
import type { PriceOutcome } from "../trade/service";

const C = "Metadata/Items/Currency/";
const DIV = `${C}CurrencyModValues`;
const EX = `${C}CurrencyAddModToRare`;
const omenId = (n: string) => `${C}Omen${n}`;
const eyeId = (n: string) => `Metadata/Items/SoulCores/${n}Gaze`;
const lineageId = (n: string) => `Metadata/Items/Gem/SupportGem${n}`;
const LEAGUE = "Early Access";
const NOW = Date.UTC(2026, 11, 15, 4, 20);
const LAST = Date.UTC(2026, 11, 15, 3) / 1000;
const market = (a: string, va: number, b: string, vb: number) => ({ league: LEAGUE, market_pair: [a, b], volume_traded: { [a]: va, [b]: vb } });
/** An item worth `divine` Divine each, `units` of it traded. */
const priced = (id: string, divine: number, units: number) => market(id, units, DIV, units * divine);

const categories = categoriesFrom({
  lineage: ["Uhtred's Augury", "Viridi's Lead", "Uruk's Smelting", "Rakiata's Flow", "Zerphi's Infamy"],
  eyes: ["Amanamu's Gaze", "Kurgal's Gaze", "Tecrod's Gaze", "Ulaman's Gaze"],
});
const cat = (key: string) => categories.find((c) => c.key === key)!;

function exchange(now: unknown[], dayAgo?: unknown[], names: Record<string, string> = {}) {
  const hours: Record<number, unknown[]> = { [LAST]: now, ...(dayAgo ? { [LAST - 86400]: dayAgo } : {}) };
  return new ExchangeRates({
    userAgent: "test",
    now: () => NOW,
    findItem: async () => undefined,
    namesOf: async (ids) => new Map(ids.flatMap((id) => (names[id] ? [[id, names[id]!] as [string, string]] : []))),
    fetchImpl: (async (url: string) => {
      const markets = hours[Number(url.split("/").at(-1))];
      return markets ? new Response(JSON.stringify({ markets })) : new Response("", { status: 404 });
    }) as unknown as typeof fetch,
  });
}
const divineInEx = market(DIV, 10, EX, 1000); // 1 Divine = 100 Exalted

describe("recognising a category", () => {
  it.each([
    ["omens", "omens"],
    ["Omen", "omens"],
    ["the omens", "omens"],
    ["abyssal eyes", "eyes"],
    ["Abyssal Eye", "eyes"],
    ["abyss eyes", "eyes"],
    ["eyes", "eyes"],
    ["lineage supports", "lineage"],
    ["lineage support gems", "lineage"],
    ["lineage gems", "lineage"],
    ["lineage", "lineage"],
    ["runes", "runes"],
    ["soul cores", "soulcores"],
    ["essences", "essences"],
    ["distilled emotions", "emotions"],
    ["uncut gems", "uncut"],
  ])("%s is %s", (q, key) => {
    expect(findCategory(q, categories)?.key).toBe(key);
  });

  it("is not made of a single item's name", () => {
    for (const q of ["Omen of Light", "Uhtred's Augury", "Amanamu's Gaze", "Divine Orb", "tablets", "waystones", "Headhunter"]) expect(findCategory(q, categories)).toBeUndefined();
  });

  it("is found by nameCheck before anything else, and an unknown name says what was tried", () => {
    const ctx: NameContext = { uniques: [], bases: [], stackables: [], gameVersion: "1", categories };
    expect(nameCheck("lineage supports", ctx)).toMatchObject({ category: { key: "lineage" } });
    const unknown = nameCheck("blorpgrab", ctx);
    expect(unknown).toMatchObject({ message: expect.stringContaining("not one of the groups the app prices as a whole (omens, abyssal eyes, lineage supports") });
    expect(JSON.stringify(unknown)).not.toContain("category");
  });

  it("matches exchange ids by path and, where the tables list members, by name", () => {
    expect(cat("omens").match(omenId("OnChaosPrefix"))).toBe(true);
    expect(cat("omens").match(`${C}CurrencyModValues`)).toBeUndefined();
    expect(cat("eyes").match(eyeId("Amanamus"))).toBe("Amanamu's Gaze");
    expect(cat("eyes").match("Metadata/Items/SoulCores/RuneFirePerfect")).toBeUndefined();
    expect(cat("lineage").match(lineageId("UhtredsAugury"))).toBe("Uhtred's Augury");
    expect(cat("lineage").match("Metadata/Items/Gems/SupportGemLineageViridisLead")).toBe("Viridi's Lead");
    expect(cat("lineage").match("Metadata/Items/Gems/SupportGemAilithLineage")).toBe(true);
    expect(cat("lineage").match("Metadata/Items/Gem/SupportGemWildshardsThree")).toBeUndefined();
    expect(cat("lineage").match("Metadata/Items/Gems/SupportGemUncut4")).toBeUndefined();
    expect(cat("runes").match("Metadata/Items/SoulCores/RuneFirePerfect")).toBe(true);
    expect(cat("essences").match(`${C}CurrencyPerfectEssenceAttack`)).toBe(true);
  });
});

describe("a category from the exchange's last full hour", () => {
  const omens = [priced(omenId("A"), 0.02, 500), priced(omenId("B"), 0.5, 40), priced(omenId("C"), 2, 20), priced(omenId("D"), 8, 10), priced(omenId("E"), 0.1, 100), priced(omenId("Thin"), 90, 0.001)];
  const names = { [omenId("A")]: "Omen of A", [omenId("B")]: "Omen of B", [omenId("C")]: "Omen of C", [omenId("D")]: "Omen of D", [omenId("E")]: "Omen of E" };

  it("counts busy members, takes the median and names the top three and the cheapest", async () => {
    const rates = exchange([divineInEx, ...omens], undefined, names);
    const p = await rates.category(cat("omens").match);
    expect(p.matched).toBe(6);
    expect(p.members.map((m) => m.currency.id)).toEqual([omenId("D"), omenId("C"), omenId("B"), omenId("E"), omenId("A")]);
    expect(p.divineInExalted).toBe(100);
    const s = summariseCategory(cat("omens"), p)!;
    expect(s.measure).toBe("median of 5 omens");
    expect(s.exalted).toBeCloseTo(50); // the median is Omen of B, 0.5 Divine
    expect(s.top.map((m) => m.name)).toEqual(["Omen of D", "Omen of C", "Omen of B"]);
    expect(s.cheapest).toMatchObject({ name: "Omen of A", exalted: expect.closeTo(2) });
    expect(s).toMatchObject({ priced: 5, matched: 6 });
  });

  it("leaves out an item that was not busy a day earlier too", async () => {
    const earlier = [divineInEx, priced(omenId("A"), 0.02, 500), priced(omenId("B"), 0.5, 40), priced(omenId("C"), 2, 20), priced(omenId("D"), 8, 0.01), priced(omenId("E"), 0.1, 100)];
    const p = await exchange([divineInEx, ...omens], earlier, names).category(cat("omens").match);
    expect(p.members.map((m) => m.currency.id)).not.toContain(omenId("D"));
    expect(p.members).toHaveLength(4);
  });

  it("uses names the game data gave and asks only for the few it shows when it has none", async () => {
    const asked: string[][] = [];
    const rates = new ExchangeRates({
      userAgent: "t",
      now: () => NOW,
      findItem: async () => undefined,
      namesOf: async (ids) => (asked.push(ids), new Map(ids.map((id) => [id, `N ${id.split("/").at(-1)}`]))),
      fetchImpl: (async (url: string) => (Number(url.split("/").at(-1)) === LAST ? new Response(JSON.stringify({ markets: [divineInEx, ...omens] })) : new Response("", { status: 404 }))) as unknown as typeof fetch,
    });
    const p = await rates.category(cat("omens").match);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.length).toBeLessThanOrEqual(4);
    expect(p.members[0]!.currency.name).toBe("N OmenD");
    const eyes = await exchange([divineInEx, priced(eyeId("Amanamus"), 3, 30), priced(eyeId("Kurgals"), 2, 30), priced(eyeId("Tecrods"), 1, 30)]).category(cat("eyes").match);
    expect(eyes.members.map((m) => m.currency.name)).toEqual(["Amanamu's Gaze", "Kurgal's Gaze", "Tecrod's Gaze"]);
  });

  it("gives no median when fewer than three members were busy", async () => {
    const p = await exchange([divineInEx, priced(eyeId("Amanamus"), 3, 30), priced(eyeId("Kurgals"), 2, 30)]).category(cat("eyes").match);
    expect(p.members).toHaveLength(2);
    expect(summariseCategory(cat("eyes"), p)).toBeUndefined();
    expect(CATEGORY_MIN_MEMBERS).toBe(3);
  });
});

describe("the ranking of categories", () => {
  const hourOf = (key: string, divines: number[]): CategoryPrices => ({
    league: LEAGUE,
    hour: LAST,
    matched: divines.length,
    members: divines.map((d, i) => ({ currency: { id: `${key}${i}`, name: `${key} ${i + 1}` }, divine: d, volume: 10, volumeDivine: 10 * d })).sort((a, b) => b.divine - a.divine),
    divineInExalted: 100,
  });
  const prices: Record<string, CategoryPrices> = {
    eyes: hourOf("Eye", [4, 3, 2, 1]),
    omens: hourOf("Omen", [0.01, 0.05, 0.1, 0.5, 8]),
    lineage: hourOf("Lineage", [0.2, 0.3, 0.4, 20, 25, 30]),
  };
  const deps = (over: Partial<RankDeps> = {}): RankDeps => ({
    rate: async () => {
      throw new Error("not on the exchange");
    },
    category: async (c) => prices[c.key]!,
    divineInExalted: async () => 100,
    ...over,
  });
  const asked = (): RankEntry[] => ["eyes", "omens", "lineage"].map((k) => ({ name: cat(k).label, check: { category: cat(k) } }));

  it("sees the player's question as a ranking of three things to answer in code", () => {
    const q = "what's worth the most in general: abyssal eyes, omens or lineage supports";
    expect(rankingRequest(q)).toMatchObject({ order: "highest", pure: true, names: ["abyssal eyes", "omens", "lineage supports"] });
    const ctx: NameContext = { uniques: [], bases: [], stackables: [], gameVersion: "1", categories };
    for (const n of rankingRequest(q)!.names) expect(nameCheck(n, ctx)).toHaveProperty("category");
  });

  it("ranks categories on their medians with the top members in each row, and says so", async () => {
    const r = await rankEntries(asked(), deps());
    expect(r.rows.map((x) => x.name)).toEqual(["Lineage Supports", "Abyssal Eyes", "Omens"]);
    const s = showRanking(r);
    expect(s.headline).toBe("Highest in general: Lineage Supports, median about 10 Divine (about 1000 Exalted); top: Lineage 6 (30 Divine), Lineage 5 (25 Divine), Lineage 4 (20 Divine).");
    const text = rankingText(s);
    expect(text).toContain("median of 6 lineage supports; top: Lineage 6 (30 Divine)");
    expect(text).toContain("median of 4 abyssal eyes");
    expect(text).toContain("cheapest: Omen 1 (1 Exalted)");
    expect(s.note).toContain("Categories are compared on the median");
    expect(s.note).toContain("3 of 3 priced");
    expect(s.numbers).toEqual(expect.arrayContaining(["6", "30", "10", "1000"]));
  });

  it("with one category asked leads with its own name and the median", async () => {
    const r = await rankEntries([asked()[0]!], deps());
    expect(showRanking(r).headline).toMatch(/^Abyssal Eyes, median about 2.5 Divine \(about 250 Exalted\); top: Eye 1 \(4 Divine\)/);
  });

  it("is never 'I don't know an item called' for a category, and says why it has no price", async () => {
    const r = await rankEntries(asked(), deps({ category: async () => hourOf("x", [1, 2]) }));
    const text = rankingText(showRanking(r));
    expect(text).not.toContain("I don't know an item called");
    expect(text).toContain("only 2 of the 2 abyssal eyes the exchange lists traded enough");
    const unread = await rankEntries(asked(), deps({ category: async () => Promise.reject(new Error("GGG's exchange data isn't available.")) }));
    expect(rankingText(showRanking(unread))).toContain("the exchange could not be read (GGG's exchange data isn't available)");
  });

  it("falls back to at most three named members on the trade site when the exchange has too few, and says only those were checked", async () => {
    const searched: string[] = [];
    const est = (price: number): PriceOutcome => ({ kind: "estimate", estimate: { price, low: price, high: price, used: 5, seen: 5 }, units: {}, league: "L", searches: 1, loosened: false, headline: "", detail: "", numbers: [] }) as unknown as PriceOutcome;
    const r = await rankEntries(
      [asked()[2]!],
      deps({
        category: async () => hourOf("x", [1]),
        estimate: async (card) => (searched.push(card.trade?.type ?? ""), est(searched.length * 10)),
      }),
    );
    expect(searched).toEqual(tradeSample(cat("lineage")).map((m) => m.name));
    expect(searched).toHaveLength(3);
    expect(r.rows[0]).toMatchObject({ exalted: 20, category: { measure: "median of 3 lineage supports checked, of 5" } });
    const text = rankingText(showRanking(r));
    expect(text).toContain("only 3 of 5 lineage supports");
    expect(text).toContain("not a price for the category as a whole");
  });

  it("gives a plain reason when there is nothing to fall back on", async () => {
    const r = await rankEntries([{ name: "Omens", check: { category: cat("omens") } }], deps({ category: async () => hourOf("x", [1]) }));
    expect(r.rows[0]!.reason).toContain("can't price omens as a whole: only 1 of the 1 omens");
  });

  it("ranks a category beside an ordinary item", async () => {
    const r = await rankEntries([{ name: "Omens", check: { category: cat("omens") } }, { name: "Divine", check: { currency: { name: "Divine Orb", amount: 3 } } }], deps({ rate: async (_n, a) => 100 * a }));
    expect(r.rows.map((x) => x.name)).toEqual(["Divine", "Omens"]);
    expect(showRanking(r).headline).toBe("Highest in general: Divine, about 3 Divine (about 300 Exalted).");
  });
});
