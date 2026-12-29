import { describe, expect, it } from "vitest";
import { analyzeItem } from "./analyze";
import { GameDataIndex } from "./data/gamedata";
import type { GameData } from "./data/types";
import { parseItem } from "./item/parse";
import { summarizeReport } from "./summary";
import mini from "./testdata/mini-game-data.json";

// A made-up armour piece with a desecrated line (and a fractured one): the item engine reads the header blocks like any other modifier, so tiers,
// the local defence maths and the quality estimate count them (src/engine/analyze.ts matches a desecrated line among the desecrated modifiers first,
// then the ordinary ladder, as the price filters do).

const mod = (id: string, group: string, level: number, lo: number, hi: number, text: string, domain = "item") => ({ id, name: id, generation: "prefix", domain, type: group, groups: [group], requiredLevel: level, weights: [["str_armour", 1], ["default", 0]], stats: [{ id: "local_physical_damage_reduction_rating_+%", min: lo, max: hi }], text });
const data: GameData = {
  ...(mini as GameData),
  bases: [{ name: "Test Plate", itemClass: "Body Armour", tags: ["str_armour", "default"], dropLevel: 1, requirements: { level: 1, str: 0, dex: 0, int: 0 }, props: { armour: 100 }, implicits: [] }],
  mods: [mod("Arm1", "LocalArmour", 1, 15, 26, "(15-26)% increased Armour"), mod("Arm3", "LocalArmour", 40, 43, 55, "(43-55)% increased Armour"), mod("Arm5", "LocalArmour", 70, 68, 79, "(68-79)% increased Armour")] as GameData["mods"],
};
const index = new GameDataIndex(data);

// A made-up body armour in the shape of a reported one: a desecrated hybrid of flat and percent armour (copied with the flat line first, the game's data has
// the percent line first), a fractured flat armour modifier and a percent armour one. Its tooltip armour is what the modifiers add up to.
const hy = (id: string, group: string, level: number, text: string, stats: Array<[string, number, number]>, domain = "item") => ({ id, name: id, generation: "prefix", domain, type: group, groups: [group], requiredLevel: level, weights: [["str_armour", 1], ["default", 0]], stats: stats.map(([s, min, max]) => ({ id: s, min, max })), text });
const hybridData: GameData = {
  ...(mini as GameData),
  bases: [{ name: "Test Plate", itemClass: "Body Armour", tags: ["str_armour", "default"], dropLevel: 1, requirements: { level: 1, str: 0, dex: 0, int: 0 }, props: { armour: 496 }, implicits: [] }],
  mods: [
    hy("Hyb2", "LocalArmourAndBase", 20, "(21-26)% increased Armour\n+(30-41) to Armour", [["local_physical_damage_reduction_rating_+%", 21, 26], ["local_base_physical_damage_reduction_rating", 30, 41]]),
    hy("Hyb3", "LocalArmourAndBase", 40, "(27-32)% increased Armour\n+(42-57) to Armour", [["local_physical_damage_reduction_rating_+%", 27, 32], ["local_base_physical_damage_reduction_rating", 42, 57]]),
    hy("Hyb4", "LocalArmourAndBase", 60, "(33-38)% increased Armour\n+(58-70) to Armour", [["local_physical_damage_reduction_rating_+%", 33, 38], ["local_base_physical_damage_reduction_rating", 58, 70]]),
    hy("Flat2", "LocalBaseArmour", 30, "+(200-230) to Armour", [["local_base_physical_damage_reduction_rating", 200, 230]]),
    hy("Flat3", "LocalBaseArmour", 50, "+(231-260) to Armour", [["local_base_physical_damage_reduction_rating", 231, 260]]),
    hy("Pct2", "LocalArmourPct", 40, "(80-92)% increased Armour", [["local_physical_damage_reduction_rating_+%", 80, 92]]),
    hy("Pct3", "LocalArmourPct", 60, "(93-100)% increased Armour", [["local_physical_damage_reduction_rating_+%", 93, 100]]),
  ] as GameData["mods"],
};
const hybridIndex = new GameDataIndex(hybridData);
const HYBRID = `Item Class: Body Armours
Rarity: Rare
Grim Bastion
Test Plate
--------
Armour: 1720 (augmented)
--------
Item Level: 80
--------
{ Desecrated Prefix Modifier "Pangolin's" (Tier: 3) — Armour }
+49(42-57) to Armour
27(27-32)% increased Armour
{ Fractured Prefix Modifier "Abating" (Tier: 2) — Armour }
+237(231-260) to Armour
{ Prefix Modifier "Impregnable" (Tier: 3) — Armour }
93(93-100)% increased Armour
--------
Fractured Item`;

