import { describe, expect, it } from "vitest";
import { ageText, buildMessages, systemPromptFor, type PromptInput, type PromptItem } from "./prompt";

const texts = (o: Partial<PromptInput>): string[] => buildMessages({ history: [], question: "q", ...o }).map((m) => (m as { text: string }).text);
const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;
const NOW = 1_000_000_000_000;
const item = (n: number, name = `Item ${n}`, minutesAgo = 2): PromptItem => ({ ref: `item${n}`, name, at: NOW - minutesAgo * 60_000, facts: `FACTS ${name}`, compact: `COMPACT ${name}` });

describe("what the model is told about an item", () => {
  it("gives the item's facts, ref and age with the question that holds it", () => {
    const [first] = texts({ items: [item(1, "Sword")], now: NOW, question: "is [item1: Sword] good" });
    expect(first).toContain('<item ref="item1" name="Sword" captured="2 minutes ago">\nFACTS Sword\n</item>');
    expect(first).toMatch(/Question: is \[item1: Sword\] good$/);
    expect(first).not.toMatch(/comparison|recorded|saved/i);
  });

  it("does not describe an item again in a later question", () => {
    const sent = texts({
      items: undefined,
      latest: [item(1, "Sword")],
      now: NOW,
      history: [
        { role: "user", content: "is [item1: Sword] good", items: [item(1, "Sword")] },
        { role: "assistant", content: "Yes." },
      ],
      question: "and the crit",
    });
    expect(count(sent.join("\n"), "FACTS Sword")).toBe(1);
    expect(sent[0]).toContain("FACTS Sword");
    expect(sent.at(-1)).toMatch(/latest items of the conversation: item1 \(Sword\)/);
    expect(sent.at(-1)).toMatch(/Question: and the crit$/);
  });

  it("describes a question's items where they come up, each earlier question keeping its own", () => {
    const sent = texts({
      items: [item(2, "Helm")],
      now: NOW,
      history: [
        { role: "user", content: "is [item1: Sword] good", items: [item(1, "Sword")] },
        { role: "assistant", content: "Yes." },
      ],
      question: "and [item2: Helm]?",
    });
    expect(sent[0]).toContain("FACTS Sword");
    expect(sent[0]).not.toContain("Helm");
    expect(sent.at(-1)).toContain("FACTS Helm");
    expect(sent.at(-1)).not.toContain("FACTS Sword");
  });

  it("says a re-mentioned item was described above, with its new age", () => {
    const sent = texts({
      items: [item(1, "Sword", 0)],
      now: NOW,
      history: [
        { role: "user", content: "is [item1: Sword] good", items: [item(1, "Sword", 30)] },
        { role: "assistant", content: "Yes." },
      ],
      question: "[item1: Sword] again",
    });
    expect(sent.at(-1)).toContain("item1 Sword: described above, captured just now");
    expect(count(sent.join("\n"), "FACTS Sword")).toBe(1);
  });

  it("gives the character once, with the conversation's first question", () => {
    const sent = texts({ character: "A Duelist", items: [item(1)], history: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }], question: "this" });
    expect(sent[0]).toContain("A Duelist");
    expect(sent.at(-1)).not.toContain("A Duelist");
    expect(texts({ character: "A Duelist", question: "x" })[0]).toContain("A Duelist");
  });

  it("brings back the latest items when they have fallen out of the window", () => {
    const sent = texts({ latest: [item(3, "Ring")], now: NOW, history: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }], question: "and this?" });
    expect(sent.at(-1)).toContain("FACTS Ring");
    expect(sent.at(-1)).toContain("This question has no item in it");
  });

  it("says plainly when there is no item", () => {
    expect(texts({ question: "how does armour work" })[0]).toContain("No item is attached");
  });

  it("names the item the alias hovered stands for", () => {
    const [first] = texts({ items: [item(1, "Sword")], alias: "item1", now: NOW });
    expect(first).toContain('also="hovered">');
  });
});

describe("several items", () => {
  const four = [1, 2, 3, 4].map((n) => item(n, `Thing ${n}`, n));

  it("gives full facts for up to three items", () => {
    const [first] = texts({ items: four.slice(0, 3), now: NOW });
    expect(four.slice(0, 3).every((i) => first!.includes(`FACTS ${i.name}`))).toBe(true);
    expect(first).not.toContain("COMPACT");
  });

  it("gives one compact line each beyond three", () => {
    const [first] = texts({ items: four, now: NOW });
    expect(first).not.toContain("FACTS");
    expect(four.every((i) => first!.includes(`- ${i.ref} (captured ${ageText(NOW - i.at)}): COMPACT ${i.name}`))).toBe(true);
  });

  it("keeps each question's facts in its own message", () => {
    const sent = texts({
      items: [item(5, "New")],
      now: NOW,
      history: [
        { role: "user", content: "which of [item1: Thing 1], [item2: Thing 2], [item3: Thing 3], [item4: Thing 4]", items: four },
        { role: "assistant", content: "The second." },
      ],
      question: "and [item5: New]",
    });
    expect(sent[0]).toContain("COMPACT Thing 2");
    expect(sent.at(-1)).toContain("FACTS New");
  });
});

describe("ages", () => {
  it("counts in plain units", () => {
    expect(ageText(10_000)).toBe("just now");
    expect(ageText(60_000)).toBe("1 minute ago");
    expect(ageText(5 * 60_000)).toBe("5 minutes ago");
    expect(ageText(3 * 3_600_000)).toBe("3 hours ago");
    expect(ageText(2 * 86_400_000)).toBe("2 days ago");
  });
});

describe("the system prompt", () => {
  it("offers item and compare components with refs", () => {
    const prompt = systemPromptFor(true, true);
    expect(prompt).toContain("[[item:REF]]");
    expect(prompt).toContain("[[compare:REF_A,REF_B]]");
    expect(prompt).toContain("[item1: Name]");
  });

  it("tells the model to pass an item ref to the Market tools when several are in play", () => {
    expect(systemPromptFor(true, true)).toMatch(/pass `item` with the ref/);
  });
});
