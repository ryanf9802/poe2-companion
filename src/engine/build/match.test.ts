import { describe, expect, it } from "vitest";
import { deriveFacets, type FacetInput } from "./facets";
import { judgePassive, judgeStat } from "./match";

const SWORD_STRIKE: FacetInput = { build: "fire strike, two-handed sword, rage, warcries, ignite, armour", skills: [{ name: "Cinder Slash", tags: ["Attack", "Melee", "Strike", "Fire", "Sword"], weapons: ["Sword"] }] };
const f = deriveFacets(SWORD_STRIKE);

describe("does a stat work for a build", () => {
  it("scores what the build has, by each facet's weight", () => {
    expect(judgeStat("fire_damage_+%", f)).toMatchObject({ score: 2, matched: ["fire"] });
    expect(judgeStat("warcry_speed_+%", f)).toMatchObject({ score: 3, matched: ["warcry"] });
    expect(judgeStat("fire_damage_+%_per_rage", f)).toMatchObject({ score: 5 });
    // ignite is only implied by fire damage here, so it counts half: a build line that says Ignite counts whole
    expect(judgeStat("ignite_chance_+%", deriveFacets({ build: "fire strike" })).score).toBe(1.5);
    expect(judgeStat("ignite_chance_+%", f).score).toBe(3);
  });

  it("leaves out a stat that needs what the build is known not to have", () => {
    expect(judgeStat("maximum_rage_+_while_wielding_axe", f).excluded?.facet).toBe("axe");
    expect(judgeStat("maximum_rage_+_while_wielding_axe", f).score).toBe(0);
    expect(judgeStat("spell_damage_+%", f).excluded?.facet).toBe("spell");
    expect(judgeStat("minion_damage_+%", f).excluded?.facet).toBe("minion");
    expect(judgeStat("damage_+%_with_one_handed_weapons", f).excluded?.facet).toBe("one_handed");
    expect(judgeStat("cold_damage_+%", f).excluded?.facet).toBe("cold");
    expect(judgeStat("projectile_damage_+%", f).excluded?.facet).toBe("projectile");
    expect(judgeStat("damage_+%_while_shapeshifted", f).excluded?.facet).toBe("shapeshift");
    expect(judgeStat("crossbow_damage_+%", f).excluded?.why).toBe("needs crossbows, and the build has swords");
  });

  it("leaves out a stat that needs physical damage on a build that has none", () => {
    expect(judgeStat("physical_damage_+%", f).excluded?.facet).toBe("physical");
    expect(judgeStat("non_skill_base_physical_damage_%_to_gain_as_fire", f).excluded?.facet).toBe("physical");
    const phys = deriveFacets({ build: "physical melee sword" });
    expect(judgeStat("physical_damage_+%", phys).score).toBe(2);
    // extra damage gained from a type the build has is still extra damage, whatever it is gained as
    expect(judgeStat("non_skill_base_physical_damage_%_to_gain_as_fire", phys).score).toBe(2);
    expect(judgeStat("non_skill_base_physical_damage_%_to_gain_as_fire", phys).excluded).toBeUndefined();
  });

  it("judges only what the build is known to do: a build that says nothing about its weapon excludes no weapon", () => {
    const open = deriveFacets({ build: "fire strike" });
    expect(judgeStat("maximum_rage_+_while_wielding_axe", open).excluded).toBeUndefined();
    expect(judgeStat("maximum_rage_+_while_wielding_axe", open).score).toBe(0);
    expect(judgeStat("damage_+%_with_two_handed_weapons", open).score).toBe(0);
    // no damage type known: nothing is left out for its kind of damage
    expect(judgeStat("cold_damage_+%", deriveFacets({ build: "sword strike" })).excluded).toBeUndefined();
  });

  it("never scores generic stats as synergy", () => {
    for (const id of ["maximum_life_+%", "base_fire_damage_resistance_%", "base_strength", "movement_speed_+%", "life_regeneration_rate_per_minute_%"]) expect(judgeStat(id, f).score, id).toBe(0);
    expect(judgeStat("maximum_life_+%", f).domain).toBe("utility");
    // damage that names nothing is worth a little to everyone
    expect(judgeStat("damage_+%_if_enemy_killed_recently", f).score).toBe(0.5);
  });

  it("scores a defence only for the defence the build has", () => {
    expect(judgeStat("armour_+%_per_rage", f)).toMatchObject({ domain: "defence", score: 5 });
    expect(judgeStat("maximum_energy_shield_+%", f).score).toBe(0);
    expect(judgeStat("maximum_energy_shield_+%", deriveFacets({ build: "energy shield spellcaster" })).score).toBe(2);
  });

  it("takes an elemental build with no element named as every element", () => {
    const e = deriveFacets({ build: "elemental attack build, sword" });
    expect(judgeStat("fire_damage_+%", e).score).toBe(2);
    expect(judgeStat("cold_damage_+%", e).score).toBe(2);
    expect(judgeStat("chaos_damage_+%", e).excluded?.facet).toBe("chaos");
  });
});

