import { GameDataIndex } from "../data/gamedata";
import type { GameData } from "../data/types";
import { base, ladder, mod } from "./fixtures";

// An invented game for the price check tests: the ladders are easy to read (life tiers of ten from 10, resistances of five).
const armour: Array<[string, number]> = [["armour", 1]];
export const PRICE_DATA: GameData = {
  gameVersion: "9.9.9.9",
  source: "test",
  builtAt: "2026-01-01",
  implicits: {},
  bases: [
    base("Iron Hat", "Helmet", ["str_armour", "helmet", "armour", "default"], 1),
    { ...base("Short Bow", "Bow", ["bow", "weapon", "default"], 1), props: { physMin: 10, physMax: 20, attackTime: 1000, crit: 500 } },
  ],
  mods: [
    ...ladder("Life", "prefix", (lo) => `+(${lo}-${lo + 9}) to maximum Life`, [[1, 10], [20, 30], [40, 50], [60, 70], [80, 90]], armour),
    ...ladder("FireRes", "suffix", (lo) => `+(${lo}-${lo + 4})% to Fire Resistance`, [[1, 5], [20, 15], [40, 25], [60, 35]], armour),
    ...ladder("ColdRes", "suffix", (lo) => `+(${lo}-${lo + 4})% to Cold Resistance`, [[1, 5], [20, 15], [40, 25], [60, 35]], armour),
    ...ladder("LightRes", "suffix", (lo) => `+(${lo}-${lo + 4})% to Lightning Resistance`, [[1, 5], [20, 15], [40, 25], [60, 35]], armour),
    ...ladder("Accuracy", "suffix", (lo) => `+(${lo}-${lo + 9}) to Accuracy Rating`, [[1, 10], [30, 30], [60, 50]], [["armour", 1], ["bow", 1]]),
    ...ladder("PhysPct", "prefix", (lo) => `(${lo}-${lo + 9})% increased Physical Damage`, [[1, 10], [20, 30], [40, 50], [60, 70]], [["bow", 1]]),
    ...ladder("AttackSpeed", "suffix", (lo) => `(${lo}-${lo + 4})% increased Attack Speed`, [[1, 5], [30, 10], [60, 15]], [["bow", 1]]),
    mod("AddPhys1", "AddPhys", "prefix", 1, "Adds (5-8) to (10-14) Physical Damage", [["bow", 1]]),
  ],
};
export const priceIndex = new GameDataIndex(PRICE_DATA);

const item = (cls: string, rarity: string, name: string, base_: string, mods: string[], extra: string[] = []): string =>
  [`Item Class: ${cls}`, `Rarity: ${rarity}`, name, base_, "--------", ...extra, "--------", ...mods].join("\n");

export const PRICE_HELM = item("Helmets", "Rare", "Doom Crown", "Iron Hat", ["+75 to maximum Life", "+37% to Fire Resistance", "+27% to Cold Resistance", "+8% to Lightning Resistance", "+30 to Accuracy Rating"], ["Armour: 100", "--------", "Item Level: 70"]);
export const PRICE_BOW = item("Bows", "Rare", "Gale Song", "Short Bow", ["56% increased Physical Damage", "12% increased Attack Speed", "Adds 6 to 12 Physical Damage"], ["Physical Damage: 10-20", "--------", "Item Level: 70"]);
export const PRICE_UNIQUE = `Item Class: Boots
Rarity: Unique
Bramblejack
Leather Boots
--------
Evasion Rating: 48
--------
Item Level: 12
--------
{ Unique Modifier }
+20(15-25) to Evasion Rating
{ Unique Modifier }
10(5-15)% increased Movement Speed
{ Unique Modifier }
Adds 3 to 5 Fire Damage
{ Unique Modifier }
+11(10-50)% to Fire Resistance`;
export const PRICE_MAGIC = item("Helmets", "Magic", "Sturdy Iron Hat of Fire", "Iron Hat", ["+75 to maximum Life"]);
export const PRICE_NORMAL = item("Helmets", "Normal", "Iron Hat", "Iron Hat", [], ["Armour: 100"]).replace(/\n--------\n$/, "");
export const PRICE_QUEST = `Item Class: Quest Items
Rarity: Quest
Sun Fragment
--------
Cannot be traded`;
export const PRICE_CURRENCY = `Item Class: Stackable Currency
Rarity: Currency
Divine Orb
--------
Stack Size: 3/20`;
export const PRICE_GEM = `Item Class: Skill Gems
Rarity: Gem
Spark
--------
Lightning, Spell
Level: 14`;
