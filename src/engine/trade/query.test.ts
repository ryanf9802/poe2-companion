import { describe, expect, it } from "vitest";
import { BOW_CARD, HELM_CARD, STATS, UNIQUE_CARD } from "./fixtures";
import { categoryFor, planSearches, StatIndex, type SearchStep } from "./query";

const stats = new StatIndex(STATS);
const steps = (r: ReturnType<typeof planSearches>): SearchStep[] => {
  if (!Array.isArray(r)) throw new Error(r.reason);
  return r;
};
const filters = (s: SearchStep) => ((s.query as { query: { stats: Array<{ filters: Array<{ id: string; value: { min: number } }> }> } }).query.stats[0]!.filters.map((f) => [f.id, f.value.min]));

describe("planSearches", () => {
  const card = HELM_CARD();

  it("starts from the starting filters, in the item's category, matching corrupted state", () => {
    const [first] = steps(planSearches(card, false, stats));
    expect(filters(first!)).toEqual([["explicit.stat_life", 70], ["explicit.stat_fire", 35]]);
    const q = (first!.query as { query: { filters: Record<string, { filters: Record<string, { option: string }> }> }; sort: unknown }).query;
    expect(q.filters.type_filters!.filters.category!.option).toBe("armour.helmet");
    expect(q.filters.misc_filters!.filters.corrupted!.option).toBe("false");
    expect((first!.query as { sort: unknown }).sort).toEqual({ price: "asc" });
    expect(steps(planSearches(card, true, stats))[0]!.query).toMatchObject({ query: { filters: { misc_filters: { filters: { corrupted: { option: "true" } } } } } });
  });

  it("loosens in the card's order: lower the last starting filter, then drop it", () => {
    const s = steps(planSearches(card, false, stats));
    expect(s.map((x) => x.loosened)).toEqual([false, true, true]);
    expect(filters(s[1]!)).toEqual([["explicit.stat_life", 70], ["explicit.stat_fire", 25]]);
    expect(filters(s[2]!)).toEqual([["explicit.stat_life", 70]]);
    expect(s.length).toBeLessThanOrEqual(3);
  });

  it("never exceeds three searches", () => {
    for (const c of [card, BOW_CARD(), UNIQUE_CARD()]) expect(steps(planSearches(c, false, stats)).length).toBeLessThanOrEqual(3);
  });

  it("a unique is searched by name with its rolls, then by name alone", () => {
    const s = steps(planSearches(UNIQUE_CARD(), false, new StatIndex([...STATS])));
    expect((s[0]!.query as { query: { name: string } }).query.name).toBe("Bramblejack");
    expect(JSON.stringify(s[0]!.query)).not.toContain("category");
    expect(s[s.length - 1]!.label).toMatch(/name alone|name and/);
  });

  it("prefers the local stat on a weapon and the global one elsewhere", () => {
    expect(stats.idFor("#% increased Physical Damage", "weapon.bow")).toBe("explicit.stat_pdmg_local");
    expect(stats.idFor("#% increased Physical Damage", "accessory.ring")).toBe("explicit.stat_pdmg");
    expect(stats.idFor("+# to maximum Life", "armour.helmet")).toBe("explicit.stat_life");
  });

  it("fails with a reason when the stats or the category can't be matched", () => {
    expect(planSearches(card, false, new StatIndex([]))).toMatchObject({ reason: expect.stringMatching(/no matching stat/) });
    expect(planSearches({ ...card, category: "Mystery" }, false, stats)).toMatchObject({ reason: expect.stringMatching(/category/) });
  });
});

describe("categoryFor", () => {
  it("maps item classes", () => {
    expect(categoryFor("Body Armours")).toBe("armour.chest");
    expect(categoryFor("Helmet")).toBe("armour.helmet");
    expect(categoryFor("Quarterstaves")).toBe("weapon.warstaff");
    expect(categoryFor("Nothing")).toBeUndefined();
  });
});