describe("a hybrid desecrated modifier", () => {
  it("is matched with all its lines, whatever order the copy shows them in, and the armour adds up to the tooltip", () => {
    const r = analyzeItem(parseItem(HYBRID), hybridIndex);
    expect(r.mods[0]!.match).toMatchObject({ tier: 2, tierCount: 3 });
    expect(r.mods[0]!.match!.def.id).toBe("Hyb3");
    expect(r.mods[0]!.match!.stats).toMatchObject({ local_base_physical_damage_reduction_rating: 49, "local_physical_damage_reduction_rating_+%": 27 });
    expect(r.mods[1]!.match!.def.id).toBe("Flat3");
    expect(r.mods[2]!.match!.def.id).toBe("Pct3");
    // (496 + 237 + 49) x (1 + 0.93 + 0.27) = 1720.4
    expect(r.defence!.modeled.armour).toBe(1720);
    expect(r.defence!.matchesTooltip).toBe(true);
    expect(r.notes.join(" ")).not.toContain("Modelled defences differ");
  });
  it("counts both lines in the quality estimate and offers tier upgrades for it", () => {
    const r = analyzeItem(parseItem(HYBRID), hybridIndex);
    const q = r.upgrades.find((u) => u.kind === "quality")!;
    expect(q.changePercent).toBeCloseTo(((1 + 1.2 + 0.2) / (1 + 1.2) - 1) * 100, 0);
    expect(r.upgrades.some((u) => u.kind === "tier" && /Armour/.test(u.label))).toBe(true);
  });
  it("matches an explicit hybrid and a plain copy with the lines in the other order too", () => {
    const explicit = HYBRID.replace('{ Desecrated Prefix Modifier "Pangolin\'s" (Tier: 3) — Armour }', '{ Prefix Modifier "Pangolin\'s" (Tier: 3) — Armour }');
    expect(analyzeItem(parseItem(explicit), hybridIndex).defence!.modeled.armour).toBe(1720);
    const plain = `Item Class: Body Armours\nRarity: Rare\nGrim Bastion\nTest Plate\n--------\nItem Level: 80\n--------\n27% increased Armour\n+49 to Armour (desecrated)`.replace("27% increased Armour\n+49 to Armour (desecrated)", "+49 to Armour (desecrated)\n27% increased Armour (desecrated)");
    const r = analyzeItem(parseItem(plain), hybridIndex);
    expect(r.mods.every((m) => m.match)).toBe(true);
  });
});

const copy = (header: string, quality = 10): string =>
  `Item Class: Body Armours\nRarity: Rare\nCarrion Cloak\nTest Plate\n--------\nQuality: +${quality}% (augmented)\nArmour: 100 (augmented)\n--------\nItem Level: 80\n--------\n${header}\n49(43-55)% increased Armour`;

