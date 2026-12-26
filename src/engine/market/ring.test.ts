import { describe, expect, it } from "vitest";
import { analyzeItem } from "../analyze";
import { GameDataIndex } from "../data/gamedata";
import type { GameData } from "../data/types";
import { parseItem } from "../item/parse";
import { planSearches, StatIndex } from "../trade/query";
import { STATS } from "../trade/fixtures";
import { base, ladder } from "./fixtures";
import { priceCheck, totalElementalResistance } from "./pricecheck";
import type { MarketCardData } from "./types";

// A made-up ring with the mods of a real report: an implicit and an explicit all-resistance line, a desecrated lightning resistance, flat cold damage to attacks,
// mana and mana regeneration. The game here is invented (the ladders are easy to read); the stat list is the trade fixtures'.
const ring: GameData = {
  gameVersion: "9.9.9.9",
  source: "test",
  builtAt: "2026-01-01",
  implicits: {},
  bases: [base("Opal Band", "Ring", ["ring", "default"], 1)],
  mods: [
    ...ladder("AllRes", "suffix", (lo) => `+(${lo}-${lo + 2})% to all Elemental Resistances`, [[1, 4], [20, 7], [40, 10], [60, 13]], [["ring", 1]]),
    // The desecrated line is an ordinary tier of lightning resistance (as "of the Tempest" is in the real data), not a separate desecrated modifier.
    ...ladder("LightRes", "suffix", (lo) => `+(${lo}-${lo + 4})% to Lightning Resistance`, [[1, 6], [20, 11], [40, 16], [60, 26]], [["ring", 1]]),
    ...ladder("ColdAtk", "prefix", (lo) => `Adds (${lo}-${lo + 4}) to (${lo + 8}-${lo + 12}) Cold damage to Attacks`, [[1, 3], [20, 8], [40, 13], [60, 18]], [["ring", 1]]),
    ...ladder("Mana", "prefix", (lo) => `+(${lo}-${lo + 9}) to maximum Mana`, [[1, 20], [20, 40], [40, 60], [60, 80]], [["ring", 1]]),
    ...ladder("ManaRegen", "suffix", (lo) => `(${lo}-${lo + 2})% increased Mana Regeneration Rate`, [[1, 9]], [["ring", 1]]),
    ...ladder("ColdPct", "prefix", (lo) => `(${lo}-${lo + 2})% increased Cold Damage`, [[1, 8]], [["ring", 1]]),
  ],
};
const index = new GameDataIndex(ring);

const RING = `Item Class: Rings
Rarity: Rare
Test Band
Opal Band
--------
Item Level: 76
--------
{ Implicit Modifier — Elemental, Resistance }
+9(7-10)% to all Elemental Resistances (implicit)
--------
{ Prefix Modifier "Flaring" (Tier: 2) — Damage, Elemental, Cold, Attack }
Adds 15(13-17) to 24(21-25) Cold damage to Attacks
{ Prefix Modifier "Mindful" (Tier: 4) — Mana }
+86(80-89) to maximum Mana
{ Prefix Modifier "Frosted" (Tier: 1) — Damage, Elemental, Cold }
9(8-10)% increased Cold Damage
{ Suffix Modifier "of Recovery" (Tier: 1) — Mana }
10(9-11)% increased Mana Regeneration Rate
{ Suffix Modifier "of Resistance" (Tier: 4) — Elemental, Resistance }
+14(13-15)% to all Elemental Resistances
{ Desecrated Suffix Modifier "of the Tempest" (Tier: 4) — Elemental, Lightning, Resistance }
+28(26-30)% to Lightning Resistance`;

const card = (): MarketCardData => {
  const r = priceCheck(analyzeItem(parseItem(RING), index));
  if (!("card" in r)) throw new Error(JSON.stringify(r));
  return r.card;
};

