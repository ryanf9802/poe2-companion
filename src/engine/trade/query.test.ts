import { describe, expect, it } from "vitest";
import type { MarketCardData } from "../market/types";
import { BOW_CARD, HELM_CARD, STATS, UNIQUE_CARD } from "./fixtures";
import { categoryFor, planSearches, playerClass, StatIndex, type SearchStep } from "./query";

const stats = new StatIndex(STATS);
const steps = (r: ReturnType<typeof planSearches>): SearchStep[] => {
  if (!Array.isArray(r)) throw new Error(r.reason);
  return r;
};
const filters = (s: SearchStep) => (s.query as { query: { stats: Array<{ filters: Array<{ id: string; value: { min: number } }> }> } }).query.stats[0]!.filters.map((f) => [f.id, f.value.min]);

describe("planSearches", () => {
  const card = { ...HELM_CARD(), metrics: undefined };

  const q = (s: SearchStep) => (s.query as { query: { status: { option: string }; filters: Record<string, { filters: Record<string, { option?: string; min?: number }> }> } }).query;

  it("starts from the starting filters, in the item's category, non-unique, matching corrupted state, one listing per seller", () => {
    const [first] = steps(planSearches(card, false, stats));
    expect(filters(first!)).toEqual([["pseudo.pseudo_total_life", 67], ["explicit.stat_fire", 35], ["explicit.stat_cold", 25]]);
    const f = q(first!).filters;
    expect(f.type_filters!.filters.category!.option).toBe("armour.helmet");
    expect(f.type_filters!.filters.rarity!.option).toBe("nonunique");
    expect(f.misc_filters!.filters.corrupted!.option).toBe("false");
    expect(f.trade_filters!.filters.collapse!.option).toBe("true");
    expect((first!.query as { sort: unknown }).sort).toEqual({ price: "asc" });
    expect(steps(planSearches(card, true, stats))[0]!.query).toMatchObject({ query: { filters: { misc_filters: { filters: { corrupted: { option: "true" } } } } } });
  });

  it("asks for instant buyouts first, then in person too, then a looser match, in at most three searches", () => {
    const s = steps(planSearches(card, false, stats));
    expect(s.map((x) => [q(x).status.option, x.loosened])).toEqual([["securable", false], ["available", true], ["available", true]]);
    // first every minimum is lowered, then the weakest filter goes too
    expect(filters(s[1]!)).toEqual([["pseudo.pseudo_total_life", 60], ["explicit.stat_fire", 25], ["explicit.stat_cold", 15]]);
    expect(filters(s[2]!)).toEqual([["pseudo.pseudo_total_life", 60], ["explicit.stat_fire", 25]]);
    for (const c of [card, BOW_CARD(), UNIQUE_CARD()]) expect(steps(planSearches(c, false, stats)).length).toBeLessThanOrEqual(3);
  });

  it("an armour piece is also compared on its main defence, at 80% and then 70%, never dropped", () => {
    const hybrid = { ...card, metrics: { ar: 200, ev: 190, es: 20 } };
    const s = steps(planSearches(hybrid, false, stats));
    expect(q(s[0]!).filters.equipment_filters!.filters).toEqual({ ar: { min: 160 }, ev: { min: 152 } });
    expect(q(s[2]!).filters.equipment_filters!.filters).toEqual({ ar: { min: 140 }, ev: { min: 133 } });
    expect(filters(s[2]!)).toEqual(filters(s[1]!).slice(0, -1));
    for (const x of s) expect(q(x).filters.equipment_filters).toBeDefined();
  });

  it("a weapon is compared on DPS, at 90% and then 80%, and only on modifiers DPS doesn't capture", () => {
    const bow = { ...BOW_CARD(), metrics: { dps: 400, pdps: 380, edps: 20 } };
    const withSkill = { ...bow, rows: [...bow.rows, { text: "+# to Level of all Projectile Skills", min: 2, need: "must" as const, basis: "item" as const, top: 5, tier: 1, tierCount: 3 }] };
    const s = steps(planSearches(withSkill, false, new StatIndex([...STATS, { id: "explicit.stat_lvl", text: "+# to Level of all Projectile Skills", type: "explicit" }])));
    expect(q(s[0]!).filters.equipment_filters!.filters).toEqual({ pdps: { min: 342 } });
    expect(q(s[2]!).filters.equipment_filters!.filters).toEqual({ pdps: { min: 304 } });
    expect(filters(s[0]!)).toEqual([["explicit.stat_lvl", 2]]);
    expect(filters(s[2]!)).toEqual([["explicit.stat_lvl", 2]]);
    const mixed = steps(planSearches({ ...bow, metrics: { dps: 400, pdps: 200, edps: 200 } }, false, stats));
    expect(q(mixed[0]!).filters.equipment_filters!.filters).toEqual({ dps: { min: 360 } });
  });

  it("a corrupted item ignores corruption only in the last search", () => {
    const s = steps(planSearches(card, true, stats));
    expect(s.map((x) => x.ignoredCorruption)).toEqual([false, false, true]);
    expect(q(s[2]!).filters.misc_filters).toBeUndefined();
    expect(q(s[1]!).filters.misc_filters!.filters.corrupted!.option).toBe("true");
    const lonely = steps(planSearches({ ...card, rows: card.rows.slice(0, 1) }, true, stats));
    expect(lonely.map((x) => x.ignoredCorruption)).toEqual([false, false, true]);
  });

  it("a unique is searched by name with its rolls, then by name alone", () => {
    const s = steps(planSearches(UNIQUE_CARD(), false, new StatIndex([...STATS])));
    expect((s[0]!.query as { query: { name: string } }).query.name).toBe("Bramblejack");
    expect(JSON.stringify(s[0]!.query)).not.toContain("category");
    expect(s[s.length - 1]!.label).toMatch(/name alone|name and/);
  });

  it("prefers the local stat on a weapon and the global one elsewhere", () => {
    expect(stats.idsFor("#% increased Physical Damage", "weapon.bow")).toEqual(["explicit.stat_pdmg_local"]);
    expect(stats.idsFor("#% increased Physical Damage", "accessory.ring")).toEqual(["explicit.stat_pdmg"]);
    expect(stats.idsFor("+# to maximum Life", "armour.helmet")).toEqual(["explicit.stat_life"]);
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

describe("categoryFor every player-usable item class", () => {
  // The game data's classes (HiddenItem is not an item a player holds). The data may be absent in CI, so the list is explicit.
  const CLASSES = [
    "One Hand Sword", "FishingRod", "Two Hand Sword", "One Hand Axe", "Two Hand Axe", "One Hand Mace", "Two Hand Mace", "Spear", "Claw", "Dagger",
    "Warstaff", "Flail", "Wand", "Staff", "Bow", "Crossbow", "Sceptre", "TrapTool", "Talisman", "Body Armour", "Helmet", "Gloves", "Boots",
    "TowerShield", "Targe", "CrestShield", "Buckler", "Focus", "Quiver", "Amulet", "Ring", "Belt",
  ];
  it.each(CLASSES)("%s has a category on the trade site", (c) => {
    expect(categoryFor(c)).toBeDefined();
  });
  it("maps the quarterstaff and the targe", () => {
    expect(categoryFor("Warstaff")).toBe("weapon.warstaff");
    expect(categoryFor("Targe")).toBe("armour.shield");
  });
  it("says Quarterstaff and Shield to the player", () => {
    expect(playerClass("Warstaff")).toBe("Quarterstaff");
    expect(playerClass("Targe")).toBe("Shield");
    expect(playerClass("Bow")).toBe("Bow");
  });
});

describe("a modifier text the site has more than one stat for", () => {
  // As in the site's list: "#% more Spell Damage" is three stats, and only one of them is on wands.
  const DUPES = ["explicit.more_a", "explicit.more_b", "explicit.more_c"];
  const list = [
    ...DUPES.map((id) => ({ id, text: "#% more Spell Damage", type: "explicit" })),
    { id: "explicit.extra_fire", text: "Gain #% of Damage as Extra Fire Damage", type: "explicit" },
    { id: "explicit.mana", text: "+# to maximum Mana", type: "explicit" },
  ];
  const row = (text: string, min: number, lowerMin: number) => ({ text, min, lowerMin, need: "must" as const, basis: "item" as const, top: min, tier: 1, tierCount: 8 });
  const wand = (): MarketCardData => ({
    type: "market",
    name: "Attuned Wand",
    slot: "Wand",
    category: "Wand",
    rows: [row("#% more Spell Damage", 25, 20), row("Gain #% of Damage as Extra Fire Damage", 23, 19), row("+# to maximum Mana", 39, 30)],
    loosen: [],
    notes: [],
    gameVersion: "1",
    corrupted: false,
  });
  type Group = { type: string; value?: { min: number }; filters: Array<{ id: string; value: { min?: number; max?: number } }> };
  const groups = (s: SearchStep): Group[] => (s.query as { query: { stats: Group[] } }).query.stats;
  const anyOf = (min: number): Group => ({ type: "count", value: { min: 1 }, filters: DUPES.map((id) => ({ id, value: { min } })) });

  it("returns every candidate, the local preference narrowing first", () => {
    const s = new StatIndex([
      ...list,
      { id: "explicit.speed", text: "#% increased Attack Speed", type: "explicit" },
      { id: "explicit.speed_local", text: "#% increased Attack Speed (Local)", type: "explicit" },
      { id: "desecrated.a", text: "+# to Spirit", type: "desecrated" },
      { id: "desecrated.b", text: "+# to Spirit", type: "desecrated" },
    ]);
    expect(s.idsFor("#% more Spell Damage", "weapon.wand")).toEqual(DUPES);
    expect(s.idsFor("#% increased Attack Speed", "weapon.bow")).toEqual(["explicit.speed_local"]);
    expect(s.idsFor("#% increased Attack Speed", "accessory.ring")).toEqual(["explicit.speed"]);
    expect(s.idsFor("+# to Spirit", "weapon.sceptre", "desecrated")).toEqual(["desecrated.a", "desecrated.b"]);
    expect(s.idsFor("#% more Spell Cold Damage", "weapon.wand")).toEqual([]);
  });

  it("asks for any of them, in every one of the three searches, and for the unambiguous ones as before", () => {
    const s = steps(planSearches(wand(), false, new StatIndex(list)));
    expect(s).toHaveLength(3);
    expect(groups(s[0]!)).toEqual([{ type: "and", filters: [{ id: "explicit.extra_fire", value: { min: 23 } }, { id: "explicit.mana", value: { min: 39 } }] }, anyOf(25)]);
    expect(groups(s[1]!)).toEqual([{ type: "and", filters: [{ id: "explicit.extra_fire", value: { min: 19 } }, { id: "explicit.mana", value: { min: 30 } }] }, anyOf(20)]);
    expect(groups(s[2]!)).toEqual([{ type: "and", filters: [{ id: "explicit.extra_fire", value: { min: 19 } }] }, anyOf(20)]);
    // one row per line, not one per candidate
    expect(s.map((x) => x.searched!.rows.length)).toEqual([3, 3, 2]);
  });

  it("makes no extra group when every line has one stat, and drops the group with its line", () => {
    const one = steps(planSearches(wand(), false, new StatIndex(list.slice(2))));
    for (const s of one) expect(groups(s)).toHaveLength(1);
    const card = wand();
    const last = steps(planSearches({ ...card, rows: [...card.rows.slice(1), card.rows[0]!] }, false, new StatIndex(list)));
    expect(groups(last[0]!)[1]).toEqual(anyOf(25));
    expect(groups(last[2]!)).toHaveLength(1);
  });

  it("does the same for a unique's rolls and a magic item's type search", () => {
    const unique = steps(planSearches({ ...wand(), searchName: "A Unique", searchType: "Attuned Wand" }, false, new StatIndex(list)));
    expect(groups(unique[0]!)[1]).toEqual(anyOf(25));
    const jewel = steps(planSearches({ ...wand(), category: "Jewel", trade: { type: "Ruby", category: "jewel", rarity: "magic", fromText: true } }, false, new StatIndex(list)));
    expect(groups(jewel[0]!)[1]).toEqual(anyOf(25));
    expect(jewel[0]!.searched!.rows).toHaveLength(3);
  });
});
