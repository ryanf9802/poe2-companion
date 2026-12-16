import { describe, expect, it } from "vitest";
import { analyzeItem } from "./analyze";
import { compareFacts, compareItems, itemCard, resolveMarker } from "./components";
import { GameDataIndex } from "./data/gamedata";
import type { GameData } from "./data/types";
import { MAGIC_RING, RARE_SWORD_ADVANCED, RARE_SWORD_OPEN, RARE_SWORD_SIMPLE, RARE_VEST } from "./item/fixtures";
import { parseItem } from "./item/parse";
import mini from "./testdata/mini-game-data.json";

const index = new GameDataIndex(mini as GameData);
const report = (text: string) => analyzeItem(parseItem(text), index);

describe("itemCard", () => {
  it("has the name, rarity, main stat and mods with tier and roll", () => {
    const c = itemCard(report(RARE_SWORD_SIMPLE));
    expect(c).toMatchObject({ type: "item", name: "Morbid Saw", base: "Rippled Longsword", rarity: "Rare" });
    expect(c.main[0]).toMatch(/DPS$/);
    const phys = c.mods.find((m) => m.text === "67% increased Physical Damage")!;
    expect(phys).toMatchObject({ tier: 6, tierCount: 8, roll: 11 });
    expect(c.sub).toContain("ilvl 34");
  });

  it("puts the best-tiered mods first and shows a few by default", () => {
    const c = itemCard(report(RARE_SWORD_ADVANCED));
    const tiers = c.mods.filter((m) => m.tier !== undefined).map((m) => m.tier! / m.tierCount!);
    expect(tiers).toEqual([...tiers].sort((a, b) => a - b));
    expect(c.top).toBeLessThanOrEqual(c.mods.length);
    expect(c.mods.at(-1)?.text).toMatch(/Unrevealed/);
  });

  it("includes the best upgrade only when asked", () => {
    const changeable = RARE_SWORD_OPEN;
    expect(itemCard(report(changeable)).best).toBeUndefined();
    expect(itemCard(report(changeable), { withBest: true }).best).toMatchObject({ metric: "DPS" });
  });

  it("stays small", () => {
    expect(JSON.stringify(itemCard(report(RARE_SWORD_ADVANCED))).length).toBeLessThan(1500);
  });
});

describe("compareItems", () => {
  const cols = { a: "This", b: "Worn" };

  it("compares two weapons by DPS with the difference", () => {
    const c = compareItems(report(RARE_SWORD_ADVANCED), report(RARE_SWORD_SIMPLE), cols);
    const dps = c.rows.find((r) => r.label === "DPS")!;
    expect(dps.diff).toBeCloseTo(dps.a - dps.b, 1);
    expect(dps.good).toBe(dps.diff > 0);
    expect(dps.pct).toBeDefined();
    expect(c.rows.length).toBeLessThanOrEqual(8);
  });

  it("compares defences, and a zero value does not divide", () => {
    const vest = report(RARE_VEST);
    const bare = { ...vest, defence: { ...vest.defence!, modeled: { ...vest.defence!.modeled, evasion: 0 } } };
    const c = compareItems(vest, bare, cols);
    const ev = c.rows.find((r) => r.label === "Evasion")!;
    expect(ev).toMatchObject({ a: 98, b: 0, diff: 98, good: true });
    expect(ev.pct).toBeUndefined();
    const reverse = compareItems(bare, vest, cols).rows.find((r) => r.label === "Evasion")!;
    expect(reverse).toMatchObject({ diff: -98, good: false, pct: -100 });
  });

  it("skips weapon and defence rows against an item that has none", () => {
    const c = compareItems(report(RARE_VEST), report(MAGIC_RING), cols);
    expect(c.rows.find((r) => r.label === "Evasion")).toBeUndefined();
  });

  it("sums mod stats per stat, including implicits, and says nothing about unclear directions", () => {
    const c = compareItems(report(MAGIC_RING), report(RARE_SWORD_SIMPLE), cols);
    const flat = c.rows.find((r) => /physical damage to attacks/i.test(r.label))!;
    // implicit 1-4 (avg 2.5) + explicit 2-3 (avg 2.5)
    expect(flat.a).toBe(5);
    expect(flat.b).toBe(0);
    const dex = c.rows.find((r) => /dexterity/i.test(r.label))!;
    expect(dex).toMatchObject({ a: 8, b: 11, diff: -3, good: false });
  });

  it("leaves equal rows out and never exceeds eight rows", () => {
    const same = compareItems(report(RARE_SWORD_SIMPLE), report(RARE_SWORD_SIMPLE), cols);
    expect(same.rows).toEqual([]);
    const many = compareItems(report(RARE_SWORD_ADVANCED), report(MAGIC_RING), cols);
    expect(many.rows.length).toBeLessThanOrEqual(8);
  });

  it("gives facts text matching the rows", () => {
    const c = compareItems(report(RARE_SWORD_ADVANCED), report(RARE_SWORD_SIMPLE), { a: "This", b: "Worn", slot: "Weapon (set 1)" });
    const text = compareFacts(c);
    expect(text).toContain("Weapon (set 1)");
    expect(text).toContain(`DPS: ${c.rows.find((r) => r.label === "DPS")!.a}`);
  });
});

describe("resolveMarker", () => {
  const items = { hovered: report(RARE_SWORD_ADVANCED), weapon1: report(RARE_SWORD_SIMPLE) } as Record<string, ReturnType<typeof report>>;
  const lookup = (ref: string) => (items[ref] ? { report: items[ref]!, label: ref === "weapon1" ? "Weapon (set 1)" : "This" } : undefined);

  it("resolves item and compare, with 'This' and 'Worn' columns", () => {
    expect(resolveMarker("item", ["hovered"], lookup)?.type).toBe("item");
    const c = resolveMarker("compare", ["hovered", "weapon1"], lookup);
    expect(c).toMatchObject({ type: "compare", a: { col: "This" }, b: { col: "Worn" } });
  });

  it("drops unknown names, unknown refs and wrong argument counts, saying why", () => {
    const why: string[] = [];
    for (const [n, a] of [["chart", ["x"]], ["item", ["ring9"]], ["compare", ["hovered"]], ["item", []]] as const) {
      expect(resolveMarker(n, [...a], lookup, (w) => why.push(w))).toBeUndefined();
    }
    expect(why).toHaveLength(4);
  });
});
