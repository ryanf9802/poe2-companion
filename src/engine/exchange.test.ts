import { describe, expect, it, vi } from "vitest";
import { describeRate, ExchangeRates } from "./exchange";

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
