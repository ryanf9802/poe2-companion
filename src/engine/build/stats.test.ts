import { describe, expect, it } from "vitest";
import { normalise, readStat } from "./stats";

const facets = (id: string): string[] => readStat(id).hits.map((h) => h.facet).sort();
const gates = (id: string): string[] => readStat(id).hits.filter((h) => h.gate).map((h) => h.facet).sort();

describe("reading a stat id", () => {
  it("turns an id into words, with the phrases the rules need as one word", () => {
    expect(normalise("critical_strike_multiplier_+")).toBe("_crit_multiplier_");
    expect(normalise("maximum_energy_shield_+%")).toBe("_maximum_energyshield_");
    expect(normalise("area_of_effect_+%_if_enemy_stunned_with_two_handed_melee_weapon_recently")).toBe("_aoe_if_enemy_stunned_with_twohanded_melee_weapon_recently_");
    expect(normalise("armour_break_+%_on_critical_strikes")).toBe("_armourbreak_on_crit_");
    expect(normalise("Gain 5 Rage on Melee Hit")).toBe("_gain_rage_on_melee_hit_");
  });

  // The table of ids and what they are about: each line is one rule of stats.ts. An id's words, not its text, decide.
  const OFFENCE: Array<[string, string[], string[]]> = [
    // id, facets it is about, facets it can't work without
    ["fire_damage_+%", ["fire"], ["fire"]],
    ["cold_damage_+%", ["cold"], ["cold"]],
    ["lightning_damage_+%", ["lightning"], ["lightning"]],
    ["chaos_damage_+%", ["chaos"], ["chaos"]],
    ["physical_damage_+%", ["physical"], ["physical"]],
    ["elemental_damage_+%", ["elemental"], ["elemental"]],
    ["warcry_speed_+%", ["warcry"], []],
    ["warcries_bypass_cooldown", ["warcry"], []],
    ["strike_damage_+%", ["strike"], []],
    ["your_slam_aftershock_chance_%", ["slam"], []],
    ["melee_splash", ["melee"], ["melee"]],
    ["area_of_effect_+%_if_enemy_stunned_with_two_handed_melee_weapon_recently", ["area", "melee", "stun", "two_handed"], ["melee", "two_handed"]],
    ["damage_+%_with_two_handed_weapons", ["two_handed"], ["two_handed"]],
    ["damage_+%_with_one_handed_weapons", ["one_handed"], ["one_handed"]],
    ["attack_speed_while_dual_wielding_+%", ["attack", "dual_wielding"], ["attack", "dual_wielding"]],
    ["damage_+%_with_shield_skills", ["shield"], ["shield"]],
    ["sword_notable_attack_speed_+%_per_enemy_killed_recently_cap", ["attack", "sword"], ["attack", "sword"]],
    ["maximum_rage_+_while_wielding_axe", ["axe", "rage"], ["axe"]],
    ["crossbow_damage_+%", ["crossbow"], ["crossbow"]],
    ["physical_bow_damage_+%", ["bow", "physical"], ["bow", "physical"]],
    ["quarterstaff_attack_speed_+%", ["attack", "quarterstaff"], ["attack", "quarterstaff"]],
    ["spell_damage_+%", ["spell"], ["spell"]],
    ["base_cast_speed_+%", ["spell"], ["spell"]],
    ["minion_damage_+%", ["minion"], ["minion"]],
    ["totem_damage_+%_per_rage", ["rage", "totem"], ["totem"]],
    ["projectile_damage_+%", ["projectile"], ["projectile"]],
    ["number_of_additional_projectiles", ["projectile"], ["projectile"]],
    ["damage_+%_vs_immobilised_enemies_while_shapeshifted", ["shapeshift"], ["shapeshift"]],
    ["ignite_chance_+%", ["ignite"], []],
    ["bleeding_magnitude_+%_for_each_time_you_have_hit_recently_up_to_50%", ["bleed"], []],
    ["hit_damage_stun_multiplier_+%", ["stun"], []],
    ["critical_strike_chance_+%", ["crit"], []],
    ["fire_damage_+%_per_rage", ["fire", "rage"], ["fire"]],
    ["glory_generation_+%", [], []],
    ["chance_to_not_consume_glory_%", ["glory"], []],
    ["warcry_empowers_next_x_melee_attacks", ["attack", "melee", "warcry"], []],
  ];
  it.each(OFFENCE)("%s", (id, about, needs) => {
    const read = readStat(id);
    expect(read.domain).toBe("offence");
    for (const f of about) expect(facets(id), `${id} should be about ${f}`).toContain(f);
    for (const f of needs) expect(gates(id), `${id} needs ${f}`).toContain(f);
  });

  it("does not take a verb or a part of another word for a facet", () => {
    // "to fire an additional projectile" is not fire damage; "critical strike" is not a strike skill; "energy shield" is not a shield
    expect(facets("chance_to_fire_1_additional_projectile_%_with_rollover")).toEqual(["projectile"]);
    expect(facets("critical_strike_multiplier_+")).toEqual(["crit"]);
    expect(facets("maximum_energy_shield_+%")).toEqual(["energy_shield"]);
    expect(facets("armour_break_amount_+%")).toEqual(["armour_break"]);
    expect(facets("physical_damage_reduction_rating_+%")).toEqual(["armour"]);
  });

  it("reads what a stat gives a build as defence, and keeps the enemy's attacks out of it", () => {
    for (const [id, f] of [
      ["armour_+%_per_rage", ["armour", "rage"]],
      ["evasion_rating_+%_while_moving", ["evasion"]],
      ["maximum_energy_shield_+%", ["energy_shield"]],
      ["block_chance_+%", ["block"]],
      ["armour_+%_if_hit_enemy_with_melee_attack_recently", ["armour"]],
      ["defend_with_%_armour_against_ranged_attacks", ["armour"]],
    ] as const) {
      expect(readStat(id).domain, id).toBe("defence");
      expect(facets(id), id).toEqual([...f].sort());
    }
  });

  it("calls life, resistances, attributes and the like generic: they never score as synergy", () => {
    for (const id of ["maximum_life_+%", "base_maximum_mana", "life_regeneration_rate_per_minute_%", "base_strength", "movement_speed_+%", "flask_charges_gained_+%", "base_fire_damage_resistance_%", "stun_threshold_+%", "minion_chaos_resistance_%", "mana_regeneration_rate_+%_while_stationary"]) {
      const read = readStat(id);
      expect(["utility", "defence"], id).toContain(read.domain);
      expect(read.hits.filter((h) => ["fire", "chaos", "minion", "physical"].includes(h.facet) && read.domain === "utility"), id).toEqual([]);
    }
    expect(readStat("maximum_life_+%").domain).toBe("utility");
    expect(readStat("base_fire_damage_resistance_%").domain).toBe("defence");
    expect(facets("base_fire_damage_resistance_%")).toEqual([]);
  });

  it("keeps what a player does to enemies apart from what they suffer", () => {
    expect(readStat("base_reduce_enemy_fire_resistance_%").domain).toBe("offence");
    expect(readStat("base_penetrate_elemental_resistances_%").domain).toBe("offence");
    expect(readStat("marked_enemy_damage_taken_+%").domain).toBe("offence");
    expect(readStat("ignite_effect_on_self_+%").domain).toBe("defence");
  });

  it("reads damage gained as another type: the source is needed, the target is what it helps", () => {
    const read = readStat("non_skill_base_physical_damage_%_to_gain_as_fire");
    expect(read.conversion).toEqual({ from: "physical", to: "fire" });
    expect(read.hits).toEqual([
      { facet: "physical", gate: true },
      { facet: "fire", gate: false },
    ]);
    expect(readStat("non_skill_base_all_damage_%_to_gain_as_cold").hits).toEqual([{ facet: "cold", gate: false }]);
  });

  it("knows the keystones one by one", () => {
    expect(readStat("keystone_iron_reflexes")).toMatchObject({ domain: "defence", hits: [{ facet: "armour", gate: false }] });
    expect(readStat("keystone_avatar_of_fire").hits).toEqual([{ facet: "fire", gate: true }]);
    expect(readStat("keystone_ancestral_bond").hits).toEqual([{ facet: "totem", gate: true }]);
    // a keystone the table doesn't know is not read by its name: "chaos inoculation" is not chaos damage
    expect(readStat("keystone_chaos_inoculation")).toMatchObject({ domain: "utility", hits: [] });
  });

  it("reads effect text with the same table, for a passive with no usable ids", () => {
    expect(facets("Warcries Empower an additional Attack")).toEqual(["attack", "warcry"]);
    expect(facets("25% increased Warcry Speed")).toEqual(["warcry"]);
    expect(facets("Sword Skills have 3% increased Area of Effect per Enemy killed Recently, up to a maximum of 30%")).toEqual(["area", "sword"]);
    expect(readStat("+30% to Fire Resistance").domain).toBe("defence");
  });

  it("marks damage that names nothing as generic", () => {
    expect(readStat("damage_+%_vs_demons")).toMatchObject({ generic: true, hits: [] });
    expect(readStat("damage_+%_if_enemy_killed_recently").generic).toBe(true);
    expect(readStat("fire_damage_+%").generic).toBe(false);
  });
});
