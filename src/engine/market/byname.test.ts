import { describe, expect, it } from "vitest";
import { base } from "./fixtures";
import { nameCheck, priceRequestName, TABLET_KINDS, type NameContext } from "./byname";

const ctx: NameContext = {
  uniques: [{ name: "Test Crown of Embers", class: "Helmet" }, { name: "Bramblejack", class: "Boots" }],
  bases: [base("Opal Band", "Ring", ["ring", "default"], 1), base("Short Bow", "Bow", ["bow", "weapon", "default"], 1)],
  stackables: [{ name: "Divine Orb", class: "Stackable Currency" }, { name: "Omen of Light", class: "Omen" }],
  gameVersion: "9.9.9.9",
};

describe("a price check by name", () => {
  it("searches a unique by its name, with no item and no roll filters", () => {
    for (const q of ["Test Crown of Embers", "a test crown of embers", "the Bramblejack?"]) {
      const r = nameCheck(q, ctx);
      expect("card" in r && r.card).toMatchObject({ searchName: expect.stringMatching(/Test Crown of Embers|Bramblejack/), rows: [], spread: true, slot: "Unique" });
    }
  });

  it("turns \"irradiated tablets\" into Irradiated Tablet, searched by its type among tablets, for the site's eight kinds only", () => {
    for (const q of ["irradiated tablets", "Irradiated Tablet", "an irradiated tablet", "Irradiated Precursor Tablet"]) {
      const r = nameCheck(q, ctx);
      expect("card" in r && r.card).toMatchObject({ trade: { type: "Irradiated Tablet", category: "map.tablet" }, spread: true });
    }
    for (const kind of TABLET_KINDS) expect(nameCheck(`${kind.toLowerCase()} tablets`, ctx)).toMatchObject({ card: { trade: { type: `${kind} Tablet` } } });
    expect(TABLET_KINDS).toEqual(["Abyss", "Breach", "Delirium", "Expedition", "Irradiated", "Overseer", "Ritual", "Temple"]);
    // A word that is not a kind is never made into a type.
    expect(nameCheck("frobnicated tablets", ctx)).toMatchObject({ message: expect.stringContaining("Which tablet") });
    expect(nameCheck("tablets", ctx)).toMatchObject({ message: expect.stringContaining("Which tablet") });
  });

  it("searches a unique tablet by its name", () => {
    expect(nameCheck("Clear Skies Delirium Tablet", ctx)).toMatchObject({ card: { searchName: "Clear Skies Delirium Tablet", slot: "Unique" } });
    expect(nameCheck("mastered domain irradiated tablets", ctx)).toMatchObject({ card: { searchName: "mastered domain irradiated Tablet" } });
  });

  it("searches waystones by tier", () => {
    expect(nameCheck("tier 15 waystones", ctx)).toMatchObject({ card: { trade: { category: "map.waystone", tier: 15 } } });
    expect(nameCheck("waystones", ctx)).toMatchObject({ card: { trade: { category: "map.waystone" } } });
  });

  it("searches a base type by its name, with the category of its class", () => {
    expect(nameCheck("opal bands", ctx)).toMatchObject({ card: { trade: { type: "Opal Band", category: "accessory.ring" }, spread: true } });
    expect(nameCheck("short bow", ctx)).toMatchObject({ card: { trade: { type: "Short Bow", category: "weapon.bow" } } });
  });

  it("sends currency to the exchange first, with the search by name as the fallback", () => {
    const r = nameCheck("divine orbs", ctx);
    expect(r).toMatchObject({ currency: { name: "Divine Orb", amount: 1 }, fallback: { trade: { type: "Divine Orb" }, spread: false } });
    expect(nameCheck("omen of light", ctx)).toMatchObject({ currency: { name: "Omen of Light" } });
  });

  it("says plainly when it doesn't know the name, and guesses nothing", () => {
    expect(nameCheck("blorpgrab", ctx)).toMatchObject({ message: expect.stringContaining("don't know an item called \"blorpgrab\"") });
    expect(nameCheck("  ", ctx)).toMatchObject({ message: expect.any(String) });
  });
});

describe("the name in a typed price request", () => {
  it("finds what is named", () => {
    const cases: Array<[string, string]> = [
      ["price check on irradiated tablets?", "irradiated tablets"],
      ["price check Bramblejack", "bramblejack"],
      ["pc of an irradiated tablet", "an irradiated tablet"],
      ["how much is a Divine Orb worth", "a divine orb"],
      ["how much are tier 15 waystones", "tier 15 waystones"],
      ["what's Bramblejack worth?", "bramblejack"],
      ["what is the price of a Divine Orb", "a divine orb"],
      ["what can I sell an Opal Band for", "an opal band"],
    ];
    for (const [q, name] of cases) expect(priceRequestName(q), q).toBe(name);
  });

  it("names nothing for a question about an item at hand, or about more than a price", () => {
    for (const q of ["price check this", "pc", "how much is this worth", "what's it worth", "how much is it", "is it worth using", "how much damage does this do", "what's this worth to my build", "how much life should I have", "what's better, a bow or a staff", "how much is this better than mine"]) {
      expect(priceRequestName(q), q).toBeUndefined();
    }
  });
});
