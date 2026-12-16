import { describe, expect, it } from "vitest";
import { buildMessages, SYSTEM_PROMPT } from "./prompt";

// Decision 0023: the model is told where the player is in one line, with the rule for using it.
describe("the place line in the prompt", () => {
  const line = "The player is in Corrupted Expanse (Act 6, area level 61), entered 4 min ago. Before that: All That Remains (town).";

  it("goes with this question, after the freshness block and before the wiki excerpts", () => {
    const msgs = buildMessages({ history: [], question: "where do i go", place: line, wiki: "excerpt", freshness: { today: "2026-12-15" } });
    const text = (msgs.at(-1) as { text: string }).text;
    expect(text).toContain(`<place>\n${line}\n`);
    expect(text.indexOf("<freshness>")).toBeLessThan(text.indexOf("<place>"));
    expect(text.indexOf("</place>")).toBeLessThan(text.indexOf("<wiki>"));
    expect(text).toMatch(/Never open an answer with where the player is/);
    expect(text).toMatch(/ignore it for everything else/);
  });

  it("is the current area on a follow-up, not the one the thread began in", () => {
    const history = [{ role: "user" as const, content: "who's the boss here" }, { role: "assistant" as const, content: "**The Devourer.**" }];
    const msgs = buildMessages({ history, question: "and now?", place: "The player is in The Grelwood (Act 1, area level 4)." });
    expect(msgs).toHaveLength(3);
    expect((msgs[0] as { text: string }).text).not.toContain("<place>");
    expect((msgs[2] as { text: string }).text).toContain("The Grelwood");
  });

  it("is left out entirely when the area is unknown", () => {
    const text = (buildMessages({ history: [], question: "who's the boss here" }).at(-1) as { text: string }).text;
    expect(text).not.toContain("<place>");
    expect(text).not.toContain("The player is in");
  });

  it("costs the system prompt nothing", () => {
    expect(SYSTEM_PROMPT).not.toContain("<place>");
  });
});
