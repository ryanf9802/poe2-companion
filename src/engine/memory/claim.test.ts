import { describe, expect, it } from "vitest";
import { claimsOwnSetup, clausesAround, quoteClaimsSetup, statesOwnFact } from "./claim";
import { remember } from "./store";
import { emptyMemory } from "./types";
import { RARE_HELM, ctx } from "./testing";

describe("claimsOwnSetup", () => {
  const accepted = [
    "this is my current gear",
    "my helmet",
    "I'm wearing this",
    "I’m wearing this",
    "I use Sword Slash with Added Fire",
    "here's my build",
    "I just equipped it",
    "switched to this",
    "remember these",
    "Please remember this",
    "this is my helmet",
    "I am wearing this helmet",
    "I currently run Parry",
  ];
  const refused = [
    "is this good?",
    "is this better than my helmet?",
    "should I use this?",
    "what's this worth?",
    "would this fit my build?",
    "find me a better one",
    "can I wear this?",
    "I sold my helmet",
    "I'm not using this any more",
    "I don't wear this",
    "I wasn't wearing this",
    "I used to use Sword Slash",
    "if I wear this",
    "should I switch to this",
    "I might equip it",
    "is this my helmet",
    "this",
    "hello",
    "",
  ];
  it.each(accepted)("accepts %j", (clause) => expect(claimsOwnSetup(clause)).toBe(true));
  it.each(refused)("refuses %j", (clause) => expect(claimsOwnSetup(clause)).toBe(false));
});

describe("quoteClaimsSetup", () => {
  const table: Array<[string, string, string, boolean]> = [
    ["a plain claim", "I'm wearing this helmet", "I'm wearing this helmet", true],
    ["a claim with a question in its own clause", "This is my helmet, is it any good?", "This is my helmet", true],
    ["a claim after a question clause", "Is it any good? I'm wearing it.", "I'm wearing it", true],
    ["a fragment of a question", "Is this better than my helmet?", "my helmet", false],
    ["a fragment of a question, not at the end", "Is my helmet better than this?", "my helmet", false],
    ["the whole question", "Is this better than my helmet?", "Is this better than my helmet", false],
    ["a fragment of a negation", "I sold my helmet yesterday", "my helmet", false],
    ["a fragment of a hypothetical", "if I wear this, I lose life", "I wear this", false],
    ["a quote spanning a claim and a question", "I'm wearing this. Is it good?", "I'm wearing this. Is it good?", false],
    ["a claim on its own line", "Is this good?\nI use Sword Slash with Pierce", "I use Sword Slash", true],
    ["a question on the line before", "Is this my helmet\nand good", "my helmet", false],
    ["different case, spacing and quotes", "HERE’S   my build", "here's my build", true],
    ["a quote that is not in any message", "I'm wearing this", "I own this", false],
    ["a bare word that adds nothing", "is this good for the build?", "build", false],
  ];
  it.each(table)("%s", (_name, message, quote, expected) => {
    expect(quoteClaimsSetup(quote, [message])).toBe(expected);
  });
  it("accepts when any message makes the claim", () => {
    expect(quoteClaimsSetup("my helmet", ["is this better than my helmet?", "my helmet is the Doom Crown"])).toBe(true);
  });
  it("widens a quote to its clause", () => {
    expect(clausesAround("my helmet", "Is this better than my helmet? Yes, it is")).toEqual(["is this better than my helmet?"]);
  });
});

