import { describe, expect, it } from "vitest";
import { analyzeItem } from "./analyze";
import { itemCard } from "./components";
import { GameDataIndex } from "./data/gamedata";
import type { GameData } from "./data/types";
import { RARE_SWORD_ADVANCED, RARE_SWORD_SIMPLE } from "./item/fixtures";
import { parseItem } from "./item/parse";
import { compactReport, summarizeReport } from "./summary";
import mini from "./testdata/mini-game-data.json";

const index = new GameDataIndex(mini as GameData);
const report = (text: string) => analyzeItem(parseItem(text), index);
const mirrored = RARE_SWORD_ADVANCED.replace(/\n?$/, "\n--------\nMirrored");

describe("an item normal currency can't change", () => {
  it("offers no upgrade, reroll or open affix in its facts, and says why in one line, keeping rolls and tiers", () => {
    const r = report(RARE_SWORD_SIMPLE);
    expect(r.locked).toBe("This item is corrupted: normal currency can't change its modifiers.");
    expect(r.upgrades).toEqual([]);
    const full = summarizeReport(r);
    expect(full).toContain(r.locked!);
    expect(full).not.toMatch(/Upgrade options|Affixes:|open:|next tier|best possible/);
    expect(full).toMatch(/T6 of 8/);
    expect(full).toContain("roll ");
    const compact = compactReport(r);
    expect(compact).toContain("corrupted: normal currency can't change its modifiers");
    expect(compact.match(/corrupted/g)!.length).toBe(1);
    expect(compact).toContain("(T6/8)");
  });

  it("shows no best upgrade on the card, only the line", () => {
    const c = itemCard(report(RARE_SWORD_SIMPLE), { withBest: true });
    expect(c.best).toBeUndefined();
    expect(c.locked).toMatch(/corrupted/);
    expect(c.mods.find((m) => m.tier === 6)).toBeDefined();
  });

  it("treats a mirrored item the same", () => {
    const r = report(mirrored);
    expect(r.item.mirrored).toBe(true);
    expect(r.locked).toMatch(/mirrored/);
    expect(summarizeReport(r)).not.toMatch(/Upgrade options|Affixes:/);
  });

  it("leaves a normal item as it was", () => {
    const r = report(RARE_SWORD_ADVANCED);
    expect(r.locked).toBeUndefined();
    expect(summarizeReport(r)).toMatch(/Upgrade options/);
    expect(itemCard(r, { withBest: true }).best).toBeDefined();
  });
});
