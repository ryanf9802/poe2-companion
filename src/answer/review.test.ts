import { describe, expect, it } from "vitest";
import { analyzeItem } from "../engine/analyze";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameData } from "../engine/data/types";
import type { GameTablesFile } from "../engine/data/tables";
import { GameTables } from "../engine/data/tablesQuery";
import { GEARSET } from "../engine/loadout/fixtures";
import { parseItem } from "../engine/item/parse";
import mini from "../engine/testdata/mini-game-data.json";
import miniTables from "../engine/testdata/mini-game-tables.json";
import { areaFor, reviewFor, wantsReview, type ReviewItem } from "./review";
import { buildMessages, systemPromptFor } from "./prompt";
import { answer, withReviewLead, withReviewMarker } from "./pipeline";
import { ScriptedProvider } from "./providers/scripted";

const index = new GameDataIndex(mini as GameData);
const item = (i: number): ReviewItem => {
  const report = analyzeItem(parseItem(GEARSET[i]!), index);
  return { ref: `item${i + 1}`, name: report.item.name ?? report.item.baseType, report };
};
const all = GEARSET.map((_, i) => item(i));
const BUILD = "physical damage druid, Shaman ascendancy, bear skills (Rampage, Maul, Slam, Pounce, Ferocious Roar)";

describe("when a question is a gear review", () => {
  it("is when it holds four or more items from different slots", () => {
    expect(wantsReview({ held: all, thread: all, question: "this is my current gearset, just entered endgame, any glaring fixes?" })).toBe(true);
    expect(wantsReview({ held: [all[0]!, all[1]!, all[2]!, all[3]!], thread: all, question: "thoughts?" })).toBe(true);
    // Four charms are four items but one slot.
    expect(wantsReview({ held: [all[8]!, all[9]!, all[10]!], thread: [all[8]!, all[9]!, all[10]!], question: "which is best?" })).toBe(false);
    expect(wantsReview({ held: [all[1]!, all[2]!], thread: all.slice(0, 3), question: "is this better?" })).toBe(false);
  });

  it("is when the player asks for a review, or gives numbers from the sheet, with such a set already in the thread", () => {
    const q = (question: string) => wantsReview({ held: [], thread: all, question });
    expect(q("can you review my gear again")).toBe(true);
    expect(q("what should I upgrade first?")).toBe(true);
    expect(q("what about the increased skill speed and damage? my cold and fire resistance is around 25% my lightning is around 50")).toBe(true);
    expect(q("how many waypoints are in act 2")).toBe(false);
    expect(wantsReview({ held: [], thread: all.slice(0, 2), question: "review my gear" })).toBe(false);
  });
});

describe("the review the model gets", () => {
  const tables = new GameTables(miniTables as unknown as GameTablesFile);
  const first = reviewFor({ held: all, thread: all, question: "this is my current gearset, just entered endgame, any glaring fixes?", previous: [], build: BUILD, level: 62, index, tables })!;

  it("starts with the build and says what the damage is made of", () => {
    expect(first.facts.split("\n")[1]).toContain(BUILD);
  });

  it("makes a Market card for the first piece to replace, from what the review found short, and a search on resistances", () => {
    expect(first.report.problems.find((p) => p.kind === "replace")!.piece).toBe("your ring with chaos damage (Hollow Coil)");
    expect(first.card?.slot).toBe("Ring");
    expect(first.card?.baseline).toBe("your ring with chaos damage (Hollow Coil)");
    expect(first.searchTerms).toEqual(["Resistance"]);
    expect(first.facts).toContain("[[market:review]]");
  });

  it("uses the player's numbers on the second turn, and the amulet's trade-off", () => {
    const second = reviewFor({ held: [], thread: all, question: "what about the increased skill speed and damage? my cold and fire resistance is around 25% my lightning is around 50", previous: ["this is my current gearset, just entered endgame, any glaring fixes?"], build: BUILD, index, tables })!;
    expect(second.report.resistance.gap).toEqual({ fire: 50, cold: 50, lightning: 25 });
    expect(second.facts).toContain("From the player's character sheet");
    expect(second.facts).toContain("Without it the three would be fire 35%, cold 35%, lightning 60%");
    // The numbers stay for the rest of the thread.
    const third = reviewFor({ held: [], thread: all, question: "and what should I upgrade first?", previous: ["x", "my fire res is 25 and cold 25 and lightning 50"], build: BUILD, index, tables })!;
    expect(third.report.resistance.gap.fire).toBe(50);
  });

  it("is nothing for an ordinary question", () => {
    expect(reviewFor({ held: [all[1]!], thread: [all[1]!], question: "is this good", previous: [], index })).toBeUndefined();
  });

  it("puts the review first in the message, with the item lines after it, and the review rules in the system prompt", () => {
    const msgs = buildMessages({ history: [], question: "any glaring fixes?", review: first.facts, items: [{ ref: "item1", name: "Surge", at: 0, facts: "F", compact: "C" }] });
    const text = (msgs.at(-1) as { text: string }).text;
    expect(text.startsWith("<review>\nGear review facts")).toBe(true);
    expect(text.indexOf("<review>")).toBeLessThan(text.indexOf("item1"));
    expect(systemPromptFor(true, true, true)).toContain("about 180 words is right here");
    expect(systemPromptFor(true, true, false)).not.toContain("Gear reviews.");
  });
});

