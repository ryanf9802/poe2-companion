import { describe, expect, it } from "vitest";
import { deriveFacets, weaponFacetsOf } from "./facets";

const INFERNAL = { name: "Infernal Step", tags: ["Attack", "Sword", "Melee", "Strike", "AoE", "Fire"], weapons: ["Sword"], description: "Take fire damage as you traverse an infernal realm to teleport and Strike enemies. You become marked by Sacrificial Flames.", stats: "" };

describe("what a build is made of", () => {
  it("takes the damage, skill kinds, weapon and mechanics from a skill's tags and the build line, with where each came from", () => {
    const f = deriveFacets({ build: "Fire Strike build, a fire-only two-handed sword, Rage, Warcries, Ignite, armour with Iron Reflexes", skills: [INFERNAL], keystones: ["Iron Reflexes"], className: "Duelist" });
    for (const id of ["fire", "strike", "melee", "attack", "area", "sword", "two_handed", "rage", "warcry", "ignite", "armour", "keystone:iron_reflexes"]) expect(f.has(id), id).toBe(true);
    expect(f.has("physical")).toBe(false);
    expect(f.sources("fire")).toEqual(["build line", "skill Infernal Step (Fire)"]);
    expect(f.sources("sword")).toContain("skill Infernal Step (Sword)");
    expect(f.sources("two_handed")).toEqual(["build line"]);
    expect(f.className).toBe("Duelist");
  });

  it("is what the build says and nothing else: a build line that names nothing has no facets", () => {
    expect(deriveFacets({ build: "my main character" }).list()).toEqual([]);
    expect(deriveFacets({}).list()).toEqual([]);
  });

  it("separates what is stated from what only follows from it", () => {
    const f = deriveFacets({ build: "fire strike, two-handed sword" });
    expect(f.firm("fire")).toBe(true);
    expect(f.firm("ignite")).toBe(false);
    expect(f.has("ignite")).toBe(true);
    expect(f.strength("ignite")).toBe(0.5);
    expect(f.strength("fire")).toBe(1);
    expect(f.strength("poison")).toBe(0);
    // an implied facet never decides what the build can't do
    expect(f.known("kind")).toBe(true);
    expect(deriveFacets({ build: "fire" }).known("kind")).toBe(false);
  });

  it("knows which respects of the build are known", () => {
    const f = deriveFacets({ build: "cold spells, wand" });
    expect(f.known("damage")).toBe(true);
    expect(f.known("kind")).toBe(true);
    expect(f.known("weapon")).toBe(true);
    expect(f.known("hands")).toBe(false);
  });

  it("does not take critical strikes for strike skills, nor energy shield for a shield", () => {
    const f = deriveFacets({ build: "critical strike chance, energy shield" });
    expect(f.has("strike")).toBe(false);
    expect(f.has("shield")).toBe(false);
    expect(f.has("energy_shield")).toBe(true);
    expect(f.has("crit")).toBe(true);
    expect(deriveFacets({ build: "sword and shield" }).has("shield")).toBe(true);
  });

  it("reads minion, spell, totem and shapeshift builds", () => {
    expect(deriveFacets({ build: "minion build, zombies do the damage, chaos" }).has("minion")).toBe(true);
    const f = deriveFacets({ skills: [{ name: "Frost Needle", tags: ["Spell", "Projectile", "Cold"] }] });
    expect(f.list()).toEqual(expect.arrayContaining(["spell", "projectile", "cold"]));
    expect(f.has("attack")).toBe(false);
    expect(deriveFacets({ build: "Druid, shapeshift, bear form, rage" }).has("shapeshift")).toBe(true);
    expect(deriveFacets({ build: "totem build with ballista" }).has("totem")).toBe(true);
  });

  it("takes the weapon and its damage from an item", () => {
    const f = deriveFacets({ weapons: [{ name: "Test Edge", itemClass: "Two Hand Swords", damage: ["fire"] }] });
    expect(f.list()).toEqual(expect.arrayContaining(["sword", "two_handed", "fire", "attack"]));
    expect(f.sources("fire")).toEqual(["weapon Test Edge (its damage)"]);
    expect(weaponFacetsOf("Bows")).toEqual(["bow", "two_handed"]);
    expect(weaponFacetsOf("One Hand Maces")).toEqual(["mace", "one_handed"]);
    expect(weaponFacetsOf("Shields")).toEqual(["shield"]);
    expect(weaponFacetsOf("Body Armours")).toEqual([]);
  });

  it("names the mechanics a skill's own text names", () => {
    const f = deriveFacets({ skills: [{ name: "Test Skill", tags: ["Attack"], description: "Marked by Rage and Heavy Stunning enemies. Inflicts Ignite.", stats: "" }] });
    expect(f.has("rage")).toBe(true);
    expect(f.has("stun")).toBe(true);
    expect(f.has("ignite")).toBe(true);
    expect(f.sources("rage")[0]).toContain("its text names Rage");
  });

  it("counts what an ascendancy is built around, as half a fact, and only when two of its passives are about it", () => {
    const f = deriveFacets({ ascendancy: "Testmaster", ascendancyThemes: [{ facet: "warcry", count: 3 }, { facet: "glory", count: 1 }] });
    expect(f.has("warcry")).toBe(true);
    expect(f.strength("warcry")).toBe(0.5);
    expect(f.sources("warcry")[0]).toContain("3 of its passives are about warcries");
    expect(f.has("glory")).toBe(false);
  });

  it("counts a taken keystone as a fact (the hook for a Path of Building import)", () => {
    const f = deriveFacets({ allocated: ["Iron Reflexes"] });
    expect(f.sources("keystone:iron_reflexes")).toEqual(["allocated passive"]);
  });

  it("says what it is made of in one line", () => {
    expect(deriveFacets({ build: "fire strike, two-handed sword" }).summary()).toMatch(/^fire damage, .*two-handed weapons.*; implied: .*Ignite/);
  });
});