describe("a ring with resistances in several places", () => {
  it("counts the implicit, the explicit and the desecrated line in one total", () => {
    // 9 and 14 are "all Elemental": three each; the lightning line is one.
    expect(totalElementalResistance(parseItem(RING).mods)).toBe(9 * 3 + 14 * 3 + 28);
  });

  it("finds the desecrated line's tier in the ordinary ladder", () => {
    const r = analyzeItem(parseItem(RING), index);
    const d = r.mods.find((m) => m.mod.kind === "desecrated");
    expect(d?.match?.tier).toBe(1);
  });

  it("searches the resistance total at 90% of the item's own, then flat damage to attacks, ahead of mana", () => {
    const c = card();
    expect(c.rows.map((r) => [r.text, r.min, r.need, r.pseudo === true])).toEqual([
      ["total Elemental Resistance", 87, "must", true],
      ["Adds # to # Cold damage to Attacks", 17, "must", false],
      ["#% increased Cold Damage", 8, "must", false],
      ["+# to maximum Mana", 80, "must", false],
    ]);
    expect(c.rows[0]).toMatchObject({ current: 97, range: [87, 97], lowerMin: 77 });
    expect(c.leftOut).toEqual(["#% increased Mana Regeneration Rate (filler)"]);
    expect(c.leftOut!.join()).not.toMatch(/Resistance/);
    expect(c.notes.join(" ")).toMatch(/one total \(97% elemental/);
  });

  it("builds the query: the pseudo total and the flat damage stat, non-unique rings, one seller each", () => {
    const steps = planSearches(card(), false, new StatIndex(STATS));
    if (!Array.isArray(steps)) throw new Error(steps.reason);
    const q = steps[0]!.query as { query: { stats: Array<{ filters: Array<{ id: string; value: { min: number } }> }>; filters: { type_filters: { filters: { category: { option: string }; rarity: { option: string } } } } } };
    expect(q.query.stats[0]!.filters).toEqual([
      { id: "pseudo.pseudo_total_elemental_resistance", value: { min: 87 } },
      { id: "explicit.stat_cold_attacks", value: { min: 17 } },
      { id: "explicit.stat_mana", value: { min: 80 } },
    ]);
    expect(q.query.filters.type_filters.filters).toEqual({ category: { option: "accessory.ring" }, rarity: { option: "nonunique" } });
  });

  it("matches a desecrated line on the site's desecrated stat, not the explicit one", () => {
    const stats = new StatIndex(STATS);
    expect(stats.idsFor("+#% to Lightning Resistance", "accessory.ring", "desecrated")).toEqual(["desecrated.stat_lightning"]);
    expect(stats.idsFor("+#% to Lightning Resistance", "accessory.ring")).toEqual([]);
    expect(stats.idsFor("+#% to Lightning Resistance", "accessory.ring", "fractured")).toEqual([]);
  });

  it("says so, and which filters, when the search finds a glut at the floor", async () => {
    const { PriceService } = await import("../trade/service");
    const listings = Array.from({ length: 10 }, (_, i) => ({ id: `l${i}`, price: { amount: 1, currency: "chaos" } }));
    const api = {
      stats: async () => STATS,
      begin: () => ({ search: async () => ({ id: "q", total: 10000, result: listings.map((l) => l.id) }), fetch: async () => listings }),
    };
    const svc = new PriceService({ api, enabled: () => true, league: async () => "Test", exaltedPer: async (c) => ({ "Chaos Orb": 0.5 })[c] });
    const o = await svc.check(card());
    expect(o.kind).toBe("estimate");
    if (o.kind !== "estimate") return;
    expect(o.headline).toBe("Similar ones are listed from 0.5 Exalted, and it may not sell.");
    expect(o.detail).toBe("over 10,000 similar rings with 87%+ total elemental resistance, 17+ average added cold damage to attacks and 80+ maximum mana are listed, the cheapest at 0.5 Exalted. Rolls and modifiers these filters don't cover can be worth more.");
  });

});