describe("keystones of the build that defeat a stat", () => {
  const ir = deriveFacets({ build: "armour build with Iron Reflexes, fire strike", keystones: ["Iron Reflexes"] });
  it("Iron Reflexes is no conflict: Evasion Rating becomes Armour, so evasion stats score as armour defence", () => {
    for (const id of ["evasion_rating_+%", "base_evasion_rating", "armour_and_evasion_+%", "physical_damage_reduction_rating_+%"]) expect(judgeStat(id, ir).conflict, id).toBeUndefined();
    expect(judgeStat("evasion_rating_+%", ir)).toMatchObject({ domain: "defence", score: 2, matched: ["armour"] });
    expect(judgeStat("base_evasion_rating", ir).score).toBe(2);
    // without the keystone, evasion is evasion and an armour build gets nothing from it
    expect(judgeStat("evasion_rating_+%", deriveFacets({ build: "armour build" })).score).toBe(0);
    expect(judgeStat("evasion_rating_+%", deriveFacets({ build: "evasion build" })).matched).toEqual(["evasion"]);
  });
  it("Chaos Inoculation: maximum life does nothing", () => {
    const ci = deriveFacets({ build: "energy shield with Chaos Inoculation", keystones: ["Chaos Inoculation"] });
    expect(judgeStat("maximum_life_+%", ci).conflict).toContain("Chaos Inoculation");
    expect(judgeStat("maximum_energy_shield_+%", ci).conflict).toBeUndefined();
  });
  it("Resolute Technique: critical bonuses do nothing", () => {
    const rt = deriveFacets({ build: "Resolute Technique, sword", keystones: ["Resolute Technique"] });
    expect(judgeStat("critical_strike_chance_+%", rt).conflict).toContain("Resolute Technique");
    expect(judgeStat("attack_speed_+%", rt).conflict).toBeUndefined();
  });
  it("says where the keystone came from", () => {
    const ci = deriveFacets({ build: "Chaos Inoculation", keystones: ["Chaos Inoculation"] });
    expect(judgeStat("maximum_life_+%", ci).conflict).toContain("(build line)");
  });
});

describe("judging a passive", () => {
  it("adds up its stats, names what it scored on and what can't work", () => {
    const v = judgePassive({ name: "Mixed", statIds: ["fire_damage_+%", "maximum_rage_+_while_wielding_axe", "maximum_life_+%"] }, f);
    expect(v.offence).toBe(2);
    expect(v.matched).toEqual(["fire"]);
    expect(v.excluded.map((e) => e.facet)).toEqual(["axe"]);
    expect(v.utilityOnly).toBe(false);
  });
  it("reads the text only when the ids name nothing", () => {
    const text = judgePassive({ name: "Bespoke", statIds: ["ascendancy_x_bespoke"], text: "Warcries Empower an additional Attack" }, f);
    expect(text.fromText).toBe(true);
    expect(text.matched).toContain("warcry");
    const ids = judgePassive({ name: "Real", statIds: ["fire_damage_+%"], text: "Warcries Empower an additional Attack" }, f);
    expect(ids.fromText).toBe(false);
    expect(ids.matched).toEqual(["fire"]);
  });
  it("marks a passive whose stats are all generic", () => {
    expect(judgePassive({ name: "Life", statIds: ["maximum_life_+%", "base_fire_damage_resistance_%"] }, f).utilityOnly).toBe(false);
    expect(judgePassive({ name: "Life", statIds: ["maximum_life_+%", "movement_speed_+%"] }, f).utilityOnly).toBe(true);
  });
  it("is the same for the same build whatever the order of its stats", () => {
    const a = judgePassive({ name: "A", statIds: ["fire_damage_+%", "warcry_speed_+%"] }, f);
    const b = judgePassive({ name: "A", statIds: ["warcry_speed_+%", "fire_damage_+%"] }, f);
    expect(a.offence).toBe(b.offence);
    expect([...a.matched].sort()).toEqual([...b.matched].sort());
  });
});