describe("the review's card in the answer", () => {
  it("puts the marker before the sources line when the model left it out, and never twice", () => {
    expect(withReviewMarker("**Verdict.**\n\n1. a\n\nSources: Resistance")).toBe("**Verdict.**\n\n1. a\n\n[[market:review]]\n\nSources: Resistance");
    expect(withReviewMarker("**Verdict.**\n\n1. a")).toBe("**Verdict.**\n\n1. a\n\n[[market:review]]\n");
    const has = "**V.**\n\n[[market:review]]\n\nSources: Resistance";
    expect(withReviewMarker(has)).toBe(has);
  });

  it("is in the answer's components even when the model never mentions it", async () => {
    const tables = new GameTables(miniTables as unknown as GameTablesFile);
    const r = reviewFor({ held: all, thread: all, question: "any glaring fixes?", previous: [], build: BUILD, level: 62, index, tables })!;
    const provider = new ScriptedProvider([{ text: "**Resistances.**\n\n1. fix them\n\nSources: Resistance" }]);
    const result = await answer({ provider, run: async () => "", history: [], question: "any glaring fixes?", review: r.facts, reviewCard: r.card });
    expect(Object.keys(result.components)).toEqual(["market:review"]);
    expect(result.text).toContain("[[market:review]]");
    expect(provider.requests[0]!.system).toContain("Gear reviews.");
  });
});

describe("the card asks for what an ordinary item at this level has", () => {
  const tables = new GameTables(miniTables as unknown as GameTablesFile);
  const r = reviewFor({ held: all, thread: all, question: "any glaring fixes?", previous: [], build: BUILD, level: 62, index, tables })!;

  it("makes life the one must-have and the single resistances nice-to-have, with a mid-range total elemental resistance", () => {
    const rows = r.card!.rows;
    // (The small test data has no life for rings, so its first row, a resistance, is the one must-have.)
    expect(rows.filter((x) => x.need === "must")).toHaveLength(1);
    expect(rows[0]!.need).toBe("must");
    expect(rows.slice(1).every((x) => x.need === "nice")).toBe(true);
    // Mid tier: neither the best tier nor the second best, and always a roll that exists.
    for (const row of rows) expect(row.tier).toBeGreaterThan(2);
    for (const row of rows) expect(row.min).toBeLessThanOrEqual(row.top);
    expect(r.card!.pseudo).toEqual({ text: "total Elemental Resistance", min: rows.find((x) => /Resistance/.test(x.text))!.min * 2 });
  });
});

describe("the area for the resistance penalty", () => {
  const tables = new GameTables(miniTables as unknown as GameTablesFile);
  it("is the act of a campaign area, the endgame from the endgame's lowest area level on, and unknown otherwise", () => {
    expect(areaFor({ place: { act: 3, level: 30 }, tables })).toEqual({ act: 3 });
    const gate = Math.min(...tables.rows("areas").filter((a) => a.kind === "endgame" || a.kind === "map").map((a) => a.level as number));
    expect(areaFor({ place: { level: gate }, tables })).toEqual({ endgame: true });
    expect(areaFor({ level: gate + 1, tables })).toEqual({ endgame: true });
    expect(areaFor({ place: { level: 20 }, level: 20, tables })).toBeUndefined();
    expect(areaFor({})).toBeUndefined();
  });
  it("makes the facts say the area is known", () => {
    const r = reviewFor({ held: all, thread: all, question: "any glaring fixes?", previous: [], build: BUILD, place: { level: 65 }, level: 65, index, tables })!;
    expect(r.facts).toContain("The player's area is known, so 60% is used");
  });
});

