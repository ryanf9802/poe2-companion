import { describe, expect, it } from "vitest";
import { analyzeItem } from "../analyze";
import { parseItem } from "../item/parse";
import { priceCheck, priceHeadline, type PriceCheck } from "./pricecheck";
import { PRICE_BOW, PRICE_CURRENCY, PRICE_GEM, PRICE_HELM, PRICE_MAGIC, PRICE_NORMAL, PRICE_UNIQUE, priceIndex } from "./pricefixtures";
import type { MarketCardData } from "./types";

const check = (text: string): PriceCheck => priceCheck(analyzeItem(parseItem(text), priceIndex));
const card = (text: string): MarketCardData => {
  const r = check(text);
  if (!("card" in r)) throw new Error(JSON.stringify(r));
  return r.card;
};

describe("price check of a rare", () => {
  const c = card(PRICE_HELM);

  it("starts with two filters, then lists the rest under 'add', five at most", () => {
    expect(c.rows.map((r) => [r.text, r.need])).toEqual([
      ["+# to maximum Life", "must"],
      ["+#% to Fire Resistance", "must"],
      ["+#% to Cold Resistance", "nice"],
    ]);
  });

  it("asks for the lower bound of the tier the item rolled in, never above its own roll", () => {
    // life 75 is in 70-79; fire 37 in 35-39; cold 27 in 25-29
    expect(c.rows.map((r) => [r.min, r.current])).toEqual([[70, 75], [35, 37], [25, 27]]);
    for (const r of c.rows) expect(r.min).toBeLessThanOrEqual(r.current!);
    expect(c.rows[0]).toMatchObject({ basis: "item", tier: 2, tierCount: 5, range: [70, 79] });
  });

  it("leaves out low tiers and filler, and says so", () => {
    expect(c.leftOut).toEqual(["+#% to Lightning Resistance (T4 of 4, low tier)", "+# to Accuracy Rating (filler)"]);
  });

  it("handles resistances together: one starts the search, a total covers all of them, and its wording is not claimed", () => {
    expect(c.rows.filter((r) => /Resistance/.test(r.text))).toHaveLength(2);
    expect(c.pseudo).toEqual({ text: "total Elemental Resistance", min: 60 });
  });

  it("says what to loosen first, without going below the next tier", () => {
    expect(c.loosen).toEqual(['Lower "+#% to Fire Resistance" to 25', 'Drop "+#% to Fire Resistance"']);
  });

  it("shows the item's defences and names the base", () => {
    expect(c.base).toEqual({ label: "Iron Hat", from: "this item" });
  });

  it("puts everything on the card and stays small", () => {
    expect(JSON.stringify(c).length).toBeLessThan(2500);
    expect(priceHeadline(c)).toBe("Start with maximum Life and Fire Resistance.");
  });

  it("notes a corrupted item, and offers to include uncorrupted ones when nothing is found", () => {
    const k = card(`${PRICE_HELM}\n--------\nCorrupted`);
    expect(k.notes.join(" ")).toMatch(/corrupted filter/);
    expect(k.loosen).toContain("Allow uncorrupted items");
  });
});

describe("price check of a weapon", () => {
  const c = card(PRICE_BOW);

  it("shows the DPS from the calculator, and names the two-number roll instead of dropping it", () => {
    expect(c.facts?.[0]).toMatch(/^\d+(\.\d)? DPS \(all physical\), 1 attacks per second$/);
    expect(c.twoNumber).toEqual(["Adds 6 to 12 Physical Damage (T1 of 1)"]);
  });

  it("filters on the single-number damage mods", () => {
    expect(c.rows.map((r) => r.text)).toEqual(["#% increased Physical Damage", "#% increased Attack Speed"]);
    expect(c.rows.map((r) => r.min)).toEqual([50, 10]);
  });
});

describe("price check of a unique", () => {
  const c = card(PRICE_UNIQUE);

  it("searches by name, with only the rolls that are well up their range", () => {
    expect(c.searchName).toBe("Bramblejack");
    // evasion 20 of 15-25 is half way, movement 10 of 5-15 is half way; fire res 11 of 10-50 is near the bottom
    expect(c.rows.map((r) => r.text).sort()).toEqual(["#% increased Movement Speed", "+# to Evasion Rating"]);
    expect(c.leftOut?.join(" ")).toMatch(/Fire Resistance.*rolled 11 of 10\u201350/);
  });

  it("asks for halfway between the bottom of the range and the roll, rounded down", () => {
    const move = c.rows.find((r) => /Movement/.test(r.text))!;
    expect(move).toMatchObject({ min: 7, current: 10, range: [5, 15] });
    expect(c.twoNumber).toEqual(["Adds 3 to 5 Fire Damage"]);
  });

  it("without ranges (a plain copy) it is the name alone, and says how to get more", () => {
    const plain = card(PRICE_UNIQUE.replace(/\(\d+-\d+\)/g, "").replace(/\{ Unique Modifier \}\n/g, ""));
    expect(plain.rows).toEqual([]);
    expect(plain.notes.join(" ")).toMatch(/Ctrl\+Alt\+C/);
  });
});

describe("what can't be price checked this way", () => {
  it("gives a short plain answer for each", () => {
    expect(check(PRICE_MAGIC)).toMatchObject({ message: expect.stringMatching(/magic item/i) });
    expect(check(PRICE_NORMAL)).toMatchObject({ message: expect.stringMatching(/normal item/i) });
    expect(check("Unidentified")).toMatchObject({ message: expect.any(String) });
    expect(check(PRICE_GEM)).toMatchObject({ message: expect.stringMatching(/Gems/) });
  });

  it("hands currency to the exchange, with the stack", () => {
    expect(check(PRICE_CURRENCY)).toEqual({ currency: { name: "Divine Orb", amount: 3 } });
  });

  it("says plainly when the base isn't in the data", () => {
    const r = check(PRICE_HELM.replace("Iron Hat", "Mystery Hat").replace("Item Class: Helmets", "Item Class: Helmets"));
    expect(r).toMatchObject({ message: expect.stringMatching(/isn't in the game data/) });
  });
});
