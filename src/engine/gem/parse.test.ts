import { describe, expect, it } from "vitest";
import { parseItem } from "../item/parse";
import { analyzeItem } from "../analyze";
import { GameDataIndex } from "../data/gamedata";
import type { GameData } from "../data/types";
import mini from "../testdata/mini-game-data.json";
import { gemFacts } from "./describe";
import { GEM_BLOODIED_BLADE, GEM_HERALD_OF_BLOOD, GEM_NO_SOCKETS, GEM_SUPPORT_EFFICIENCY_II, GEM_SUPPORT_ODD_CLASS, GEM_UNEXPECTED } from "./fixtures";
import { gemProblemLog, looksLikeGem, parseGem, supportTier } from "./parse";

describe("skill gems (real copies)", () => {
  it("reads a skill that shows only a level", () => {
    const g = parseGem(GEM_HERALD_OF_BLOOD);
    expect(g).toMatchObject({ name: "Herald of Blood", kind: "skill", level: 13, gemLevel: 13, bonusLevels: 0, quality: 5, reservation: "30 Spirit", supportSockets: 3 });
    expect(g.tags).toEqual(["Buff", "Attack", "Persistent", "AoE", "Physical", "Herald", "Payoff"]);
    expect(g.requirements).toEqual({ level: 52, str: 51, dex: 51 });
    expect(g.weapons).toEqual(["Any Martial Weapon"]);
    expect(g.cost).toBeUndefined();
    expect(g.description).toMatch(/^While active, Bleeding deals increased damage/);
    expect(g.problems).toEqual([]);
  });
  it("keeps gem levels and bonus levels apart", () => {
    const g = parseGem(GEM_BLOODIED_BLADE);
    expect(g).toMatchObject({ name: "Bloodied Blade", kind: "skill", level: 14, gemLevel: 13, bonusLevels: 1, quality: 5, cost: "38 Mana", supportSockets: 4 });
    expect(g.weapons).toEqual(["One Hand Sword", "Two Hand Sword"]);
    expect(g.properties["Attack Damage"]).toBe("140%");
    expect(g.details.length).toBeGreaterThan(3);
    expect(g.problems).toEqual([]);
  });
  it("handles CRLF and a double separator", () => {
    expect(parseGem(GEM_BLOODIED_BLADE.replace(/\n/g, "\r\n"))).toMatchObject({ name: "Bloodied Blade", level: 14, supportSockets: 4 });
  });
  it("a gem with no Sockets line has no support sockets", () => {
    expect(parseGem(GEM_NO_SOCKETS)).toMatchObject({ name: "Herald of Blood", kind: "skill", supportSockets: 0 });
  });
});

describe("support gems (plausible copies: confirm against a real one)", () => {
  it("is a support by class, tag and description, and keeps the tier in the name", () => {
    const g = parseGem(GEM_SUPPORT_EFFICIENCY_II);
    expect(g).toMatchObject({ name: "Efficiency II", kind: "support", level: 1, requirements: { level: 24 }, supportSockets: 0 });
    expect(g.signals.length).toBeGreaterThanOrEqual(3);
    expect(supportTier(g.name)).toEqual({ base: "Efficiency", tier: 2 });
  });
  it("is still a support when the class isn't the one expected", () => {
    const g = parseGem(GEM_SUPPORT_ODD_CLASS);
    expect(g).toMatchObject({ name: "Bleed I", kind: "support", tags: ["Support", "Attack"], requirements: { level: 8, str: 20 } });
  });
  it("two signals beat a wrong class", () => {
    expect(parseGem(GEM_SUPPORT_EFFICIENCY_II.replace("Support Gems", "Skill Gems")).kind).toBe("support");
  });
});

describe("unexpected gems", () => {
  it("never throws, and says what it could not read", () => {
    const g = parseGem(GEM_UNEXPECTED);
    expect(g.kind).toBe("unknown");
    expect(g.name).toBe("Uncut Skill Gem");
    expect(g.problems.join()).toMatch(/skill gem from a support/);
    expect(gemProblemLog(g)).toMatchObject({ itemClass: "Uncut Gems" });
    expect(gemProblemLog(g).firstSection).toContain("Uncut Skill Gem");
  });
  it("survives garbage", () => {
    for (const text of ["", "hello", "Item Class: Skill Gems", "Item Class: Skill Gems\nRarity: Gem\n--------\n--------\nLevel: x"]) {
      expect(() => parseGem(text)).not.toThrow();
    }
    expect(parseGem("Item Class: Skill Gems\nRarity: Gem")).toMatchObject({ kind: "skill", name: "" });
  });
  it("recognises gems, not other items", () => {
    expect(looksLikeGem(GEM_HERALD_OF_BLOOD)).toBe(true);
    expect(looksLikeGem(GEM_UNEXPECTED)).toBe(true);
    expect(looksLikeGem("Item Class: Rings\nRarity: Magic\nX Ring")).toBe(false);
  });
});

describe("gems are not broken items", () => {
  it("the item parser keeps them out of the mods", () => {
    const item = parseItem(GEM_BLOODIED_BLADE);
    expect(item.mods).toEqual([]);
    expect(item.rarity).toBe("Gem");
    expect(item.sockets).toBe("G G G G");
  });
  it("analysis says nothing is wrong", () => {
    const report = analyzeItem(parseItem(GEM_BLOODIED_BLADE), new GameDataIndex(mini as unknown as GameData));
    expect(report.notes).toEqual([]);
    expect(report.mods).toEqual([]);
  });
});

describe("what the AI is told about a hovered gem", () => {
  it("has the parsed details and the description", () => {
    const text = gemFacts(parseGem(GEM_BLOODIED_BLADE));
    expect(text).toContain("Bloodied Blade (skill gem)");
    expect(text).toContain("level 14 (13 gem +1 bonus), quality 5%, cost 38 Mana");
    // The number the gem has now is said with what raises it, never as if it were the most.
    expect(text).toContain("Support sockets: 4 support sockets now (the most is 5). Perfect Jeweller's Orb sets 5.");
    expect(text).toContain("A Jeweller's Orb sets the number (Lesser Jeweller's Orb: 3, Greater Jeweller's Orb: 4, Perfect Jeweller's Orb: 5), whatever it was before");
    expect(gemFacts(parseGem(GEM_BLOODIED_BLADE), undefined, true)).not.toContain("A Jeweller's Orb sets");
    expect(text).toContain("Requires: level 52, 51 Str, 51 Dex; weapon: One Hand Sword or Two Hand Sword");
    expect(text).toContain("Description: Whirl forward");
  });
});
