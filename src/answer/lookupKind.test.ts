import { describe, expect, it } from "vitest";
import { isInstilRecommendation, isPushback, isScreenLocationQuestion, lookupKindOf, onlyOffTreeLooked } from "./lookupKind";

const earlier = [
  { role: "user" as const },
  { role: "assistant" as const },
];

describe("screen location questions", () => {
  it.each([
    "Where do I see my current stun threshold?",
    "where can i check my resistances",
    "where do I view my spirit",
    "Which tab shows my attributes?",
    "which button opens the passive tree",
    "where is my stun threshold shown",
    "how do I open the character panel",
    "where in the menu do I turn off the minimap",
    "where do I find my current stun threshold",
    "where do I find the character sheet",
    "where can I read how much armour I have",
  ])("%s", (q) => expect(isScreenLocationQuestion(q)).toBe(true));

  it.each([
    "where do I find Liquid Despair",
    "where is the waypoint in the Grelwood",
    "where do I find the boss of Act 2",
    "where can I farm essences",
    "where do I buy a Divine Orb",
    "what is my stun threshold",
    "how much stun threshold do I have",
    "is this helmet better",
    "where is the vendor in Clearfell",
    "where do I find the Withered Willow",
  ])("not: %s", (q) => expect(isScreenLocationQuestion(q)).toBe(false));
});

describe("pushback", () => {
  it.each([
    "I don't see it",
    "i cant see that anywhere",
    "that's wrong",
    "That is not right",
    "are you sure?",
    "it's not there",
    "no it's not",
    "there is no such button",
    "you are wrong, deadly thorns is an oracle passive",
    "that doesn't work",
  ])("%s", (q) => expect(isPushback(q, earlier)).toBe(true));

  it("needs an earlier answer to doubt", () => {
    expect(isPushback("I don't see it", [])).toBe(false);
    expect(isPushback("I don't see it", [{ role: "user" }])).toBe(false);
  });

  it.each([
    "what's wrong with my build",
    "why is my damage wrong",
    "is this ring good",
    "where do I see my stun threshold",
    "how many emotions are there",
    "which one is right for a bow build, and are the two the same",
  ])("not: %s", (q) => expect(isPushback(q, earlier)).toBe(false));

  it("kind: pushback wins over screen, and neither gives nothing", () => {
    expect(lookupKindOf("where do I see my stun threshold", [])).toBe("screen");
    expect(lookupKindOf("I don't see it", earlier)).toBe("pushback");
    expect(lookupKindOf("are you sure? where do I see it", earlier)).toBe("pushback");
    expect(lookupKindOf("how many waypoints are there", earlier)).toBeUndefined();
  });
});

describe("recommendations about instilling", () => {
  it.each([
    "what's the best notable to instil on my amulet for my build?",
    "which notable should I instil?",
    "what should I anoint on my amulet",
    "best passive to instill for a bleed build",
    "is it worth instilling Grace of the Ancestors",
  ])("%s", (q) => expect(isInstilRecommendation(q)).toBe(true));

  it.each([
    "how many notables exist only through instilling an amulet?",
    "how does instilling work",
    "what is instilling",
    "what are liquid emotions used for",
    "what is the best helmet for my build",
    "which tab shows my stats",
  ])("not: %s", (q) => expect(isInstilRecommendation(q)).toBe(false));

  const q = (where: unknown, extra: Record<string, unknown> = {}) => ({ name: "query_game_data", input: { table: "passives", where, ...extra } });
  const offTree = [{ field: "access", op: "equals", value: "off the tree" }];

  it("sees when only the off-the-tree passives were searched", () => {
    expect(onlyOffTreeLooked([q(offTree)])).toBe(true);
    expect(onlyOffTreeLooked([q(offTree), q({ field: "access", op: "equals", value: "Off the Tree" })])).toBe(true);
    expect(onlyOffTreeLooked([q(offTree), q([{ field: "access", op: "equals", value: "normal" }])])).toBe(false);
    expect(onlyOffTreeLooked([q(offTree), q([{ field: "text", op: "contains", value: "bleed" }])])).toBe(false);
    expect(onlyOffTreeLooked([q(undefined)])).toBe(false);
    expect(onlyOffTreeLooked([])).toBe(false);
    expect(onlyOffTreeLooked([{ name: "search_wiki", input: { query: "instil" } }])).toBe(false);
    expect(onlyOffTreeLooked([q(offTree, { name: "Growing Peril" })])).toBe(false);
  });
});
