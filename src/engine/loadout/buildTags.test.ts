import { describe, expect, it } from "vitest";
import { buildTags, deadReason } from "./buildTags";

const skills = {
  names: ["Ferocious Roar", "Rampage", "Maul", "Spark", "Pounce"],
  tags: (n: string) => ({ Rampage: ["Attack", "Shapeshift", "Bear", "Melee", "Slam"], Maul: ["Attack", "Melee", "Strike"], Spark: ["Spell", "Projectile", "Lightning"], "Ferocious Roar": ["Warcry"], Pounce: ["Attack", "Minion", "Melee"] })[n],
};

describe("what a build's damage is made of", () => {
  it("reads the words of the build and the tags of the skills it names", () => {
    const t = buildTags("physical damage druid, Shaman ascendancy, bear skills (Rampage, Maul, Slam, Pounce, Ferocious Roar)", skills);
    expect(t).toMatchObject({ physical: true, attack: true, melee: true, known: true, spell: false, chaos: false, minion: false, fire: false });
  });
  it("sets a spell build's tags from its skills", () => {
    expect(buildTags("lightning sorc with Spark", skills)).toMatchObject({ spell: true, lightning: true, elemental: true, projectile: true, attack: false });
  });
  it("knows nothing from an empty build", () => {
    expect(buildTags("", skills).known).toBe(false);
    expect(buildTags(undefined).known).toBe(false);
  });
});

describe("modifiers that do nothing for a build", () => {
  const phys = buildTags("physical melee, Rampage", skills);
  it("calls only clear mismatches dead", () => {
    expect(deadReason("28% increased Chaos Damage", phys)).toMatch(/chaos damage/);
    expect(deadReason("15% increased Light Radius", phys)).toMatch(/light radius/);
    expect(deadReason("7% increased Rarity of Items found", phys)).toMatch(/rarity/);
    expect(deadReason("25% increased Fire Damage", phys)).toMatch(/fire damage/);
    expect(deadReason("15% increased Spell Damage", phys)).toMatch(/spell/);
    expect(deadReason("20% increased Minion Damage", phys)).toMatch(/minion/);
  });
  it("leaves useful and neutral modifiers alone", () => {
    for (const l of ["+104 to maximum Mana", "Adds 9 to 14 Physical Damage to Attacks", "Leech 7.7% of Physical Attack Damage as Life", "+23% to Fire Resistance", "21% increased Mana Regeneration Rate", "+14 to Strength", "+106 to Evasion Rating", "20% increased Attack Speed"]) {
      expect(deadReason(l, phys), l).toBeUndefined();
    }
  });
  it("judges damage types by the build, so a chaos build keeps its chaos damage", () => {
    const chaos = buildTags("chaos damage poison caster", skills);
    expect(deadReason("28% increased Chaos Damage", chaos)).toBeUndefined();
    expect(deadReason("28% increased Cold Damage", chaos)).toMatch(/cold damage/);
  });
  it("without a build only the modifiers that are never power are named", () => {
    const none = buildTags(undefined);
    expect(deadReason("28% increased Chaos Damage", none)).toBeUndefined();
    expect(deadReason("15% increased Light Radius", none)).toMatch(/light radius/);
  });
});
