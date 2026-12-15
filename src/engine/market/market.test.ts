import { describe, expect, it } from "vitest";
import { index } from "./fixtures";
import { parseItem } from "../item/parse";
import { baselineOf, minimumFor, type Baseline } from "./market";
import { resolveStat } from "./catalog";
import { marketFacts, planMarket, resolveSlot } from "./market";

const HELMET = (life: number, fire: number): string => `Item Class: Helmets
Rarity: Rare
Doom Crown
Iron Hat
--------
Armour: 100
--------
Requires: Level 1
--------
Item Level: 50
--------
+${life} to maximum Life
+${fire}% to Fire Resistance`;

/** The helmet in the box, as the baseline of a question about helmets. */
function helmet(life: number, fire: number): Baseline {
  return baselineOf({ item: parseItem(HELMET(life, fire)) })!;
}
const SWORD = `Item Class: Two Hand Swords
Rarity: Rare
Doom Edge
Rusted Blade
--------
Item Level: 50
--------
42% increased Physical Damage`;
const sword = (): Baseline => baselineOf({ item: parseItem(SWORD) })!;
const ok = (r: ReturnType<typeof planMarket>) => {
  if ("error" in r) throw new Error(r.error);
  return r;
};

describe("resolveSlot", () => {
  it("knows slot ids, labels and loose words", () => {
    expect(resolveSlot("helmet")).toBe("helmet");
    expect(resolveSlot("Body Armour")).toBe("bodyArmour");
    expect(resolveSlot("chest")).toBe("bodyArmour");
    expect(resolveSlot("gloves")).toBe("gloves");
    expect(resolveSlot("Rings")).toBe("ring");
    expect(resolveSlot("ring2")).toBe("ring");
    expect(resolveSlot("weapon1")).toBe("weapon");
    expect(resolveSlot("Off-hand")).toBe("offhand");
    expect(resolveSlot("banana")).toBeUndefined();
  });
});

describe("minimumFor", () => {
  const entryOf = (name: string, level?: number) => {
    const r = ok(planMarket({ slot: "helmet", stats: [name] }, { index, level }));
    return r.card.rows[0]!;
  };

  it("asks for the lowest roll of the second-best tier the level allows", () => {
    // life tiers by level: 1, 20, 40, 60, 80. A level 64 character can use the first four: best 70-79, second best 50-59.
    const r = entryOf("life", 64);
    expect(r).toMatchObject({ min: 50, top: 79, basis: "tier", tier: 3, tierCount: 5 });
  });

  it("never asks for a tier the level can't meet", () => {
    expect(entryOf("life", 30).top).toBe(39);
    expect(entryOf("life", 30).min).toBe(10);
  });

  it("with one tier available asks for its lowest roll", () => {
    const r = entryOf("life", 5);
    expect(r).toMatchObject({ min: 10, top: 19 });
  });

  it("with no level uses every tier, and says so", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["life"] }, { index }));
    expect(r.card.rows[0]).toMatchObject({ min: 70, top: 99 });
    expect(r.card.level).toBeUndefined();
    expect(r.card.maxLevel).toBeUndefined();
    expect(r.card.notes.join(" ")).toMatch(/Level unknown/);
  });

  it("does not let a hybrid modifier set the ladder of a plain stat", () => {
    expect(entryOf("life").top).toBe(99);
  });

  it("goes one above the baseline item when that is higher than the rule", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["life", "fire res"] }, { index, level: 64, baseline: helmet(66, 10) }));
    expect(r.card.baseline).toBe("this item");
    expect(r.card.rows[0]).toMatchObject({ min: 67, basis: "yours", current: 66 });
    // Fire: 10 is below the rule's 25, so the rule holds.
    expect(r.card.rows[1]).toMatchObject({ min: 25, basis: "tier", current: 10 });
  });

  it("says so when the baseline item is already at the top for the level", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["life", "fire res"] }, { index, level: 64, baseline: helmet(79, 39) }));
    expect(r.card.rows[0]).toMatchObject({ min: 79, basis: "capped" });
    expect(r.card.rows[1]).toMatchObject({ min: 39, basis: "capped" });
    expect(r.card.notes.join(" ")).toMatch(/already at the top/);
  });

  it("uses the unit tier function directly", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["fire"] }, { index, level: 64 }));
    expect(r.card.rows[0]).toMatchObject({ min: 25, top: 39, tier: 2 });
    expect(typeof minimumFor).toBe("function");
  });
});

