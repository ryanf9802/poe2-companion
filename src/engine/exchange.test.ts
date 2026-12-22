import { describe, expect, it, vi } from "vitest";
import { describeMovers, describeRate, ExchangeRates } from "./exchange";

const C = "Metadata/Items/Currency/Currency";
const DIV = `${C}ModValues`;
const EX = `${C}AddModToRare`;
const CHAOS = `${C}RerollRare`;
const ANNUL = `${C}RemoveMod`;
const market = (league: string, a: string, va: number, b: string, vb: number) => ({ league, market_pair: [a, b], volume_traded: { [a]: va, [b]: vb } });
const LEAGUE = "Conquerors of Wraeclast";
// 2026-12-15 04:20 UTC: the last full hour is 03:00-04:00.
const NOW = Date.UTC(2026, 11, 15, 4, 20);
const LAST = Date.UTC(2026, 11, 15, 3) / 1000;

function setup(hours: Record<number, unknown[]>) {
  const urls: string[] = [];
  const findItem = vi.fn(async (name: string) => (/annul/i.test(name) ? { id: ANNUL, name: "Orb of Annulment" } : undefined));
  const rates = new ExchangeRates({
    userAgent: "test",
    now: () => NOW,
    findItem,
    fetchImpl: (async (url: string) => {
      urls.push(url);
      const markets = hours[Number(url.split("/").at(-1))];
      return markets ? new Response(JSON.stringify({ markets })) : new Response("", { status: 404 });
    }) as unknown as typeof fetch,
  });
  return { rates, urls, findItem };
}
const BASE = [
  market(LEAGUE, EX, 14279, DIV, 100),
  market(LEAGUE, DIV, 10, CHAOS, 270),
  market(LEAGUE, ANNUL, 50, DIV, 100),
  market(`HC ${LEAGUE}`, EX, 900, DIV, 10),
  market("Standard", EX, 300, DIV, 10),
];

describe("ExchangeRates", () => {
  it("gives the traded rate in the main league, both ways, with a day's change", async () => {
    const { rates } = setup({ [LAST]: BASE, [LAST - 86400]: [market(LEAGUE, EX, 12000, DIV, 100)] });
    const r = await rates.rate("divine", "exalted");
    expect(r).toMatchObject({ league: LEAGUE, rate: 142.79, volume: 100, dayAgo: 120 });
    const text = describeRate(r, 3, NOW);
    expect(text).toContain("3 Divine Orb = 428 Exalted Orb");
    expect(text).toContain("ended 20 min ago");
    expect(text).toContain("was 120 Exalted Orb (up 19% since)");
    expect((await rates.rate("ex", "div")).rate).toBeCloseTo(1 / 142.79);
  });

  it("links through a common currency when there is no direct market", async () => {
    const { rates } = setup({ [LAST]: BASE });
    const r = await rates.rate("Orb of Annulment", "Exalted Orb");
    expect(r.rate).toBeCloseTo(2 * 142.79);
    expect(r.via?.name).toBe("Divine Orb");
  });

  it("answers for hardcore or a named league when asked", async () => {
    const { rates } = setup({ [LAST]: BASE });
    expect((await rates.rate("div", "ex", "hardcore")).rate).toBe(90);
    expect((await rates.rate("div", "ex", "standard")).rate).toBe(30);
  });

  it("falls back an hour when the newest isn't published, and doesn't refetch", async () => {
    const { rates, urls } = setup({ [LAST - 3600]: BASE });
    expect((await rates.rate("div", "ex")).hour).toBe(LAST - 3600);
    const before = urls.filter((u) => u.endsWith(String(LAST - 3600))).length;
    await rates.rate("div", "chaos");
    expect(urls.filter((u) => u.endsWith(String(LAST - 3600)))).toHaveLength(before);
  });

  it("explains unknown names and missing markets", async () => {
    const { rates } = setup({ [LAST]: BASE });
    await expect(rates.rate("Blorb", "div")).rejects.toThrow('No currency called "Blorb"');
    await expect(setup({ [LAST]: [market(LEAGUE, EX, 1, DIV, 1)] }).rates.rate("chaos", "div")).rejects.toThrow("Nobody traded");
  });
});

