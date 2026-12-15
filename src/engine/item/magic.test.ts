import { describe, expect, it } from "vitest";
import { splitMagicName } from "./magic";
import { parseItem } from "./parse";

const named = (name: string, mods: string[] = []) => parseItem(["Item Class: Life Flasks", "Rarity: Magic", name, "--------", "Item Level: 60", "--------", ...mods].join("\n"));

describe("splitMagicName", () => {
  it("takes the base type out of a flask's name", () => {
    expect(splitMagicName(named("Undiluted Ultimate Life Flask of the Apprentice"))).toMatchObject({ prefix: "Undiluted", base: "Ultimate Life Flask", suffix: "of the Apprentice", sure: true });
    expect(splitMagicName(named("Ultimate Mana Flask"))).toMatchObject({ base: "Ultimate Mana Flask" });
  });

  it("takes a charm's and a jewel's", () => {
    expect(splitMagicName(named("Fervent Thawing Charm of Pursuit"))).toMatchObject({ prefix: "Fervent", base: "Thawing Charm", suffix: "of Pursuit" });
    expect(splitMagicName(named("Dazzling Time-Lost Sapphire of Recovery"))).toMatchObject({ prefix: "Dazzling", base: "Time-Lost Sapphire" });
    expect(splitMagicName(named("Dazzling Sapphire"))).toMatchObject({ base: "Sapphire" });
  });

  it("uses the base the game data found, whatever the shape", () => {
    expect(splitMagicName(named("Stalwart Wrapped Greathelm of the Whelpling"), "Wrapped Greathelm")).toMatchObject({ prefix: "Stalwart", base: "Wrapped Greathelm", suffix: "of the Whelpling", sure: true });
  });

  it("uses the affix names of an advanced copy", () => {
    const item = parseItem(["Item Class: Wands", "Rarity: Magic", "Gleaming Mystery Wand of Wonder", "--------", '{ Prefix Modifier "Gleaming" (Tier: 3) }', "20% increased Spell Damage"].join("\n"));
    expect(splitMagicName(item)).toMatchObject({ prefix: "Gleaming", base: "Mystery Wand", suffix: "of Wonder", sure: true });
  });

  it("says so when the base can only be guessed", () => {
    expect(splitMagicName(named("Odd Thing of Nothing"))).toMatchObject({ base: "Odd Thing", sure: false });
  });
});
