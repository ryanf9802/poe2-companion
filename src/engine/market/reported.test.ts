import { describe, expect, it } from "vitest";
import { analyzeItem } from "../analyze";
import { GameDataIndex } from "../data/gamedata";
import type { GameData } from "../data/types";
import { parseItem } from "../item/parse";
import { STATS } from "../trade/fixtures";
import { planSearches, StatIndex, type SearchStep } from "../trade/query";
import { BROAD_TOTAL, PriceService } from "../trade/service";
import { base, ladder } from "./fixtures";
import { priceCheck, priceFacts } from "./pricecheck";
import type { MarketCardData } from "./types";

// Items shaped like the real reports of rares priced far too low and uniques priced on the wrong base (issue #146).
// The names, ladders and stat ids are invented; no request is made.
const data: GameData = {
  gameVersion: "9.9.9.9",
  source: "test",
  builtAt: "2026-01-01",
  implicits: {},
  bases: [
    base("Hide Gloves", "Gloves", ["gloves", "default"], 1),
    base("Iron Band", "Ring", ["ring", "default"], 1),
    base("Hide Quiver", "Quiver", ["quiver", "default"], 1),
    base("Leather Boots", "Boots", ["boots", "default"], 1),
  ],
  mods: [
    ...ladder("LightAtk", "prefix", (lo) => `Adds (${lo}-${lo + 2}) to (${lo + 47}-${lo + 58}) Lightning damage to Attacks`, [[1, 1]], [["gloves", 1], ["quiver", 1]]),
    ...ladder("PhysAtk", "prefix", (lo) => `Adds (${lo}-${lo + 2}) to (${lo + 4}-${lo + 7}) Physical Damage to Attacks`, [[1, 4]], [["gloves", 1], ["quiver", 1]]),
    ...ladder("Accuracy", "suffix", (lo) => `+(${lo}-${lo + 30}) to Accuracy Rating`, [[1, 90]], [["gloves", 1]]),
    ...ladder("FireRes", "suffix", (lo) => `+(${lo}-${lo + 4})% to Fire Resistance`, [[1, 36]], [["ring", 1]]),
    ...ladder("ColdRes", "suffix", (lo) => `+(${lo}-${lo + 4})% to Cold Resistance`, [[1, 36]], [["ring", 1]]),
    ...ladder("LightRes", "suffix", (lo) => `+(${lo}-${lo + 4})% to Lightning Resistance`, [[1, 36]], [["ring", 1]]),
    ...ladder("Life", "prefix", (lo) => `+(${lo}-${lo + 9}) to maximum Life`, [[1, 20], [20, 70]], [["ring", 1], ["gloves", 1]]),
    ...ladder("Leech", "suffix", (lo) => `Leech (${lo}-${lo + 1})% of Physical Attack Damage as Life`, [[1, 5]], [["gloves", 1]]),
    ...ladder("Str", "suffix", (lo) => `+(${lo}-${lo + 3}) to Strength`, [[1, 5], [20, 30]], [["ring", 1], ["gloves", 1]]),
    ...ladder("Int", "suffix", (lo) => `+(${lo}-${lo + 3}) to Intelligence`, [[1, 5], [20, 30]], [["ring", 1], ["gloves", 1]]),
  ],
};
const index = new GameDataIndex(data);
const listings = Array.from({ length: 10 }, (_, i) => ({ id: `l${i}`, price: { amount: 1, currency: "exalted" } }));
/** A trade site that answers every search with the next total in the list (the last one again after that). */
const site = (totals: number[]) => {
  const asked: unknown[] = [];
  let fetched = 0;
  const api = {
    stats: async () => entries,
    begin: () => ({
      search: async (_league: string, query: unknown) => {
        const total = totals[Math.min(asked.push(query), totals.length) - 1]!;
        return { id: `q${asked.length}`, total, result: listings.slice(0, total).map((l) => l.id) };
      },
      fetch: async () => (fetched++, listings),
    }),
  };
  const service = new PriceService({ api, enabled: () => true, league: async () => "Test", exaltedPer: async () => undefined });
  return { service, asked, fetched: () => fetched };
};
const entries = [
  ...STATS,
  { id: "explicit.stat_accuracy", text: "+# to Accuracy Rating", type: "explicit" },
  { id: "explicit.stat_leech", text: "Leech #% of Physical Attack Damage as Life", type: "explicit" },
  { id: "pseudo.pseudo_total_attributes", text: "+# total to Attributes", type: "pseudo" },
  { id: "explicit.stat_light_attacks", text: "Adds # to # Lightning damage to Attacks", type: "explicit" },
  { id: "explicit.stat_phys_attacks", text: "Adds # to # Physical Damage to Attacks", type: "explicit" },
];
const stats = new StatIndex(entries);

