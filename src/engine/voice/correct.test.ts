import { describe, expect, it } from "vitest";
import { nameCorrector } from "./correct";

// A slice of the real lists, the awkward neighbours included: names that are ordinary words, and names near ordinary phrases.
const { correct } = nameCorrector([
  "Headhunter",
  "Astramentis",
  "Mageblood",
  "Exalted Orb",
  "Divine Orb",
  "Chaos Orb",
  "Orb of Alchemy",
  "Orb of Annulment",
  "Gemcutter's Prism",
  "Chaos Inoculation",
  "Mind Over Matter",
  "Eldritch Battery",
  "Elemental Equilibrium",
  "Atziri's Disdain",
  "Ventor's Gamble",
  "Kalandra's Touch",
  "Lightning Arrow",
  "Temporal Chains",
  "Gemling Legionnaire",
  "Witchhunter",
  "Infernalist",
  "Life Flask",
  "Iron Ring",
  "Resonance",
  "Conduit",
  "Oasis",
  "Cold Mastery",
  "Fire Penetration",
  "Omen of Sinistral Annulment",
  "Herald of Ice",
  "Herald of Ash",
]);

describe("name correction", () => {
  it.each([
    ["is head hunter any good", "is Headhunter any good"],
    ["should I buy astra mentis", "should I buy Astramentis"],
    ["does astromentis drop", "does Astramentis drop"],
    ["what about chaos innoculation", "what about Chaos Inoculation"],
    ["does mind over matter work with elder itch battery", "does Mind Over Matter work with Eldritch Battery"],
    ["how does elemental equilibrium work", "how does Elemental Equilibrium work"],
    ["is adzeeris disdain better", "is Atziri's Disdain better"],
    ["where does ventors gamble drop", "where does Ventor's Gamble drop"],
    ["price of calendars touch", "price of Kalandra's Touch"],
    ["level a witch hunter quickly", "level a Witchhunter quickly"],
    ["play a gemling legionair", "play a Gemling Legionnaire"],
    ["how about infernalest", "how about Infernalist"],
    ["save my gem cutters prisms", "save my gem cutters prisms"],
    ["save my gemcutters prism", "save my Gemcutter's Prism"],
    ["save my jamcutters prisms", "save my Gemcutter's Prisms"],
  ])("%s", (heard, want) => {
    expect(correct(heard)).toBe(want);
  });

  it.each([
    "is my life and fire resistance high enough",
    "how much cold damage do I need",
    "which rune gives more physical damage",
    "what is my chaos resistance",
    "can I get more spirit for my minions",
    "should I craft on these gloves or keep the old ones",
    "where do I farm divine orbs",
    "how many Exalted Orbs is that",
    "do I need an iron ring",
    "there is a resonance in the conduit by the oasis",
    "I want a lightning bolt",
    "what about fire penetration",
    "cold, mastery of it",
    "is the chain temporary",
    "my health flask is bad",
    "the battery is flat and the matter is over",
    "what works with herald of eche",
  ])("leaves ordinary words alone: %s", (said) => {
    expect(correct(said).toLowerCase()).toBe(said.toLowerCase());
  });

  it("keeps punctuation and possessives", () => {
    expect(correct("Is astra mentis's roll good? Or mage blood, then.")).toBe("Is Astramentis's roll good? Or Mageblood, then.");
  });

  it("never reads a name across a comma", () => {
    expect(correct("not my head, hunter")).toBe("not my head, hunter");
  });

  it("changes nothing without names", () => {
    expect(nameCorrector([]).correct("head hunter")).toBe("head hunter");
    expect(correct("")).toBe("");
  });
});