describe("remember with claims", () => {
  const save = (message: string, quote: string, source: "told" | "shown" = "told") =>
    remember(emptyMemory(), [{ section: "equipment", slot: "helmet", raw: RARE_HELM, source, quote }], ctx({ attached: [RARE_HELM], playerMessages: [message] }));

  it("refuses an item only asked about, with a reason the model can act on", () => {
    const r = save("Is this better than my helmet?", "my helmet");
    expect(r.saved).toEqual([]);
    expect(r.refused[0]!.reason).toMatch(/Ask the player whether they are wearing/);
  });
  it("accepts a claim in the same message as a question", () => {
    expect(save("This is my helmet, is it any good?", "This is my helmet").saved).toHaveLength(1);
  });
  it("needs a quote even when shown", () => {
    const r = remember(emptyMemory(), [{ section: "equipment", slot: "helmet", raw: RARE_HELM, source: "shown" }], ctx({ attached: [RARE_HELM] }));
    expect(r.refused[0]!.reason).toMatch(/quote/);
  });
  it("applies to skills as well", () => {
    const p = { section: "skills", name: "Sword Slash", source: "told" } as const;
    const run = (message: string, quote: string) => remember(emptyMemory(), [{ ...p, quote }], ctx({ playerMessages: [message] })).saved.length;
    expect(run("should I use Sword Slash with this?", "use Sword Slash")).toBe(0);
    expect(run("I use Sword Slash with Pierce", "I use Sword Slash")).toBe(1);
  });
  it("text sections need a plain statement too, not a question about them", () => {
    const save = (message: string, quote: string) => remember(emptyMemory(), [{ section: "goals", key: "budget", value: "5 divines", source: "told", quote }], ctx({ playerMessages: [message] })).saved.length;
    expect(save("is my budget is small enough?", "my budget is small")).toBe(0);
    expect(save("my budget is small, what should I buy?", "my budget is small")).toBe(1);
  });
});

describe("statesOwnFact", () => {
  const accepted = [
    "I'm a bleed Duelist",
    "I play Monk",
    "I use Sword Slash with Fortify",
    "my main skill is Spark",
    "I took Resolute Technique",
    "I'm saving for a new helmet",
    "I prefer short answers",
    "I'm on hardcore",
    "I'm playing SSF",
    "on Sandblast I have magnified area 2 and prolonged duration 2",
    "on weapon set 2 I use a short sword",
    "armor/evasion/bleed duelist",
    "weapon set one two-handed sword",
    "weapon set two short sword (that I don't care about)",
    "I run Parry with a buckler",
  ];
  const refused = [
    "if I were a monk",
    "is bleed duelist good?",
    "my friend plays Monk",
    "what should I play?",
    "should I use Sword Slash with this?",
    "I'm thinking about trying Monk",
    "he plays a bleed Duelist",
    "I used to play Monk",
    "wondering if I should go hardcore",
    "what is the best support for my main skill?",
    "bleed duelist good?",
  ];
  it.each(accepted)("accepts %s", (c) => expect(statesOwnFact(c)).toBe(true));
  it.each(refused)("refuses %s", (c) => expect(statesOwnFact(c)).toBe(false));
});

describe("a quote of a whole message", () => {
  const save = (message: string, quote: string, key: "archetype" | "playstyle" = "archetype") =>
    remember(emptyMemory(), [{ section: "build", key, value: "x", source: "told", quote }], ctx({ playerMessages: [message] })).saved.length;
  it("saves when one of its clauses states a fact, and the question after it doesn't cancel that", () => {
    const m = "I play a Monk with a quarterstaff, how do I scale freeze buildup?";
    expect(save(m, m)).toBe(1);
    expect(save(m, "I play a Monk with a quarterstaff")).toBe(1);
    const h = "I'm on hardcore SSF, how do I deal with rare packs that explode?";
    expect(save(h, h)).toBe(1);
  });
  it("still saves nothing from hypotheticals, questions and other people, whole or in part", () => {
    for (const m of [
      "if I were a monk, which ascendancy would be best?",
      "is bleed Duelist good right now?",
      "my friend plays a Monk with a quarterstaff, how does he scale freeze buildup?",
      "I'm thinking about trying Monk next league, is it strong?",
      "what is the best support gem for a bow skill?",
    ]) {
      expect(save(m, m), m).toBe(0);
      expect(save(m, m.split(",")[0]!), m).toBe(0);
    }
  });
});

describe("other people, and typing in a hurry", () => {
  it("someone else's setup is never the player's own", () => {
    for (const c of ["my friend's monk uses Ice Strike", "my brother wears this helmet", "he plays a Monk", "my friend uses Sword Slash"]) {
      expect(claimsOwnSetup(c), c).toBe(false);
      expect(statesOwnFact(c), c).toBe(false);
    }
  });
  it("reads im and 'I am play' as the player", () => {
    for (const c of ["im a bleeed duelst", "I am play Monk", "i use sowrd slash wiht fortfy"]) expect(statesOwnFact(c) || claimsOwnSetup(c), c).toBe(true);
  });
});