describe("the player's own numbers lead the answer", () => {
  const tables = new GameTables(miniTables as unknown as GameTablesFile);
  const second = reviewFor({ held: [], thread: all, question: "what about the increased skill speed and damage? my cold and fire resistance is around 25% my lightning is around 50", previous: [], build: BUILD, index, tables })!;

  it("has a lead only when the player gave numbers", () => {
    expect(second.lead).toEqual({ text: "**Your resistances: fire 25%, cold 25%, lightning 50% against the 75% cap (50 short on fire, 50 short on cold, 25 short on lightning).**", figures: [25, 50, 75] });
    expect(reviewFor({ held: all, thread: all, question: "any glaring fixes?", previous: [], build: BUILD, index, tables })!.lead).toBeUndefined();
  });

  it("is put first when the model's first line leaves the figures out, and left alone when it has them", () => {
    const lead = second.lead!;
    expect(withReviewLead("**The amulet is worth keeping for now.**\n\n- reasons", lead)).toBe(`${lead.text}\n\n**The amulet is worth keeping for now.**\n\n- reasons`);
    const ok = "**Fire and cold are 25%, lightning 50%, against the 75 cap: 50 and 25 short.**\n\n- reasons";
    expect(withReviewLead(ok, lead)).toBe(ok);
    expect(withReviewLead("**x**", undefined)).toBe("**x**");
  });

  it("is in the answer of answer()", async () => {
    const provider = new ScriptedProvider([{ text: "**Keep the amulet for now.**\n\n1. fix resistances\n\nSources: Resistance" }]);
    const result = await answer({ provider, run: async () => "", history: [], question: "q", review: second.facts, reviewCard: second.card, reviewLead: second.lead });
    expect(result.text.startsWith("**Your resistances: fire 25%")).toBe(true);
  });
});

describe("naming the slot beside a bare name", () => {
  const names = [
    { name: "Tide Stride", phrase: "your boots" },
    { name: "Gleam Loop", phrase: "your ring with mana" },
  ];
  it("adds the slot after the first bare mention of a piece, and leaves a mention that already has it", async () => {
    const { withSlotNames } = await import("./pipeline");
    expect(withSlotNames("**Replace Gleam Loop first.**\n\n- Tide Stride has no life. Gleam Loop again.", names)).toBe("**Replace Gleam Loop (your ring with mana) first.**\n\n- Tide Stride (your boots) has no life. Gleam Loop again.");
    expect(withSlotNames("Swap your boots (Tide Stride) later; Gleam Loop (the ring with mana) is next.", names)).toBe("Swap your boots (Tide Stride) later; Gleam Loop (the ring with mana) is next.");
    expect(withSlotNames("Tide Stride (boots) are fine", names)).toBe("Tide Stride (boots) are fine");
    expect(withSlotNames("nothing named", names)).toBe("nothing named");
    expect(withSlotNames("x", undefined)).toBe("x");
  });
});

describe("never a slot inside a slot", () => {
  const names = [
    { name: "Grim Aegis", phrase: "your body armour", words: ["body armour", "chest"] },
    { name: "Static Treads", phrase: "your boots", words: ["boots"] },
    { name: "Briar Grip", phrase: "your gloves", words: ["gloves"] },
    { name: "Thorn Bastion", phrase: "your body armour", words: ["body armour", "chest"] },
    { name: "Gleam Loop", phrase: "your ring with mana", words: ["ring", "ring with mana"] },
    { name: "Surge of the Tide", phrase: "your talisman", words: ["weapon", "talisman"] },
  ];
  // The strings the model wrote in the live run, each of which got a doubled bracket.
  it.each([
    "**Body armour (Grim Aegis):** no life.",
    "1. your boots (Static Treads): replace them.",
    "Gloves (Briar Grip), body armour (Thorn Bastion): no life.",
    "**Ring with mana (Gleam Loop)** first.",
    "Replace Gleam Loop, your ring with mana, first.",
    "Your talisman, Surge of the Tide, is fine.",
    "Your ring's Gleam Loop has no life; the Gleam Loop's implicit is 9%.",
    "Briar Grip's life is 47.",
  ])("leaves as it is: %s", async (text) => {
    const { withSlotNames } = await import("./pipeline");
    const out = withSlotNames(text, names);
    expect(out).toBe(text);
    expect(out).not.toMatch(/\([^()]*\([^()]*\)[^()]*\)/);
  });
  it("still adds the slot to a bare name, once", async () => {
    const { withSlotNames } = await import("./pipeline");
    const out = withSlotNames("**Static Treads have no life.** Static Treads again. Replace Gleam Loop.", names);
    expect(out).toBe("**Static Treads (your boots) have no life.** Static Treads again. Replace Gleam Loop (your ring with mana).");
    expect(out).not.toMatch(/\([^()]*\([^()]*\)[^()]*\)/);
  });
});