describe("what can be asked for", () => {
  it("never offers a stat that can't roll on the item", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["movement speed", "life"] }, { index, level: 64 }));
    expect(r.card.rows.map((x) => x.text)).toEqual(["+# to maximum Life"]);
    expect(r.unresolved[0]).toMatchObject({ name: "movement speed", candidates: [] });
    expect(r.available.join("|")).not.toMatch(/Movement/);
  });

  it("follows the first matching tag: a zero weight earlier in the list blocks the stat on that base", () => {
    const r = ok(planMarket({ slot: "helmet" }, { index, level: 64 }));
    expect(r.available).toContain("+# to Strength");
    // With an armour-only base chosen from the baseline item, the str_armour tag decides first.
    const q = ok(planMarket({ slot: "helmet" }, { index, level: 64, baseline: helmet(10, 10) }));
    expect(q.available).not.toContain("+# to Strength");
  });

  it("limits base type by the baseline item, and keeps evasion-only stats off armour bases", () => {
    const armour = ok(planMarket({ slot: "helmet" }, { index, level: 64, baseline: helmet(10, 10) }));
    expect(armour.card.base).toEqual({ label: "armour", from: "this item" });
    expect(armour.available).not.toContain("+# to Evasion Rating");
    const open = ok(planMarket({ slot: "helmet" }, { index }));
    expect(open.available).toContain("+# to Evasion Rating");
    expect(open.card.notes.join(" ")).toMatch(/No item to take the base type from/);
  });

  it("leaves out stats with more than one number and stats above the level", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["fire damage", "spirit"] }, { index, level: 64 }));
    expect(r.card.rows).toEqual([]);
    expect(r.tooHigh).toContain("+# to Spirit");
    expect(r.card.notes.join(" ")).toMatch(/can't roll at level 64 yet/);
  });

  it("reports ambiguous names with their candidates", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["to"] }, { index }));
    expect(r.unresolved[0]!.candidates.length).toBeGreaterThan(1);
  });
});

describe("the card", () => {
  const baseline = helmet(40, 10);
  const level = 64;

  it("has a category, level, price and rows in the model's order, the first half must-have", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["life", "fire res"], budget: { amount: 2, currency: "Divine Orb" } }, { index, level, baseline }));
    expect(r.card).toMatchObject({ type: "market", slot: "Helmet", category: "Helmet", level: 64, maxLevel: 64, maxPrice: "2 Divine Orb", gameVersion: "9.9.9.9" });
    expect(r.card.rows.map((x) => [x.text, x.need])).toEqual([["+# to maximum Life", "must"], ["+#% to Fire Resistance", "must"]]);
  });

  it("has no max level for a category without level requirements, and compares with an attached ring", () => {
    const ring = `Item Class: Rings\nRarity: Rare\nGlow Loop\nRing\n--------\nItem Level: 50\n--------\n+50 to maximum Life`;
    const r = ok(planMarket({ slot: "ring", stats: ["life"] }, { index, level: 64, baseline: baselineOf({ item: parseItem(ring) }) }));
    expect(r.card.maxLevel).toBeUndefined();
    expect(r.card.rows[0]).toMatchObject({ current: 50, min: 51, basis: "yours" });
  });

  it("falls back to a default order, and says so", () => {
    const r = ok(planMarket({ slot: "helmet" }, { index, level, baseline }));
    expect(r.usedDefault).toBe(true);
    expect(r.card.rows.length).toBeGreaterThan(0);
    expect(r.card.rows.length).toBeLessThanOrEqual(5);
  });

  it("works with no item attached, and says there is nothing to compare with", () => {
    const r = ok(planMarket({ slot: "ring" }, { index }));
    expect(r.card.rows.length).toBeGreaterThan(0);
    expect(r.card.rows.every((x) => x.current === undefined)).toBe(true);
    expect(r.card.baseline).toBeUndefined();
    expect(r.card.notes.join(" ")).toMatch(/No item is attached, so there is nothing to compare with/);
  });

  it("offers a pseudo total only for two or more elemental resistances, and says what loosens first", () => {
    const one = ok(planMarket({ slot: "helmet", stats: ["life", "fire res"] }, { index, level, baseline }));
    expect(one.card.pseudo).toBeUndefined();
    const r = ok(planMarket({ slot: "ring", stats: ["life", "fire res", "life"] }, { index }));
    expect(r.card.rows).toHaveLength(2);
    expect(r.card.loosen[0]).toMatch(/^(Lower|Drop) /);
  });

  it("starts the search with two filters and keeps the rest for too many results", () => {
    const r = ok(planMarket({ slot: "ring", stats: ["life", "fire res", "cold res", "lightning res"] }, { index }));
    expect(r.card.rows.map((x) => x.need)).toEqual(r.card.rows.map((_, i) => (i < 2 ? "must" : "nice")));
  });

  it("is small enough to save with every answer", () => {
    expect(JSON.stringify(ok(planMarket({ slot: "helmet" }, { index, level, baseline })).card).length).toBeLessThan(2000);
  });

  it("tells a weapon slot with nothing attached to name the class", () => {
    const r = planMarket({ slot: "weapon1" }, { index });
    expect("error" in r && r.error).toMatch(/item_class/);
  });

  it("asks for a slot or a class when there is no slot and no item", () => {
    const r = planMarket({}, { index });
    expect("error" in r && r.error).toMatch(/No item is attached/);
  });

  it("gives the model the facts, the id of the marker and what can roll", () => {
    const text = marketFacts(ok(planMarket({ slot: "helmet", stats: ["life"] }, { index, level, baseline })), "m1");
    expect(text).toContain("[[market:m1]]");
    expect(text).toContain("min 50");
    expect(text).toContain("Stats that can roll here");
  });
});

