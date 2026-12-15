import { describe, expect, it } from "vitest";
import { buildMessages, type PromptInput } from "./prompt";

const texts = (o: Partial<PromptInput>): string[] => buildMessages({ history: [], question: "q", ...o }).map((m) => (m as { text: string }).text);
const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

describe("what the model is told about the item", () => {
  it("gives the item's facts and comparison with a thread's first question", () => {
    const [first] = texts({ facts: "SWORD FACTS", comparison: "SWORD VS WORN", question: "is it good" });
    expect(first).toContain("<facts>\nSWORD FACTS\n</facts>");
    expect(first).toContain("<comparison>\nSWORD VS WORN\n</comparison>");
  });

  it("does not repeat them when the item hasn't changed", () => {
    const sent = texts({
      facts: "SWORD FACTS",
      comparison: "SWORD VS WORN",
      history: [
        { role: "user", content: "is it good" },
        { role: "assistant", content: "Yes." },
        { role: "user", content: "and its dps" },
        { role: "assistant", content: "109." },
      ],
      question: "and the crit",
    });
    expect(sent.join("\n")).toContain("<facts>\nSWORD FACTS");
    expect(count(sent.join("\n"), "SWORD FACTS")).toBe(1);
    expect(count(sent.join("\n"), "SWORD VS WORN")).toBe(1);
    expect(sent[0]).toContain("SWORD FACTS");
    expect(sent.at(-1)).toBe("Question: and the crit");
  });

  it("gives a different item's facts and comparison with the next question, and the earlier one keeps its own", () => {
    const sent = texts({
      facts: "HELM FACTS",
      comparison: "HELM VS WORN",
      character: "A Duelist",
      slotIds: ["helmet"],
      itemChanged: true,
      history: [
        { role: "user", content: "is it good", facts: "SWORD FACTS" },
        { role: "assistant", content: "Yes." },
      ],
      question: "and this one?",
    });
    expect(sent[0]).toContain("SWORD FACTS");
    expect(sent[0]).not.toContain("HELM");
    expect(sent[0]).toContain("A Duelist");
    const last = sent.at(-1)!;
    expect(last).toContain("<facts>\nHELM FACTS\n</facts>");
    expect(last).toContain("<comparison>\nHELM VS WORN\n</comparison>");
    expect(last).toMatch(/different item/);
    expect(last).toMatch(/Question: and this one\?$/);
    expect(last).toContain("helmet");
    expect(last).not.toContain("A Duelist");
    expect(last).not.toContain("SWORD");
  });

  it("keeps a question that brought in an item with that item, and asks the next one with the newest", () => {
    const history: PromptInput["history"] = [
      { role: "user", content: "is it good", facts: "SWORD FACTS" },
      { role: "assistant", content: "Yes." },
      { role: "user", content: "and this?", facts: "HELM FACTS" },
      { role: "assistant", content: "Fine." },
    ];
    const sent = texts({ facts: "HELM FACTS", history, question: "and its armour" });
    expect(sent[2]).toContain("HELM FACTS");
    expect(sent[2]).toMatch(/different item/);
    expect(sent[2]).toContain("Question: and this?");
    expect(sent.at(-1)).toBe("Question: and its armour");
  });

  it("an item hovered for a thread that began with none comes with the question", () => {
    const sent = texts({ facts: "HELM FACTS", itemChanged: true, history: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }], question: "what about this" });
    expect(sent[0]).toContain("isn't hovering an item");
    expect(sent.at(-1)).toContain("HELM FACTS");
  });

  it("is the same as before for a first question, changed or not", () => {
    expect(texts({ facts: "F", itemChanged: true, question: "x" })).toEqual(texts({ facts: "F", question: "x" }));
  });
});