const GLOVES = `Item Class: Gloves
Rarity: Rare
Test Grasp
Hide Gloves
--------
Item Level: 70
--------
Adds 3 to 56 Lightning Damage to Attacks
Adds 5 to 9 Physical Damage to Attacks
+110 to Accuracy Rating`;

const RING = `Item Class: Rings
Rarity: Rare
Test Loop
Iron Band
--------
Item Level: 75
--------
+38% to Fire Resistance
+37% to Cold Resistance
+39% to Lightning Resistance`;

const boots = (baseType: string): string => `Item Class: Boots
Rarity: Unique
Test Treads
${baseType}
--------
Item Level: 70
--------
{ Unique Modifier }
+38(20-40)% to Fire Resistance`;

const card = (text: string): MarketCardData => {
  const r = priceCheck(analyzeItem(parseItem(text), index));
  if (!("card" in r)) throw new Error(JSON.stringify(r));
  return r.card;
};
interface Body {
  query: { name?: string; type?: string; status: { option: string }; stats: Array<{ filters: Array<{ id: string; value: { min: number } }> }> };
}
const plan = (c: MarketCardData, corrupted = false): Array<SearchStep & { q: Body["query"] }> => {
  const steps = planSearches(c, corrupted, stats);
  if (!Array.isArray(steps)) throw new Error(steps.reason);
  return steps.map((s) => ({ ...s, q: (s.query as Body).query }));
};

describe("rare gloves with flat damage to attacks", () => {
  it("searches both on the average of their two numbers, never on the first one alone", () => {
    // lightning tier: (1-3) to (48-59), so averages 24.5-31, and the roll averages 29.5; physical: (4-6) to (8-11), so 6-8.5, roll 7
    expect(plan(card(GLOVES))[0]!.q.stats[0]!.filters).toEqual([
      { id: "explicit.stat_light_attacks", value: { min: 24.5 } },
      { id: "explicit.stat_phys_attacks", value: { min: 6 } },
      { id: "explicit.stat_accuracy", value: { min: 90 } },
    ]);
  });

  it("keeps the roll as the player sees it on the card and for the model", () => {
    const c = card(GLOVES);
    expect(c.rows[0]).toMatchObject({ roll: "Adds 3 to 56", current: 29.5, range: [24.5, 31] });
    expect(c.rows[1]).toMatchObject({ roll: "Adds 5 to 9", current: 7, range: [6, 8.5] });
    expect(c.twoNumber).toBeUndefined();
    expect(priceFacts(c, "p1")).toContain("rolled Adds 3 to 56, average 29.5 of 24.5\u201331");
  });

  it("searches it on a quiver too", () => {
    const c = card(GLOVES.replace("Item Class: Gloves", "Item Class: Quivers").replace("Hide Gloves", "Hide Quiver"));
    expect(c.rows.map((r) => r.min).slice(0, 2)).toEqual([24.5, 6]);
  });

  it("does the same for magic gloves, whose modifiers are read from the copy", () => {
    const c = card(`Item Class: Gloves
Rarity: Magic
Hide Gloves
--------
Item Level: 40
--------
Adds 3 to 56 Lightning Damage to Attacks`);
    // 90% of the average 29.5
    expect(c.rows[0]).toMatchObject({ roll: "Adds 3 to 56", current: 29.5, min: 26.5 });
    expect(c.twoNumber).toBeUndefined();
  });
});

describe("a rare ring with high elemental resistances", () => {
  it("searches the total as a pseudo stat, the cold line included", () => {
    expect(plan(card(RING))[0]!.q.stats[0]!.filters).toEqual([{ id: "pseudo.pseudo_total_elemental_resistance", value: { min: 102 } }]);
  });
});

describe("a unique on an upgraded or a normal base", () => {
  it("sends the base type with the name, so the two bases are priced apart", () => {
    for (const type of ["Leather Boots", "Runemastered Leather Boots"]) {
      const steps = plan(card(boots(type)));
      expect(steps.filter((s) => s.when !== "nothing").map((s) => [s.q.name, s.q.type])).toEqual(Array(3).fill(["Test Treads", type]));
    }
  });

  it("has the name alone as a last resort, without rolls", () => {
    const last = plan(card(boots("Runemastered Leather Boots"))).at(-1)!;
    expect(last).toMatchObject({ when: "nothing", loosened: true });
    expect(last.q).toMatchObject({ name: "Test Treads" });
    expect(last.q.type).toBeUndefined();
    expect(last.q.stats[0]!.filters).toEqual([]);
  });

  it("without rolls, doesn't ask the same search twice", () => {
    const plain = card(boots("Leather Boots").replace("+38(20-40)%", "+21(20-40)%"));
    expect(plan(plain).map((s) => [s.q.status.option, s.q.type, s.when])).toEqual([
      ["securable", "Leather Boots", undefined],
      ["available", "Leather Boots", undefined],
      ["available", undefined, "nothing"],
    ]);
  });
});

