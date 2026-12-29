import { describe, expect, it } from "vitest";
import { analyzeItem } from "../analyze";
import { parseItem } from "../item/parse";
import { isPriceQuestion, priceAnswer, priceCheck, priceHeadline, priceTargets, withoutValueJudgements, type PriceCheck } from "./pricecheck";
import { PRICE_BOW, PRICE_CURRENCY, PRICE_GEM, PRICE_HELM, PRICE_MAGIC, PRICE_NORMAL, PRICE_QUEST, PRICE_UNIQUE, priceIndex } from "./pricefixtures";
import type { MarketCardData } from "./types";

const check = (text: string): PriceCheck => priceCheck(analyzeItem(parseItem(text), priceIndex));
const card = (text: string): MarketCardData => {
  const r = check(text);
  if (!("card" in r)) throw new Error(JSON.stringify(r));
  return r.card;
};

describe("price check of a rare", () => {
  const c = card(PRICE_HELM);

  it("starts with as much of the item as can be searched at once, up to four filters", () => {
    expect(c.rows.map((r) => [r.text, r.need])).toEqual([
      ["total maximum Life", "must"],
      ["+#% to Fire Resistance", "must"],
      ["+#% to Cold Resistance", "must"],
    ]);
  });

  it("asks for the lower bound of the tier the item rolled in, never above its own roll", () => {
    // life 75 is in 70-79; fire 37 in 35-39; cold 27 in 25-29
    expect(c.rows.map((r) => [r.min, r.current])).toEqual([[67, 75], [35, 37], [25, 27]]);
    for (const r of c.rows) expect(r.min).toBeLessThanOrEqual(r.current!);
    expect(c.rows[0]).toMatchObject({ basis: "item", pseudo: true, range: [67, 75] });
  });

  it("leaves out low tiers and filler, and says so", () => {
    expect(c.leftOut).toEqual(["+#% to Lightning Resistance (T4 of 4, low tier)", "+# to Accuracy Rating (filler)"]);
  });

  it("handles resistances together: one starts the search, a total covers all of them, and its wording is not claimed", () => {
    expect(c.rows.filter((r) => /Resistance/.test(r.text))).toHaveLength(2);
    expect(c.pseudo).toEqual({ text: "total Elemental Resistance", min: 60 });
  });

  it("says what to loosen first, without going below the next tier", () => {
    expect(c.loosen).toEqual(['Lower "+#% to Cold Resistance" to 15', 'Drop "+#% to Cold Resistance"']);
  });

  it("shows the item's defences and names the base", () => {
    expect(c.base).toEqual({ label: "Iron Hat", from: "this item" });
  });

  it("puts everything on the card and stays small", () => {
    expect(JSON.stringify(c).length).toBeLessThan(2500);
    expect(priceHeadline(c)).toBe("Start with maximum Life, Fire Resistance and Cold Resistance.");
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

  it("marks a unique whose every variable roll is low, and no other", () => {
    const low = PRICE_UNIQUE.replace("+20(15-25)", "+16(15-25)").replace("10(5-15)%", "6(5-15)%").replace("{ Unique Modifier }\nAdds 3 to 5 Fire Damage\n", "");
    expect(card(low)).toMatchObject({ rows: [], lowRolls: true });
    expect(c.lowRolls).toBeUndefined();
  });

  it("without ranges (a plain copy) it is the name alone, and says how to get more", () => {
    const plain = card(PRICE_UNIQUE.replace(/\(\d+-\d+\)/g, "").replace(/\{ Unique Modifier \}\n/g, ""));
    expect(plain.rows).toEqual([]);
    expect(plain.notes.join(" ")).toMatch(/This copy showed no roll ranges, so only the name is searched\./);
  });
});

describe("what can't be price checked this way", () => {
  it("gives a short plain answer for each", () => {
    expect(check(PRICE_QUEST)).toMatchObject({ message: "Sun Fragment is a quest item, so it can't be traded." });
    expect(check(PRICE_HELM.replace("--------\nItem Level: 70", "--------\nItem Level: 70\n--------\nUnidentified"))).toMatchObject({ message: expect.stringMatching(/Doom Crown is unidentified/) });
    expect(check("Unidentified")).toMatchObject({ message: expect.any(String) });
    expect(check(PRICE_GEM)).toMatchObject({ message: expect.stringMatching(/Gems/) });
  });

  it("hands currency to the exchange, with the stack", () => {
    expect(check(PRICE_CURRENCY)).toMatchObject({ currency: { name: "Divine Orb", amount: 3 } });
    // Not on the exchange, it is searched by name (decision 0027).
    expect(check(PRICE_CURRENCY)).toMatchObject({ fallback: { trade: { type: "Divine Orb", amount: 3 } } });
  });

  it("searches a rare whose base isn't in the data by its base type, with its modifiers read from the text", () => {
    const c = card(PRICE_HELM.replace("Iron Hat", "Mystery Hat"));
    expect(c.trade).toMatchObject({ type: "Mystery Hat", category: "armour.helmet", rarity: "nonunique", fromText: true });
    expect(c.rows[0]).toMatchObject({ text: "+# to maximum Life", min: 67 });
  });

  it("says plainly when it can't tell the kind of item", () => {
    expect(check(PRICE_HELM.replace("Iron Hat", "Mystery Hat").replace("Item Class: Helmets", "Item Class: Mysteries"))).toMatchObject({ message: expect.stringMatching(/isn't searched here yet/) });
  });
});

describe("isPriceQuestion: a typed price request, by its own words (the items taken out)", () => {
  it("accepts the ways a player asks for a price", () => {
    for (const q of [
      "price check", "pc", "price?", "price", "estimated cost?", "how much is this worth", "how much", "what's it worth", "worth?", "value?",
      "what's this worth", "how much should I sell it for", "what can I sell this for", "is this worth anything", "pricecheck", "p/c",
      // more of the same shapes
      "Price check?", "price check this", "PC!", "price this", "Whats this worth?", "what\u2019s this worth", "how much is this", "how much is it?",
      "how much does this cost", "what is it worth", "what's the price", "what's its value", "whats it worth?", "price check please", "please pc",
      "is it worth anything?", "how much can I get for this", "what could I get for it", "how much do I ask for it", "estimated price", "est value?",
      "how much are these worth", "pc this", "value", "cost?", "price check it", "what can i sell it for", "appraise this",
    ]) {
      expect(isPriceQuestion(q), q).toBe(true);
    }
  });

  it("sends every other question to the model", () => {
    for (const q of [
      "is it worth using?", "is this worth equipping", "worth upgrading to?", "is it worth it to craft on", "what's this worth to my build",
      "how much damage", "how much life", "how much more dps", "price check this and tell me if I should use it",
      // more of the same kind
      "is this better than mine", "how much dps is this", "what's this worth for my build", "price check and is it better than mine",
      "how much is this worth to me in dps", "what is a price check", "pc build", "", "   ", "?", "is this worth upgrading", "how much armour",
      "how much does this cost to craft", "what can I sell this for if I corrupt it", "worth it?", "is it worth crafting", "price of living",
      "how much should I invest", "should I sell this", "what's the best price check tool",
    ]) {
      expect(isPriceQuestion(q), q).toBe(false);
    }
  });
});

describe("priceTargets: which items a price request checks", () => {
  it("is every item the question holds, in order, each once", () => {
    expect(priceTargets(["item2", "item1"], "item3")).toEqual(["item2", "item1"]);
    expect(priceTargets(["item1", "item1", "item2"], undefined)).toEqual(["item1", "item2"]);
  });
  it("is the latest item of the thread when the question holds none, and nothing when there is none", () => {
    expect(priceTargets([], "item3")).toEqual(["item3"]);
    expect(priceTargets([], undefined)).toEqual([]);
  });
});

describe("priceAnswer", () => {
  it("is the headline and the card's marker, or a plain sentence, or the currency to look up", () => {
    const rare = priceAnswer(analyzeItem(parseItem(PRICE_HELM), priceIndex));
    expect(rare.text).toBe("**Start with maximum Life, Fire Resistance and Cold Resistance.**\n\n[[market:p1]]");
    expect(Object.keys(rare.components)).toEqual(["market:p1"]);
    expect(priceAnswer(analyzeItem(parseItem(PRICE_MAGIC), priceIndex)).text).toBe('**Search "Iron Hat" with maximum Life.**\n\n[[market:p1]]');
    expect(priceAnswer(analyzeItem(parseItem(PRICE_CURRENCY), priceIndex)).currency).toEqual({ name: "Divine Orb", amount: 3 });
  });

  it("says nothing about what an item is worth", () => {
    for (const t of [PRICE_MAGIC, PRICE_NORMAL, PRICE_GEM, PRICE_HELM, PRICE_BOW, PRICE_UNIQUE]) {
      const a = priceAnswer(analyzeItem(parseItem(t), priceIndex));
      const c = Object.values(a.components)[0];
      expect(`${a.text} ${JSON.stringify(c ?? {})}`).not.toMatch(/worth|cheap|expensive|price|value/i);
    }
  });
});

describe("withoutValueJudgements", () => {
  const fallback = "Start with maximum Life.";
  it("removes sentences that judge worth or say what moves the price, and keeps the rest", () => {
    const text = "**Low-value helm.**\n\n[[market:p1]]\n\n- Life is the stat that matters. It raises the resale value.\n- Accuracy is filler.\n- Not worth much, honestly; cold resistance is a low tier.";
    expect(withoutValueJudgements(text, fallback)).toBe("**Start with maximum Life.**\n\n[[market:p1]]\n\n- Life is the stat that matters.\n- Accuracy is filler.\n- cold resistance is a low tier.");
  });

  it("never leaves an empty answer, and leaves a clean one alone", () => {
    expect(withoutValueJudgements("**Vendor trash.**", fallback)).toBe("**Start with maximum Life.**");
    expect(withoutValueJudgements("**Cheap.**\n\n[[market:p1]]", fallback)).toBe("**Start with maximum Life.**\n\n[[market:p1]]");
    const clean = "**Life and fire resistance matter most.**\n\n[[market:p1]]\n\nIt is worth searching on both.";
    expect(withoutValueJudgements(clean, fallback)).toBe(clean);
  });
});

describe("withoutValueJudgements with a real estimate", () => {
  const fallback = "List it for about 3 Exalted.";
  const estimate = { numbers: ["3", "2", "6", "9"] };
  it("allows judgements backed by the estimate", () => {
    const text = "**List it for about 3 Exalted.**\n\nIt is cheap, so sell it for about 3 Exalted rather than keeping it.";
    expect(withoutValueJudgements(text, fallback, estimate)).toBe(text);
    expect(withoutValueJudgements(text, fallback)).not.toContain("cheap");
  });
  it("still removes a price that isn't the estimate's", () => {
    const out = withoutValueJudgements("**List it for about 3 Exalted.**\n\nThese usually sell for 40 Divine. Life is the key stat.", fallback, estimate);
    expect(out).toBe("**List it for about 3 Exalted.**\n\nLife is the key stat.");
  });
});

describe("withoutValueJudgements with a glut at the floor", () => {
  it("keeps the two sentences of the estimate", () => {
    const text = "**Worth 1 Exalted at most, and it may not sell.**\n\n1162 similar ones are listed, the cheapest at 1 Exalted, many for over a day.";
    expect(withoutValueJudgements(text, "Worth 1 Exalted at most, and it may not sell.", { numbers: ["1", "1162"] })).toBe(text);
  });
});

describe("the item's own numbers for the trade search", () => {
  it("come from the displayed lines, and the card's facts line shows the same ones", () => {
    const bow = card(PRICE_BOW.replace("Physical Damage: 10-20", "Physical Damage: 125-260 (augmented)\nAttacks per Second: 1.45 (augmented)"));
    expect(bow.metrics).toEqual({ dps: 279.1, pdps: 279.1, edps: 0 });
    expect(bow.facts).toEqual(["279.1 DPS (all physical), 1.45 attacks per second (as shown on the item)"]);
    const withElemental = card(PRICE_BOW.replace("Physical Damage: 10-20", "Physical Damage: 100-200 (augmented)\nElemental Damage: 10-20 (augmented), 30-50 (augmented)\nAttacks per Second: 1.5"));
    expect(withElemental.metrics).toEqual({ dps: 307.5, pdps: 225, edps: 82.5 });
    const helm = card(PRICE_HELM.replace("Armour: 100", "Armour: 190 (augmented)\nEvasion Rating: 170 (augmented)"));
    expect(helm.metrics).toEqual({ ar: 190, ev: 170 });
    expect(helm.facts).toEqual(["190 armour, 170 evasion (as shown on the item)"]);
  });

  it("fall back to the model only when a line is missing, and the facts line doesn't claim otherwise", () => {
    const bow = card(PRICE_BOW);
    expect(bow.metrics?.dps).toBeGreaterThan(0);
    expect(bow.facts?.[0]).not.toMatch(/as shown/);
  });
});

describe("a magic item's card carries the ceiling (decision 0027, amended)", () => {
  const card = (text: string): MarketCardData => {
    const r = priceCheck(analyzeItem(parseItem(text), priceIndex));
    if (!("card" in r)) throw new Error("no card");
    return r.card;
  };

  it("equipped magic gear: its displayed numbers, and a ceiling search; the base is a candidate only with a high item level and a top tier", () => {
    const withArmour = PRICE_MAGIC.replace("\n--------\n", "\n--------\nArmour: 100\n--------\n");
    const c = card(withArmour);
    expect(c.metrics).toMatchObject({ ar: expect.any(Number) });
    expect(c.trade).toMatchObject({ type: "Iron Hat", category: "armour.helmet", rarity: "magic", ceiling: { valuableBase: false } });
    expect(card(withArmour.replace(/Item Level: \d+/, "Item Level: 80")).trade?.ceiling).toBeDefined();
  });

  it("a rare, a normal item and unique are unchanged: no ceiling flag", () => {
    expect(card(PRICE_HELM).trade).toBeUndefined();
    expect(card(PRICE_NORMAL).trade?.ceiling).toBeUndefined();
  });
});
