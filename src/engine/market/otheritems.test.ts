import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { analyzeItem } from "../analyze";
import { looksLikeGem, parseGem } from "../gem/parse";
import { GameDataIndex } from "../data/gamedata";
import { parseItem } from "../item/parse";
import { base } from "./fixtures";
import { below } from "./otheritems";
import { gemPriceCheck, priceCheck, priceHeadline, type PriceCheck } from "./pricecheck";
import { PRICE_DATA, PRICE_MAGIC, PRICE_NORMAL, priceIndex } from "./pricefixtures";
import type { MarketCardData } from "./types";

// The example items of scripts/examples: most are constructed, as scripts/examples/index.json says.
const example = (name: string): string => readFileSync(fileURLToPath(new URL(`../../../scripts/examples/${name}.txt`, import.meta.url)), "utf8");
const check = (text: string): PriceCheck => (looksLikeGem(text) ? gemPriceCheck(parseGem(text), "9.9.9.9") : priceCheck(analyzeItem(parseItem(text), priceIndex)));
const card = (text: string): MarketCardData => {
  const r = check(text);
  if (!("card" in r)) throw new Error(JSON.stringify(r));
  return r.card;
};

describe("below", () => {
  it("is a little under the roll, never zero", () => {
    expect(below(36, 0.9)).toBe(32);
    expect(below(8, 0.9)).toBe(7);
    expect(below(1, 0.9)).toBe(1);
    expect(below(0.5, 0.9)).toBe(0.4);
  });
});

describe("a magic item", () => {
  it("is searched by its base type, with the affix names left out, and its own modifiers", () => {
    const c = card(example("magic-flask"));
    expect(c.name).toBe("Undiluted Ultimate Life Flask of the Apprentice");
    expect(c.trade).toEqual({ type: "Ultimate Life Flask", category: "flask.life", rarity: "magic", fromText: true });
    expect(c.base).toEqual({ label: "Ultimate Life Flask", from: "this item" });
    // The second line is "16% reduced Charges per use": the site's wording with the sign flipped, so a maximum of -14.
    expect(c.rows.map((r) => [r.text, r.min, r.need])).toEqual([
      ["#% increased Recovery rate", 43, "must"],
      ["#% increased Charges per use", -14, "must"],
    ]);
    expect(c.rows[0]).toMatchObject({ current: 48, lowerMin: 33 });
    expect(c.rows[1]).toMatchObject({ negative: true, current: -16, lowerMin: -11, copiedText: "#% reduced Charges per use" });
  });

  it("takes only the modifiers under a Prefix or Suffix header, never a built-in property", () => {
    const charm = card(example("magic-charm2"));
    expect(charm.rows.map((r) => r.text)).toEqual(["#% increased Duration", "#% increased Charges per use"]);
    expect(JSON.stringify(charm)).not.toMatch(/Fire Resistance|Fire damage/);
    expect(card(example("magic-charm1")).rows.map((r) => r.text)).toEqual(["Also grants # Guard", "Gains # Charges per Second"]);
    expect(JSON.stringify(card(example("magic-charm3")))).not.toMatch(/Stunned/);
    // The same without the advanced copy's headers: what is above the requirements is still not a modifier.
    const simple = example("magic-charm2").replace(/^\{.*\}\n/gm, "");
    expect(card(simple).rows.map((r) => r.text)).toEqual(["#% increased Duration", "#% increased Charges per use"]);
  });

  it("does not take what a flask prints about its use for modifiers", () => {
    const c = card(example("magic-flask"));
    expect(JSON.stringify(c)).not.toMatch(/Recovers|Consumes|Currently has/);
    expect(c.leftOut).toBeUndefined();
    expect(c.twoNumber).toBeUndefined();
  });

  it("works for a jewel, a charm and a piece of armour", () => {
    expect(card(example("magic-jewel")).trade).toMatchObject({ type: "Sapphire", category: "jewel", rarity: "magic" });
    expect(card(example("magic-charm2")).trade).toMatchObject({ type: "Ruby Charm", category: "flask.charm", rarity: "magic" });
    expect(card(example("magic-life-flask")).trade).toMatchObject({ type: "Gargantuan Life Flask" });
    expect(card(example("magic-mana-flask")).trade).toMatchObject({ type: "Transcendent Mana Flask", category: "flask.mana" });
    expect(card(PRICE_MAGIC).trade).toMatchObject({ type: "Iron Hat", category: "armour.helmet", rarity: "magic" });
  });

  it("has a headline and 'No results?' lines that lower and then drop the less important modifier", () => {
    const c = card(example("magic-flask"));
    expect(priceHeadline(c)).toBe('Search "Ultimate Life Flask" with increased Recovery rate and increased Charges per use.');
    expect(c.loosen).toEqual(['Relax "#% increased Charges per use" to -11', 'Drop "#% increased Charges per use"']);
  });

  it("puts the more important modifier first", () => {
    const c = card(PRICE_MAGIC.replace("+75 to maximum Life", "+30 to Accuracy Rating\n+75 to maximum Life"));
    expect(c.rows.map((r) => r.text)).toEqual(["+# to maximum Life", "+# to Accuracy Rating"]);
  });

  it("with a corrupted item, says to allow uncorrupted ones", () => {
    const c = card(`${example("magic-jewel")}\n--------\nCorrupted`);
    expect(c.corrupted).toBe(true);
    expect(c.loosen).toContain("Allow uncorrupted items");
  });
});

