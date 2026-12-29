import { describe, expect, it } from "vitest";
import { cleanTranscript, voicePrompt } from "./prompt";
import { hasName, wordErrors } from "./metrics";

describe("voice prompt", () => {
  it("names the items last, each name once, at most three items", () => {
    const hint = voicePrompt([{ name: "Old", base: "Iron Ring" }, { name: "Storm Loop", base: "Sapphire Ring" }, { name: "Sapphire Ring", base: "Sapphire Ring" }, { name: "Doom Grip", base: undefined }]);
    expect(hint).toContain("I am looking at the Storm Loop, Sapphire Ring, Doom Grip. Okay, here it is.");
    expect(hint).toContain("Exalted Orb");
    expect(hint).not.toContain("Old");
  });
  it("stays short without items", () => {
    expect(voicePrompt().length).toBeLessThan(600);
  });
});

describe("cleanTranscript", () => {
  it("drops the engine's notes for sounds", () => {
    expect(cleanTranscript(" [BLANK_AUDIO]\n")).toBe("");
    expect(cleanTranscript("(keyboard clicking) is this\n good? [ Silence ]")).toBe("is this good?");
  });
});

describe("bench measures", () => {
  it("counts word errors", () => {
    expect(wordErrors("Is Kalandra's Touch good?", "is kalandras touch good")).toEqual({ errors: 0, words: 4 });
    expect(wordErrors("is this good", "is that any good")).toEqual({ errors: 2, words: 3 });
  });
  it("finds a name as whole words", () => {
    expect(hasName("Two Exalted Orbs", "Exalted Orb")).toBe(false);
    expect(hasName("an exalted orb.", "Exalted Orb")).toBe(true);
  });
});
