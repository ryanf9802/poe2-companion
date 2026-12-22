import { describe, expect, it } from "vitest";
import { ScriptedProvider } from "./providers/scripted";
import { GAME_DATA_NUDGE, lookupKindOf } from "./lookupKind";
import { candidateNames, unknownNodeNames } from "./nodeNames";
import { runLoop } from "./loop";

const known = (n: string) => ["Strategic Advantage", "Logbook Chance", "Divine Power"].includes(n);

describe("the names in a tree answer", () => {
  it("finds bold names and list-leading names", () => {
    expect(candidateNames("**Pathkeepers** first.\n\n- Reverse Transcription: more drops\n1. Divine Power - luck\n- take it slow: no")).toEqual(["Pathkeepers", "Reverse Transcription", "Divine Power"]);
  });
  it("flags a name no table has when a wiki page the model read has it, or a two-word name after a web search", () => {
    const answer = "- **Pathkeepers**: a node.\n- **Reverse Transcription**: another.\n- **Divine Power**: real.";
    expect(unknownNodeNames(answer, known, ["The Pathkeepers node ..."], false)).toEqual(["Pathkeepers"]);
    expect(unknownNodeNames(answer, known, [], true)).toEqual(["Reverse Transcription"]);
    expect(unknownNodeNames(answer, known, [], false)).toEqual([]);
  });
  it("leaves headings, verbs and phrases alone", () => {
    const answer = "**Runner-up**\n- Take Backup Plan: yes\n**Oracle only**\n**Grace of the Ancestors fits best**";
    expect(unknownNodeNames(answer, known, ["take backup plan"], true)).toEqual([]);
  });
});

describe("a tree question", () => {
  it("is a lookup kind", () => {
    expect(lookupKindOf("what's the best route to take on the atlas skill tree right now", [])).toBe("tree");
    expect(lookupKindOf("which nodes should I take on the passive tree for bleed", [])).toBe("tree");
    expect(lookupKindOf("how many waypoints are there", [])).toBeUndefined();
  });
  it("asks once for a game data lookup when the model answers from the web alone, and once more about names the tables don't have", async () => {
    const p = new ScriptedProvider([
      { text: "**Pathkeepers** is best.", stop: "answered" },
      { text: "**Strategic Advantage** is best.", stop: "answered" },
    ] as never);
    const out = await runLoop({
      provider: p,
      system: "s",
      messages: [{ role: "user", text: "best atlas route?" }],
      tools: [],
      run: async () => "",
      maxTokens: 100,
      requireGameData: true,
      checkNames: (text, wiki, web) => unknownNodeNames(text, known, wiki, web),
    });
    expect(out.warnings.some((w) => /without the game data/.test(w))).toBe(true);
    expect(p.requests[1]!.messages.at(-1)).toMatchObject({ text: GAME_DATA_NUDGE });
    expect(out.text).toBe("**Strategic Advantage** is best.");
  });
});