describe("a normal item", () => {
  it("is its base type, with item level, quality and sockets where it has them", () => {
    const c = card(example("normal-base"));
    expect(c.trade).toMatchObject({ type: "Leather Vest", category: "armour.chest", rarity: "normal", ilvl: 82, quality: 20, runeSockets: 2 });
    expect(c.facts).toEqual(["Item level 82", "Quality 20%", "2 rune sockets"]);
    expect(c.rows).toEqual([]);
    expect(priceHeadline(c)).toBe('Search "Leather Vest".');
  });

  it("has no quality or sockets filter when it has none", () => {
    const c = card(PRICE_NORMAL);
    expect(c.trade).toEqual({ type: "Iron Hat", category: "armour.helmet", rarity: "normal", relax: ["ilvl", "quality", "runeSockets"] });
  });
});

describe("a gem", () => {
  it("is searched by name with its level, quality and sockets", () => {
    const c = card(example("gem-skill"));
    expect(c.trade).toMatchObject({ type: "Herald of Blood", category: "gem.activegem", gemLevel: 13, quality: 5, gemSockets: 3 });
    expect(c.facts).toEqual(["Level 13", "Quality 5%", "3 support sockets"]);
  });

  it("knows a support gem", () => {
    expect(card(example("gem-support")).trade).toMatchObject({ type: "Efficiency II", category: "gem.supportgem", gemLevel: 1 });
  });
});

describe("waystones, tablets and other kinds the game data has no bases for", () => {
  it("a waystone is its tier, with the best modifiers matched on their text", () => {
    const c = card(example("waystone"));
    expect(c.trade).toMatchObject({ category: "map.waystone", tier: 15, rarity: "nonunique", relax: ["mods"] });
    expect(c.trade!.type).toBeUndefined();
    expect(c.rows.filter((r) => r.need === "must")).toHaveLength(2);
    expect(c.facts).toContain("Waystone tier 15");
  });

  it("a tablet is its base type and modifiers", () => {
    expect(card(example("tablet")).trade).toMatchObject({ type: "Breach Precursor Tablet", category: "map.tablet" });
  });

  it("a rare jewel is its colour and its best two modifiers, the rest wait", () => {
    const c = card(example("rare-jewel"));
    expect(c.trade).toMatchObject({ type: "Ruby", category: "jewel", rarity: "nonunique" });
    expect(c.rows.map((r) => r.need)).toEqual(["must", "must", "nice", "nice"]);
  });
});

describe("stackables the exchange may not list", () => {
  it("get a by-name card as the fallback", () => {
    const r = check(example("rune"));
    expect(r).toMatchObject({ currency: { name: "Greater Desert Rune", amount: 2 }, fallback: { trade: { type: "Greater Desert Rune", category: "currency.rune", amount: 2 } } });
    expect(check(example("soul-core"))).toMatchObject({ fallback: { trade: { category: "currency.soulcore", amount: 1 } } });
  });
});

