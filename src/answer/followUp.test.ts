import { describe, expect, it } from "vitest";
import mini from "../engine/testdata/mini-game-tables.json";
import type { GameTablesFile } from "../engine/data/tables";
import { GameTables } from "../engine/data/tablesQuery";
import { followUpHints, isRelevant, leansOnConversation } from "./followUp";

describe("does a question lean on the conversation", () => {
  it.each(["what about a fourth slot?", "and for bleed?", "how about the other one", "what about that", "why not", "does it work with the second one", "ok and then?", "test", "what if I corrupt it"])("yes: %s", (q) =>
    expect(leansOnConversation(q, false)).toBe(true),
  );
  it.each(["how many waypoints are in act 2", "what is the best support gem for a bow build", "how long does freeze last by default"])("no: %s", (q) => expect(leansOnConversation(q, false)).toBe(false));
  it("never when the question names its own subject", () => {
    expect(leansOnConversation("what about Brutality", true)).toBe(false);
    expect(leansOnConversation("and what does Brutality do", true)).toBe(false);
  });
});

describe("which sections are attached", () => {
  it("keeps a page named in the question, or two content words that cover half of it, and drops the rest", () => {
    expect(isRelevant({ titled: true, coverage: 0.1 }, "freeze", false)).toBe(true);
    expect(isRelevant({ titled: false, coverage: 0.6 }, "what about a fourth slot", false)).toBe(true);
    expect(isRelevant({ titled: false, coverage: 0.4 }, "what about a fourth slot", false)).toBe(false);
    // One word, however well it matches, is noise: "test" attached six random pages.
    expect(isRelevant({ titled: false, coverage: 1 }, "test", false)).toBe(false);
    // A follow-up has less of its own, so it needs more.
    expect(isRelevant({ titled: false, coverage: 0.6 }, "what about a fourth slot", true)).toBe(false);
    expect(isRelevant({ titled: false, coverage: 0.8 }, "what about a fourth slot", true)).toBe(true);
  });
});

describe("hints for a follow-up", () => {
  const tables = new GameTables(mini as unknown as GameTablesFile);
  const previous = ["what supports go with Spark and Bloodied Blade?"];

  it("adds the names from the earlier question and the items, and says it is a follow-up", () => {
    const h = followUpHints({ question: "what about a fourth slot?", previous, tables, itemNames: ["Spark"] });
    expect(h.followUp).toBe(true);
    expect(h.terms).toEqual(expect.arrayContaining(["Spark", "Bloodied Blade", "socket"]));
    expect(h.prior).toEqual(previous);
  });

  it("adds nothing for a question that names its own subject, or when nothing came before", () => {
    expect(followUpHints({ question: "what does Brutality do", previous, tables }).followUp).toBe(false);
    expect(followUpHints({ question: "what does Brutality do", previous, tables }).terms).toEqual([]);
    expect(followUpHints({ question: "what about a fourth slot?", previous: [], tables }).followUp).toBe(false);
  });

  it("puts the earlier question's game data after the question's own in the first search", () => {
    const own = tables.contextFor("what is Pin?", { prior: previous })!;
    expect(own.entries.map((e) => e.name)).toEqual(["Pin", "Spark"]);
    expect(tables.contextFor("what about a fourth slot?", { prior: previous })!.entries.map((e) => e.name)).toEqual(["Spark", "Bloodied Blade"]);
    expect(tables.contextFor("what about a fourth slot?")).toBeUndefined();
  });
});