const LIFE_RING = `Item Class: Rings
Rarity: Rare
Test Loop
Iron Band
--------
Item Level: 75
--------
+75 to maximum Life
+38% to Fire Resistance
+37% to Cold Resistance
+39% to Lightning Resistance`;

const filtersOf = (c: MarketCardData) => plan(c).map((s) => s.q.stats[0]!.filters.map((f) => [f.id.replace(/^(explicit|pseudo)\.(stat|pseudo)_/, ""), f.value.min]));

describe("the order of the searches", () => {
  it("starts the gloves with lightning, physical and accuracy, then lowers, then drops the weakest", () => {
    expect(filtersOf(card(GLOVES))).toEqual([
      [["light_attacks", 24.5], ["phys_attacks", 6], ["accuracy", 90]],
      // the only tiers there are, so there is nothing to lower
      [["light_attacks", 24.5], ["phys_attacks", 6], ["accuracy", 90]],
      [["light_attacks", 24.5], ["phys_attacks", 6]],
    ]);
  });

  it("searches a life and resistance ring on the site's two totals", () => {
    expect(filtersOf(card(LIFE_RING))).toEqual([
      [["total_elemental_resistance", 102], ["total_life", 67]],
      [["total_elemental_resistance", 91], ["total_life", 60]],
      [["total_elemental_resistance", 91]],
    ]);
  });

  it("adds attributes into one total, and keeps a low life roll and leech when there is room", () => {
    const c = card(`Item Class: Gloves
Rarity: Rare
Test Grasp
Hide Gloves
--------
Item Level: 70
--------
+15 to maximum Life
Leech 6% of Physical Attack Damage as Life
+31 to Strength
+6 to Intelligence`);
    expect(c.rows.map((r) => [r.text, r.need])).toEqual([
      ["total maximum Life", "must"],
      ["total to Attributes", "must"],
      ["Leech #% of Physical Attack Damage as Life", "must"],
    ]);
    expect(c.rows[1]).toMatchObject({ current: 37, min: 33, pseudo: true });
  });
});

describe("a search too broad to say anything about the item", () => {
  it("says it couldn't narrow the price down and what it searched, never that it may not sell", async () => {
    const t = site([10000]);
    // two filters only
    const c = card(GLOVES.replace("\n+110 to Accuracy Rating", ""));
    const o = await t.service.check(c);
    expect(o).toMatchObject({ kind: "none", reason: "couldn't narrow the price down: over 10,000 similar gloves match a search on 24.5+ average added lightning damage to attacks and 6+ average added physical damage to attacks, too many to say what this one is worth" });
    expect(JSON.stringify(o)).not.toMatch(/may not sell|at most|glovess/);
    expect(t.fetched()).toBe(0);
  });

  it("does not count an armour piece's defence minimum as telling items apart, but does a weapon's DPS", async () => {
    const two = card(GLOVES.replace("\n+110 to Accuracy Rating", ""));
    expect(await site([10000]).service.check({ ...two, metrics: { ar: 100 } })).toMatchObject({ kind: "none", reason: expect.stringContaining("80+ armour") });
    const weapon = { ...two, category: "Two Hand Sword", metrics: { dps: 300, pdps: 300, edps: 0 } };
    expect((await site([10000]).service.check(weapon)).kind).toBe("estimate");
  });

  it("prices from an earlier, narrow search when the looser one is broad", async () => {
    const t = site([4, 4, BROAD_TOTAL + 1]);
    const o = await t.service.check(card(GLOVES));
    expect(o.kind).toBe("estimate");
    expect(t.asked).toHaveLength(3);
  });

  it("still prices a broad search on three filters", async () => {
    const o = await site([10000]).service.check(card(GLOVES));
    expect(o).toMatchObject({ kind: "estimate", headline: "Similar ones are listed from 1 Exalted, and it may not sell." });
    expect(o.kind === "estimate" && o.detail).toContain("similar gloves with");
  });
});