describe("what can never be listed", () => {
  it("is said in one sentence about the item", () => {
    expect(check(example("bound-quest"))).toEqual({ message: "Sun Fragment is a quest item, so it can't be traded." });
    expect(check(example("magic-jewel").replace("Item Level: 72", "Item Level: 72\n--------\nBound to your account"))).toMatchObject({ message: expect.stringMatching(/Dazzling Sapphire of Recovery is bound to a character or an account/) });
  });
});

describe("a rare with no modifier in the top half of its tiers", () => {
  const ringIndex = new GameDataIndex({ ...PRICE_DATA, bases: [...PRICE_DATA.bases, base("Iron Ring", "Ring", ["armour", "ring", "default"], 1)] });
  const ring = (mods: string[]): MarketCardData => {
    const r = priceCheck(analyzeItem(parseItem(["Item Class: Rings", "Rarity: Rare", "Doom Loop", "Iron Ring", "--------", "Item Level: 45", "--------", ...mods].join("\n")), ringIndex));
    if (!("card" in r)) throw new Error(JSON.stringify(r));
    return r.card;
  };

  it("with no DPS or defence to compare on, starts from its best one or two anyway, and says so", () => {
    const c = ring(["+12 to maximum Life", "+6% to Fire Resistance", "+7% to Cold Resistance"]);
    expect(c.rows.filter((r) => r.need === "must").map((r) => r.text)).toEqual(["+# to maximum Life", "+#% to Fire Resistance"]);
    expect(c.leftOut?.join(" ")).not.toMatch(/Life.*low tier/);
    expect(c.leftOut?.join(" ")).toMatch(/Cold Resistance.*low tier/);
    expect(c.notes.join(" ")).toMatch(/starts from its best ones/);
    // The total of the resistances is there for the search to use when the site lists one.
    expect(c.pseudo).toMatchObject({ text: "total Elemental Resistance" });
  });

  it("is unchanged when a modifier is in the top half", () => {
    const c = ring(["+85 to maximum Life", "+6% to Fire Resistance"]);
    expect(c.rows.map((r) => r.text)).toEqual(["+# to maximum Life"]);
    expect(c.notes.join(" ")).not.toMatch(/starts from its best ones/);
  });

  it("is not applied to a weapon, which has its DPS", () => {
    const c = card("Item Class: Bows\nRarity: Rare\nGale Song\nShort Bow\n--------\nPhysical Damage: 10-20\nAttacks per Second: 1.50\n--------\nItem Level: 70\n--------\n+12 to maximum Life");
    expect(c.rows).toEqual([]);
    expect(c.metrics?.dps).toBeGreaterThan(0);
  });
});

describe("an item's elemental damage", () => {
  const bow = (damage: string): string => `Item Class: Bows\nRarity: Rare\nGale Song\nShort Bow\n--------\nPhysical Damage: 40-82\n${damage}\nCritical Hit Chance: 5.00%\nAttacks per Second: 1.50\n--------\nItem Level: 70\n--------\n+12 to maximum Life`;
  const metrics = (damage: string) => card(bow(damage)).metrics;
  it("is read from the Fire, Cold, Lightning and Chaos Damage lines as well as Elemental Damage", () => {
    expect(metrics("Elemental Damage: 7-8 (cold)")).toMatchObject({ pdps: 91.5, edps: 11.3 });
    expect(metrics("Cold Damage: 7-8 (cold)")).toMatchObject({ pdps: 91.5, edps: 11.3 });
    expect(metrics("Fire Damage: 7-8 (fire)")).toMatchObject({ edps: 11.3 });
    expect(metrics("Lightning Damage: 1-14 (lightning)")).toMatchObject({ edps: 11.3 });
    expect(metrics("Fire Damage: 7-8 (fire)\nCold Damage: 7-8 (cold)")).toMatchObject({ edps: 22.5 });
  });
  it("counts chaos damage in the DPS but not as elemental", () => {
    expect(metrics("Chaos Damage: 7-8 (chaos)")).toMatchObject({ dps: 102.8, pdps: 91.5, edps: 0 });
  });
  it("is zero when there is none", () => {
    expect(metrics("Quality: +0%")).toMatchObject({ dps: 91.5, edps: 0 });
  });
  it("shows up in the facts line", () => {
    expect(card(bow("Cold Damage: 7-8 (cold)")).facts?.[0]).toBe("102.8 DPS (physical 91.5 and elemental 11.3), 1.5 attacks per second (as shown on the item)");
  });
});
