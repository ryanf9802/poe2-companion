import { describe, expect, it } from "vitest";
import { looksLikeItem, parseItem } from "./parse";
import { MAGIC_RING, RARE_SWORD_ADVANCED, RARE_SWORD_SIMPLE, UNIQUE_BOOTS } from "./fixtures";

describe("parseItem", () => {
  it("recognises item text", () => {
    expect(looksLikeItem(RARE_SWORD_SIMPLE)).toBe(true);
    expect(looksLikeItem("hello world")).toBe(false);
  });

  it("parses header, properties, requirements and item level", () => {
    const item = parseItem(RARE_SWORD_SIMPLE);
    expect(item.itemClass).toBe("Two Hand Swords");
    expect(item.rarity).toBe("Rare");
    expect(item.name).toBe("Morbid Saw");
    expect(item.baseType).toBe("Rippled Longsword");
    expect(item.quality).toBe(20);
    expect(item.properties["Physical Damage"]).toBe("50-99");
    expect(item.properties["Attacks per Second"]).toBe("1.31");
    expect(item.requirements).toEqual({ level: 33, str: 42, dex: 42 });
    expect(item.itemLevel).toBe(34);
    expect(item.corrupted).toBe(true);
    expect(item.advanced).toBe(false);
  });

  it("parses simple mods with values", () => {
    const item = parseItem(RARE_SWORD_SIMPLE);
    expect(item.mods.map((m) => m.text)).toEqual([
      "67% increased Physical Damage",
      "Adds 9 to 15 Physical Damage",
      "+11 to Dexterity",
      "5% increased Attack Speed",
    ]);
    expect(item.mods[1]!.values).toEqual([9, 15]);
    expect(item.mods.every((m) => m.kind === "explicit")).toBe(true);
  });

  it("parses advanced headers, ranges and hybrid mods", () => {
    const item = parseItem(RARE_SWORD_ADVANCED);
    expect(item.advanced).toBe(true);
    const [phys, flat, hybrid, speed, fire, hidden] = item.mods;
    expect(phys).toMatchObject({
      text: "67% increased Physical Damage",
      affix: "prefix",
      affixName: "Wicked",
      tier: 6,
      values: [67],
      ranges: [[65, 84]],
    });
    expect(phys!.tags).toEqual(["Damage", "Physical", "Attack"]);
    expect(flat).toMatchObject({ text: "Adds 9 to 15 Physical Damage", values: [9, 15], ranges: [[7, 11], [14, 21]] });
    expect(hybrid).toMatchObject({
      text: "22% increased Physical Damage",
      extraLines: ["+30 to Accuracy Rating"],
      values: [22, 30],
    });
    expect(speed).toMatchObject({ affix: "suffix", affixName: "of Skill", tier: 8 });
    expect(fire).toMatchObject({ affix: "suffix", values: [11] });
    expect(hidden).toMatchObject({ unrevealed: true, kind: "desecrated", affix: "suffix" });
  });

  it("parses magic items, implicits and requirements without attributes", () => {
    const item = parseItem(MAGIC_RING);
    expect(item.rarity).toBe("Magic");
    expect(item.baseType).toBe("Glinting Iron Ring of the Lynx");
    expect(item.requirements).toEqual({ level: 11 });
    expect(item.mods[0]).toMatchObject({ kind: "implicit", text: "Adds 1 to 4 Physical Damage to Attacks" });
    expect(item.mods.filter((m) => m.kind === "explicit")).toHaveLength(2);
  });

  it("keeps unique mods and flavour text without crashing", () => {
    const item = parseItem(UNIQUE_BOOTS);
    expect(item.name).toBe("Bramblejack");
    expect(item.baseType).toBe("Leather Boots");
    expect(item.mods.some((m) => m.text === "10% increased Movement Speed" && m.kind === "unique")).toBe(true);
  });

  it("handles Windows line endings", () => {
    const item = parseItem(RARE_SWORD_SIMPLE.replace(/\n/g, "\r\n"));
    expect(item.mods).toHaveLength(4);
  });
});

describe("an item that can't be used right now", () => {
  it("reads the same as without the warning", () => {
    const inactive = RARE_SWORD_ADVANCED.replace(/^(Rarity: .*)$/m, "$1\nYou cannot use this item. Its stats will be ignored\n--------");
    expect(inactive).not.toBe(RARE_SWORD_ADVANCED);
    expect(parseItem(inactive)).toEqual(parseItem(RARE_SWORD_ADVANCED));
  });
});
