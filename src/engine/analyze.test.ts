import { describe, expect, it } from "vitest";
import { analyzeItem } from "./analyze";
import { GameDataIndex } from "./data/gamedata";
import type { GameData } from "./data/types";
import { parseItem } from "./item/parse";
import { MAGIC_RING, RARE_SWORD_ADVANCED, RARE_SWORD_OPEN, RARE_SWORD_SIMPLE, RARE_VEST } from "./item/fixtures";
import mini from "./testdata/mini-game-data.json";

const index = new GameDataIndex(mini as GameData);
const analyze = (text: string) => analyzeItem(parseItem(text), index);

describe("analyzeItem: weapon", () => {
  const report = analyze(RARE_SWORD_SIMPLE);
  const byText = (t: string) => report.mods.find((m) => m.mod.text === t)!;

  it("finds the base and counts affixes", () => {
    expect(report.base?.name).toBe("Rippled Longsword");
    expect(report.prefixes).toBe(2);
    expect(report.suffixes).toBe(2);
    expect(report.maxPrefixes).toBe(3);
  });

  it("identifies tiers on this base, best tier = 1", () => {
    const phys = byText("67% increased Physical Damage").match!;
    expect(phys.def.name).toBe("Wicked");
    expect(phys.tier).toBe(6);
    expect(phys.tierCount).toBe(8);
    expect(phys.next).toMatchObject({ name: "Vicious", requiredLevel: 33, available: true });
    expect(phys.bestAtItemLevel?.name).toBe("Vicious");
    expect(phys.rollPercent).toBe(11);

    const flat = byText("Adds 9 to 15 Physical Damage").match!;
    expect(flat.def.name).toBe("Polished");
    expect(flat.tier).toBe(7);
    expect(flat.stats).toEqual({ local_minimum_added_physical_damage: 9, local_maximum_added_physical_damage: 15 });

    expect(byText("+11 to Dexterity").match?.def.name).toBe("of the Lynx");
    expect(byText("5% increased Attack Speed").match?.tier).toBe(8);
  });

  it("models the weapon exactly as the tooltip shows it", () => {
    expect(report.weapon?.matchesTooltip).toBe(true);
    expect(report.weapon?.modeled.physical).toEqual({ min: 50, max: 99 });
    expect(report.weapon?.modeled.attacksPerSecond).toBe(1.31);
    expect(report.notes).toEqual([]);
  });

  it("ranks upgrades by DPS gain", () => {
    const open = analyze(RARE_SWORD_OPEN);
    const [first, second] = open.upgrades;
    expect(first?.label).toBe("#% increased Physical Damage: T6 → T5");
    expect(first?.changePercent).toBeCloseTo(16.8, 0);
    expect(second?.label).toBe("Adds # to # Physical Damage: T7 → T6");
    expect(second?.changePercent).toBeCloseTo(15.4, 0);
    const speed = open.upgrades.find((u) => u.label === "#% increased Attack Speed: T8 → T7");
    expect(speed?.changePercent).toBeCloseTo(3.8, 0);
    expect(open.upgrades.some((u) => u.kind === "quality")).toBe(false);
    const tierIds = open.upgrades.filter((u) => u.kind === "tier").map((u) => u.modId);
    expect(new Set(tierIds).size).toBe(tierIds.length);
  });
});

describe("analyzeItem: advanced copy", () => {
  const report = analyze(RARE_SWORD_ADVANCED);

  it("matches hybrid mods as one affix and counts the unrevealed mod", () => {
    const hybrid = report.mods.find((m) => m.mod.text === "22% increased Physical Damage")!;
    expect(hybrid.match?.def.name).toBe("Journeyman's");
    expect(hybrid.match?.stats["local_physical_damage_+%"]).toBe(22);
    expect(report.prefixes).toBe(3);
    expect(report.suffixes).toBe(3);
    expect(report.weapon?.modeled.physical).toEqual({ min: 56, max: 111 });
    expect(report.weapon?.matchesTooltip).toBe(true);
  });
});

describe("analyzeItem: armour", () => {
  const report = analyze(RARE_VEST);

  it("models defences and respects item level limits", () => {
    expect(report.defence?.modeled.evasion).toBe(98);
    expect(report.defence?.matchesTooltip).toBe(true);
    const flat = report.mods.find((m) => m.mod.text === "+40 to Evasion Rating")!.match!;
    expect(flat.def.name).toBe("Dancer's");
    expect(flat.next).toMatchObject({ name: "Acrobat's", available: true });
    const pct = report.mods.find((m) => m.mod.text === "30% increased Evasion Rating")!.match!;
    expect(pct.next).toMatchObject({ name: "Spectre's", requiredLevel: 33, available: false });
    const quality = report.upgrades.find((u) => u.label === "Quality to 20%");
    expect(quality?.changePercent).toBeCloseTo(7.1, 0);
  });
});

describe("analyzeItem: magic jewellery", () => {
  const report = analyze(MAGIC_RING);

  it("finds the base inside a magic name and matches its mods", () => {
    expect(report.base?.name).toBe("Iron Ring");
    expect(report.maxPrefixes).toBe(1);
    expect(report.mods.find((m) => m.mod.kind === "explicit" && m.mod.text.startsWith("Adds"))?.match).toBeDefined();
    expect(report.mods.find((m) => m.mod.text === "+8 to Dexterity")?.match?.def.generation).toBe("suffix");
  });
});