describe("the attached item as the baseline", () => {
  it("plans for the class of an attached sword, with minimums above its values, and needs no slot", () => {
    const r = ok(planMarket({ stats: ["physical damage"] }, { index, level: 64, baseline: sword() }));
    expect(r.card).toMatchObject({ slot: "Two Hand Sword", category: "Two Hand Sword", baseline: "this item" });
    // Physical tiers at level 64: 10, 40, 70. The second best is 40, but the sword's 42 means one above it.
    expect(r.card.rows[0]).toMatchObject({ min: 43, basis: "yours", current: 42 });
    expect(r.card.notes.join(" ")).not.toMatch(/nothing to compare/);
    expect(marketFacts(r, "m1")).toContain("one above this item");
  });

  it("does the same when the model names a weapon slot", () => {
    const r = ok(planMarket({ slot: "weapon1", stats: ["physical damage"] }, { index, level: 64, baseline: sword() }));
    expect(r.card.category).toBe("Two Hand Sword");
    expect(r.card.rows[0]).toMatchObject({ current: 42 });
  });

  it("uses the attached helmet's class and base type without a slot", () => {
    const r = ok(planMarket({ stats: ["life"] }, { index, level: 64, baseline: helmet(60, 10) }));
    expect(r.card).toMatchObject({ category: "Helmet", base: { label: "armour", from: "this item" } });
  });

  it("ignores an attached item that isn't the kind asked for, and says so", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["life"] }, { index, level: 64, baseline: sword() }));
    expect(r.card.baseline).toBeUndefined();
    expect(r.card.rows.every((x) => x.current === undefined)).toBe(true);
    expect(r.card.base).toBeUndefined();
    expect(r.card.notes.join(" ")).toMatch(/attached item is a Two Hand Sword, not a Helmet, so there is nothing to compare with/);
    expect(r.card.notes.join(" ")).toMatch(/No item to take the base type from/);
  });

  it("follows the class the model names over the attached item, without comparing", () => {
    const r = ok(planMarket({ slot: "weapon", itemClass: "Bow", stats: ["attack speed"] }, { index, level: 64, baseline: sword() }));
    expect(r.card.category).toBe("Bow");
    expect(r.card.baseline).toBeUndefined();
    expect(r.card.notes.join(" ")).toMatch(/not a Bow/);
  });

  it("will not take a helmet for a weapon", () => {
    const r = planMarket({ slot: "weapon" }, { index, baseline: helmet(10, 10) });
    expect("error" in r && r.error).toMatch(/item_class/);
  });
});

describe("resolveStat", () => {
  const entries = ok(planMarket({ slot: "helmet" }, { index })).available;
  it("matches whole stat texts and short words", () => {
    expect(entries).toContain("+#% to Fire Resistance");
  });
  it("reports no candidates for nonsense", () => {
    expect(resolveStat("zzz", [])).toEqual({ candidates: [] });
  });
});

describe("rolls with two numbers", () => {
  it("are named as rolling there, never as missing", async () => {
    const { readFileSync, existsSync } = await import("node:fs");
    if (!existsSync("data/game-data.json")) return; // the real file isn't in the repo
    const { GameDataIndex } = await import("../data/gamedata");
    const real = new GameDataIndex(JSON.parse(readFileSync("data/game-data.json", "utf8")));
    const r = ok(planMarket({ slot: "weapon", itemClass: "Bow", stats: ["lightning damage", "attack speed"] }, { index: real }));
    expect(r.card.notes.join(" ")).toContain("Adds # to # Lightning Damage");
    expect(r.unresolved).toEqual([]);
    expect(marketFacts(r, "m1")).toMatch(/roll here too[^\n]*Adds # to # Lightning Damage/);
  });
});