describe("a desecrated or fractured modifier on armour", () => {
  it("is matched to a tier and counted in the armour, whichever header the copy has", () => {
    for (const header of ['{ Desecrated Prefix Modifier "Mammoth\'s" (Tier: 3) — Defences }', '{ Fractured Prefix Modifier "Mammoth\'s" (Tier: 2) — Defences }']) {
      const r = analyzeItem(parseItem(copy(header)), index);
      expect(r.mods[0]!.match, header).toMatchObject({ tier: 2, tierCount: 3 });
      expect(r.defence!.modeled.armour, header).toBe(Math.floor(100 * (1 + 0.49 + 0.1)));
    }
  });
  it("counts in the quality estimate: 10% to 20% quality on a +49% armour piece is 1.69/1.59, not the bare item's", () => {
    const withMod = analyzeItem(parseItem(copy('{ Desecrated Prefix Modifier "Mammoth\'s" (Tier: 3) — Defences }')), index);
    const q = withMod.upgrades.find((u) => u.kind === "quality")!;
    expect(q.changePercent).toBeCloseTo(((1 + 0.49 + 0.2) / (1 + 0.49 + 0.1) - 1) * 100, 0);
    const bare = analyzeItem(parseItem(copy('{ Prefix Modifier "Mammoth\'s" (Tier: 2) — Defences }')), index);
    expect(bare.upgrades.find((u) => u.kind === "quality")!.changePercent).toBeCloseTo(q.changePercent, 5);
  });
  it("reads the simple copy's (desecrated) mark the same way, and counts the affix", () => {
    const simple = `Item Class: Body Armours\nRarity: Rare\nCarrion Cloak\nTest Plate\n--------\nQuality: +10% (augmented)\nArmour: 100 (augmented)\n--------\nItem Level: 80\n--------\n49% increased Armour (desecrated)`;
    const r = analyzeItem(parseItem(simple), index);
    expect(r.mods[0]!.mod.kind).toBe("desecrated");
    expect(r.mods[0]!.match?.tier).toBe(2);
    expect(r.prefixes).toBe(1);
    expect(r.defence!.modeled.armour).toBe(159);
  });
  it("leaves an unrevealed desecrated line out of the maths", () => {
    const r = analyzeItem(parseItem(copy('{ Unrevealed Desecrated Prefix Modifier }').replace("49(43-55)% increased Armour", "Unrevealed Desecrated Prefix")), index);
    expect(r.mods[0]!.mod.unrevealed).toBe(true);
    expect(r.defence!.modeled.armour).toBe(110);
  });
});

describe("the facts say what quality gives, as numbers", () => {
  it("armour at 20% quality, with the sum spelled out (so the model never computes it)", () => {
    const r = analyzeItem(parseItem(HYBRID.replace("Armour: 1720 (augmented)", "Quality: +10% (augmented)\nArmour: 1720 (augmented)")), hybridIndex);
    expect(r.atMaxQuality?.defence?.armour).toBe(Math.round((496 + 237 + 49) * (1 + 1.2 + 0.2)));
    const text = summarizeReport(r);
    expect(text).toMatch(/At 20% quality \(engine\): 1877 armour \(now \d+\)/);
    expect(text).toContain("it is not a separate multiplier");
  });
  it("is left out at 20% quality or more, and for a corrupted item", () => {
    expect(summarizeReport(analyzeItem(parseItem(copy('{ Prefix Modifier "Mammoth\'s" (Tier: 2) — Defences }', 20)), index))).not.toContain("At 20% quality");
    expect(summarizeReport(analyzeItem(parseItem(`${copy('{ Prefix Modifier "Mammoth\'s" (Tier: 2) — Defences }')}\n--------\nCorrupted`), index))).not.toContain("At 20% quality");
  });
  it("gives a weapon's damage at 20% quality the same way", () => {
    const sword = analyzeItem(parseItem("Item Class: One Hand Swords\nRarity: Normal\nTest Blade\n--------\nQuality: +5% (augmented)\nPhysical Damage: 10-20\nAttacks per Second: 1.50\n--------\nItem Level: 10"), new GameDataIndex({ ...(mini as GameData), bases: [{ name: "Test Blade", itemClass: "One Hand Sword", tags: ["sword", "default"], dropLevel: 1, requirements: { level: 1, str: 0, dex: 0, int: 0 }, props: { physMin: 10, physMax: 20, attackTime: 667, crit: 500 }, implicits: [] }] }));
    expect(summarizeReport(sword)).toMatch(/At 20% quality \(engine\): [\d.]+ DPS \(now [\d.]+\)/);
  });
});
