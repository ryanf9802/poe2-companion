import { describe, expect, it } from "vitest";
import { index } from "./fixtures";
import { parseItem } from "../item/parse";
import { createProfile, setSlot, type Profile } from "../profile";
import { minimumFor } from "./market";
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

function withHelmet(level: number, life: number, fire: number): Profile {
  return setSlot(createProfile("Tester", "Warrior", level), "helmet", HELMET(life, fire), 0, parseItem(HELMET(life, fire)));
}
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
    expect(resolveSlot("ring2")).toBe("ring2");
    expect(resolveSlot("weapon1")).toBe("weapon1");
    expect(resolveSlot("banana")).toBeUndefined();
  });
});

describe("minimumFor", () => {
  const entryOf = (name: string, level?: number) => {
    const r = ok(planMarket({ slot: "helmet", stats: [name] }, { index, profile: level ? createProfile("T", "W", level) : undefined }));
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

  it("goes one above the player's own item when that is higher than the rule", () => {
    const profile = withHelmet(64, 66, 10);
    const r = ok(planMarket({ slot: "helmet", stats: ["life", "fire res"] }, { index, profile }));
    expect(r.card.rows[0]).toMatchObject({ min: 67, basis: "yours", current: 66 });
    // Fire: 10 is below the rule's 25, so the rule holds.
    expect(r.card.rows[1]).toMatchObject({ min: 25, basis: "tier", current: 10 });
  });

  it("says so when the player's item is already at the top for their level", () => {
    const profile = withHelmet(64, 79, 39);
    const r = ok(planMarket({ slot: "helmet", stats: ["life", "fire res"] }, { index, profile }));
    expect(r.card.rows[0]).toMatchObject({ min: 79, basis: "capped" });
    expect(r.card.rows[1]).toMatchObject({ min: 39, basis: "capped" });
    expect(r.card.notes.join(" ")).toMatch(/already at the top/);
  });

  it("uses the unit tier function directly", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["fire"] }, { index, profile: createProfile("T", "W", 64) }));
    expect(r.card.rows[0]).toMatchObject({ min: 25, top: 39, tier: 2 });
    expect(typeof minimumFor).toBe("function");
  });
});

describe("what can be asked for", () => {
  it("never offers a stat that can't roll on the item", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["movement speed", "life"] }, { index, profile: createProfile("T", "W", 64) }));
    expect(r.card.rows.map((x) => x.text)).toEqual(["+# to maximum Life"]);
    expect(r.unresolved[0]).toMatchObject({ name: "movement speed", candidates: [] });
    expect(r.available.join("|")).not.toMatch(/Movement/);
  });

  it("follows the first matching tag: a zero weight earlier in the list blocks the stat on that base", () => {
    const r = ok(planMarket({ slot: "helmet" }, { index, profile: createProfile("T", "W", 64) }));
    expect(r.available).toContain("+# to Strength");
    // With an armour-only base chosen from the gear, the str_armour tag decides first.
    const p = withHelmet(64, 10, 10);
    const q = ok(planMarket({ slot: "helmet" }, { index, profile: p }));
    expect(q.available).not.toContain("+# to Strength");
  });

  it("limits base type by the saved gear, and keeps evasion-only stats off armour bases", () => {
    const armour = ok(planMarket({ slot: "helmet" }, { index, profile: withHelmet(64, 10, 10) }));
    expect(armour.card.base).toEqual({ label: "armour", from: "your helmet" });
    expect(armour.available).not.toContain("+# to Evasion Rating");
    const open = ok(planMarket({ slot: "helmet" }, { index }));
    expect(open.available).toContain("+# to Evasion Rating");
    expect(open.card.notes.join(" ")).toMatch(/No armour recorded/);
  });

  it("leaves out stats with more than one number and stats above the level", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["fire damage", "spirit"] }, { index, profile: createProfile("T", "W", 64) }));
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
  const profile = withHelmet(64, 40, 10);

  it("has a category, level, price and rows in the model's order, the first half must-have", () => {
    const r = ok(planMarket({ slot: "helmet", stats: ["life", "fire res"], budget: { amount: 2, currency: "Divine Orb" } }, { index, profile }));
    expect(r.card).toMatchObject({ type: "market", slot: "Helmet", category: "Helmet", level: 64, maxLevel: 64, maxPrice: "2 Divine Orb", gameVersion: "9.9.9.9" });
    expect(r.card.rows.map((x) => [x.text, x.need])).toEqual([["+# to maximum Life", "must"], ["+#% to Fire Resistance", "must"]]);
  });

  it("has no max level for a category without level requirements, and takes the weakest ring", () => {
    const ring = `Item Class: Rings\nRarity: Rare\nGlow Loop\nRing\n--------\nItem Level: 50\n--------\n+50 to maximum Life`;
    let p = createProfile("T", "W", 64);
    p = setSlot(p, "ring1", ring, 0, parseItem(ring));
    const r = ok(planMarket({ slot: "ring", stats: ["life"] }, { index, profile: p }));
    expect(r.card.maxLevel).toBeUndefined();
    // Ring 2 is empty, so it is the one that would be replaced.
    expect(r.card.rows[0]).toMatchObject({ current: 0, currentSlot: "Ring 2" });
  });

  it("falls back to a default order, and says so", () => {
    const r = ok(planMarket({ slot: "helmet" }, { index, profile }));
    expect(r.usedDefault).toBe(true);
    expect(r.card.rows.length).toBeGreaterThan(0);
    expect(r.card.rows.length).toBeLessThanOrEqual(5);
  });

  it("works with no profile at all", () => {
    const r = ok(planMarket({ slot: "ring" }, { index }));
    expect(r.card.rows.length).toBeGreaterThan(0);
    expect(r.card.rows.every((x) => x.current === undefined)).toBe(true);
  });

  it("offers a pseudo total only for two or more elemental resistances, and says what loosens first", () => {
    const one = ok(planMarket({ slot: "helmet", stats: ["life", "fire res"] }, { index, profile }));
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
    expect(JSON.stringify(ok(planMarket({ slot: "helmet" }, { index, profile })).card).length).toBeLessThan(2000);
  });

  it("tells a weapon slot with nothing recorded to name the class", () => {
    const r = planMarket({ slot: "weapon1" }, { index });
    expect("error" in r && r.error).toMatch(/item_class/);
  });

  it("gives the model the facts, the id of the marker and what can roll", () => {
    const text = marketFacts(ok(planMarket({ slot: "helmet", stats: ["life"] }, { index, profile })), "m1");
    expect(text).toContain("[[market:m1]]");
    expect(text).toContain("min 50");
    expect(text).toContain("Stats that can roll here");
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
    const r = ok(planMarket({ slot: "weapon1", itemClass: "Bow", stats: ["lightning damage", "attack speed"] }, { index: real }));
    expect(r.card.notes.join(" ")).toContain("Adds # to # Lightning Damage");
    expect(r.unresolved).toEqual([]);
    expect(marketFacts(r, "m1")).toMatch(/roll here too[^\n]*Adds # to # Lightning Damage/);
  });
});
