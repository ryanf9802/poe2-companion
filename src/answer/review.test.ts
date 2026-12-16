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
import { reviewFor, wantsReview, type ReviewItem } from "./review";
import { buildMessages, systemPromptFor } from "./prompt";
import { answer, withReviewMarker } from "./pipeline";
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
    expect(first.report.problems[2]!.piece).toBe("Hollow Coil");
    expect(first.card?.slot).toBe("Ring");
    expect(first.card?.baseline).toBe("the Hollow Coil");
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
    expect(systemPromptFor(true, true, true)).toContain("about 150 words is right here");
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
