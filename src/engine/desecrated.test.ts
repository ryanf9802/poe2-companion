import { describe, expect, it } from "vitest";
import { analyzeItem } from "./analyze";
import { GameDataIndex } from "./data/gamedata";
import type { GameData } from "./data/types";
import { parseItem } from "./item/parse";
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
