import { describe, expect, it } from "vitest";
import type { ItemReport, ModReport } from "../analyze";
import { deriveFacets } from "./facets";
import { conflictsOf, gearFacts } from "./gear";

// Items made up for the test: a ring and a weapon, each with a few modifiers as the engine reads them (text and stat ids).
const mod = (text: string, ...ids: string[]): ModReport => ({ mod: { text, values: [], ranges: [], kind: "explicit" }, ...(ids.length ? { match: { def: { stats: ids.map((id) => ({ id, min: 0, max: 0 })) } } as unknown as ModReport["match"] } : {}) });
const item = (name: string, mods: ModReport[], rarity = "Rare"): ItemReport => ({ item: { name, rarity, baseType: "Test Base", itemClass: "Rings" } as ItemReport["item"], mods, prefixes: 0, suffixes: 0, upgrades: [], notes: [], gameVersion: "0" });

const RING = item("Glint Loop", [mod("+177 to Evasion Rating", "base_evasion_rating"), mod("+60 to maximum Life", "base_maximum_life"), mod("12% increased Physical Damage", "physical_damage_+%"), mod("Adds 3 to 7 Cold Damage to Attacks", "attack_minimum_added_cold_damage", "attack_maximum_added_cold_damage"), mod("+25% to Fire Resistance", "base_fire_damage_resistance_%")]);

describe("modifiers that do nothing for the build", () => {
  const ir = deriveFacets({ build: "fire strike, two-handed sword, armour with Iron Reflexes", keystones: ["Iron Reflexes"] });
  it("says evasion becomes armour with Iron Reflexes, and flags physical damage on a fire-only build, and nothing else", () => {
    const found = conflictsOf("Glint Loop", RING, ir);
    expect(found.map((c) => [c.mod, c.kind])).toEqual([["+177 to Evasion Rating", "note"], ["12% increased Physical Damage", "conflict"]]);
    expect(found[0]!.why).toContain("all Evasion Rating from any source is converted to Armour");
    expect(found[0]!.why).toContain("doesn't say whether increases to Evasion apply before");
    expect(found[1]!.why).toBe("needs physical damage, and the build has fire damage");
  });
  it("never flags life, resistances or flat added damage", () => {
    const text = conflictsOf("Glint Loop", RING, ir).map((c) => c.mod).join();
    expect(text).not.toMatch(/Life|Resistance|Cold Damage/);
  });
  it("flags nothing for a build with nothing known", () => {
    expect(conflictsOf("Glint Loop", RING, deriveFacets({}))).toEqual([]);
  });
  it("flags nothing for an evasion build", () => {
    expect(conflictsOf("Glint Loop", RING, deriveFacets({ build: "evasion bow ranger, physical" })).map((c) => c.mod)).toEqual([]);
  });
  it("reads the text when the engine has no stat ids for a modifier", () => {
    const bare = item("Bare Loop", [mod("+90 to Evasion Rating")]);
    expect(conflictsOf("Bare Loop", bare, ir).map((c) => c.mod)).toEqual(["+90 to Evasion Rating"]);
    expect(conflictsOf("Bare Loop", bare, deriveFacets({ build: "evasion bow ranger" }))).toEqual([]);
  });
  it("flags a spell modifier on an attack build and an attack modifier on a minion build", () => {
    const gear = item("Odd Ring", [mod("20% increased Spell Damage", "spell_damage_+%"), mod("10% increased Attack Speed", "attack_speed_+%")]);
    expect(conflictsOf("Odd Ring", gear, ir).map((c) => c.mod)).toEqual(["20% increased Spell Damage"]);
    expect(conflictsOf("Odd Ring", gear, deriveFacets({ build: "minion build, chaos" })).map((c) => c.mod)).toEqual(["20% increased Spell Damage", "10% increased Attack Speed"]);
  });
  it("makes lines for the model, naming the item by ref and the modifier", () => {
    const lines = gearFacts(ir, [{ ref: "item1", name: "Glint Loop", report: RING }, { ref: "item2", name: "A Gem", report: undefined }]);
    expect(lines[0]).toBe('- item1 Glint Loop: "+177 to Evasion Rating": with Iron Reflexes (build line), all Evasion Rating from any source is converted to Armour, so it counts as Armour for this build, not as a chance to evade (the keystone\'s text doesn\'t say whether increases to Evasion apply before the conversion).');
    expect(lines).toHaveLength(2);
    expect(gearFacts(ir, [{ ref: "item1", name: "Glint Loop", report: RING }], 1)).toHaveLength(1);
  });
});