describe("market movers", () => {
  const DAY = 86400;
  const now = [
    market(LEAGUE, EX, 14000, DIV, 100),
    market(LEAGUE, ANNUL, 50, DIV, 100), // 0.5... 1 annul = 2 div
    market(LEAGUE, CHAOS, 2000, DIV, 20), // 1 chaos = 0.01 div
    market(LEAGUE, "spike", 5, DIV, 0.9), // 5 trades, 0.18 div each
    market(LEAGUE, "good", 100, DIV, 140), // 1.4 div each, busy
    market(LEAGUE, DIV, 0.5, "thin", 1), // unrelated and thin
    market(LEAGUE, "dust", 4, DIV, 0.5), // too thin to rank
  ];
  const before = [
    market(LEAGUE, EX, 10000, DIV, 100),
    market(LEAGUE, ANNUL, 100, DIV, 100), // 1 annul = 1 div
    market(LEAGUE, CHAOS, 2000, DIV, 10),
    market(LEAGUE, "spike", 500, DIV, 0.5), // 0.001 div each
    market(LEAGUE, "good", 100, DIV, 100), // 1.0 div each
    market(LEAGUE, "dust", 4, DIV, 0.5),
  ];

  it("compares each currency's value in Divine with the same hour days earlier, with a volume floor", async () => {
    const { rates, urls } = setup({ [LAST]: now, [LAST - 3 * DAY]: before });
    const m = await rates.movers(3, 5);
    expect(urls.filter((u) => !u.endsWith(String(LAST)))).toEqual([expect.stringContaining(String(LAST - 3 * DAY))]);
    expect(m.risers.map((x) => x.currency.id)).toEqual([ANNUL, CHAOS, "good"]);
    expect(m.risers[0]).toMatchObject({ change: 100, volume: 50, volumeBefore: 100 });
    expect(m.risers[1]!.change).toBeCloseTo(100);
    expect(m.risers[2]!.change).toBeCloseTo(40);
    // +17900% on 5 trades, idle the other day: counted, never listed.
    expect(m.risers.some((x) => x.currency.id === "spike")).toBe(false);
    expect(m.fallers.map((x) => x.currency.id)).toEqual([EX]);
    expect(m.fallers[0]!.change).toBeCloseTo((1 / 140 / (1 / 100) - 1) * 100);
    expect(m.thin).toBe(2);
    expect(m.divine).toMatchObject({ now: 140, before: 100 });
    const text = describeMovers(m, NOW);
    expect(text).toContain("3 days apart");
    expect(text).toContain("Divine Orb itself, in Exalted Orb: 100 -> 140 (+40%)");
    expect(text).toContain("2 thinly traded items left out");
    expect(text).not.toContain("spike");
    expect(text).toMatch(/traded then 100 \(about 100 Divine worth\), now 50 \(about 100 Divine worth\)/);
    expect(text).toContain("ended 20 min ago");
  });

  it("asks for at most the one extra hour, then the hour before it, and caches them", async () => {
    const { rates, urls } = setup({ [LAST]: now, [LAST - 7 * DAY - 3600]: before });
    const m = await rates.movers(7);
    expect(m.earlier).toBe(LAST - 7 * DAY - 3600);
    expect(urls).toHaveLength(3);
    await rates.movers(7);
    expect(urls).toHaveLength(4); // the missing hour is asked for again, nothing else is
  });

  it("says plainly when the earlier hour or the league isn't there", async () => {
    await expect(setup({ [LAST]: now }).rates.movers(1)).rejects.toThrow(/isn't available for 1 day ago/);
    await expect(setup({ [LAST]: now, [LAST - DAY]: before }).rates.movers(1, 5, "Nowhere League")).resolves.toMatchObject({ league: LEAGUE });
    await expect(setup({ [LAST]: now, [LAST - DAY]: [market("Standard", EX, 300, DIV, 10)] }).rates.movers(1)).rejects.toThrow(/no exchange data 1 day ago/);
  });

  it("names the listed currencies from their ids when the lookup is there", async () => {
    const urls: string[] = [];
    const rates = new ExchangeRates({
      userAgent: "test",
      now: () => NOW,
      findItem: async () => undefined,
      namesOf: async (ids) => new Map(ids.map((id) => [id, id === ANNUL ? "Orb of Annulment" : "Other"])),
      fetchImpl: (async (url: string) => {
        urls.push(url);
        const markets = ({ [LAST]: now, [LAST - DAY]: before } as Record<number, unknown[]>)[Number(url.split("/").at(-1))];
        return markets ? new Response(JSON.stringify({ markets })) : new Response("", { status: 404 });
      }) as unknown as typeof fetch,
    });
    expect((await rates.movers(1)).risers[0]!.currency.name).toBe("Orb of Annulment");
  });
});
