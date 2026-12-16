import { GameDataIndex } from "../data/gamedata";
import type { BaseItem, GameData, ModDef } from "../data/types";

// A small, invented game: the ladder shapes matter here, not the real numbers.
export const base = (name: string, itemClass: string, tags: string[], level: number): BaseItem => ({ name, itemClass, tags, dropLevel: level, requirements: { level, str: 0, dex: 0, int: 0 }, props: {}, implicits: [] });
export const mod = (id: string, type: string, generation: "prefix" | "suffix", requiredLevel: number, text: string, weights: Array<[string, number]>): ModDef => ({ id, name: id, generation, domain: "item", type, groups: [type], requiredLevel, weights, stats: [], text });
export const ladder = (type: string, generation: "prefix" | "suffix", text: (lo: number) => string, rungs: Array<[number, number]>, weights: Array<[string, number]>): ModDef[] =>
  rungs.map(([lvl, lo], i) => mod(`${type}${i + 1}`, type, generation, lvl, text(lo), weights));

export const DATA: GameData = {
  gameVersion: "9.9.9.9",
  source: "test",
  builtAt: "2026-01-01",
  implicits: {},
  bases: [
    base("Iron Hat", "Helmet", ["str_armour", "helmet", "armour", "default"], 1),
    base("Steel Hat", "Helmet", ["str_armour", "helmet", "armour", "default"], 50),
    base("Hide Cap", "Helmet", ["dex_armour", "helmet", "armour", "default"], 1),
    base("Ring", "Ring", ["ring", "default"], 0),
    base("Rusted Blade", "Two Hand Sword", ["weapon", "two_hand_sword", "default"], 1),
    base("Short Bow", "Bow", ["weapon", "bow", "default"], 1),
  ],
  mods: [
    // life: rolls on armour helmets and rings; ten per tier so the numbers are easy to read
    ...ladder("Life", "prefix", (lo) => `+(${lo}-${lo + 9}) to maximum Life`, [[1, 10], [20, 30], [40, 50], [60, 70], [80, 90]], [["armour", 1], ["ring", 1]]),
    // weapons: swords and bows both roll physical damage, only bows roll the bow stat
    ...ladder("PhysDamage", "prefix", (lo) => `(${lo}-${lo + 9})% increased Physical Damage`, [[1, 10], [30, 40], [60, 70]], [["weapon", 1]]),
    mod("BowSpeed1", "BowSpeed", "suffix", 1, "(5-8)% increased Attack Speed with Bows", [["bow", 1], ["default", 0]]),
    // fire resistance
    ...ladder("FireRes", "suffix", (lo) => `+(${lo}-${lo + 4})% to Fire Resistance`, [[1, 5], [20, 15], [40, 25], [60, 35]], [["armour", 1], ["ring", 1]]),
    // a hybrid with the same life line must not set the ladder
    mod("Hybrid1", "ArmourLife", "prefix", 70, "(80-90)% increased Armour\n+(300-310) to maximum Life", [["armour", 1]]),
    // movement speed only rolls on boots: not on a helmet
    mod("Move1", "MoveSpeed", "prefix", 1, "30% increased Movement Speed", [["boots", 1]]),
    // only for evasion bases
    mod("Eva1", "Evasion", "prefix", 1, "+(10-20) to Evasion Rating", [["dex_armour", 1], ["default", 0]]),
    // a stat whose first listed tag blocks it: the first matching tag decides (weight 0 for armour)
    mod("Blocked1", "Blocked", "suffix", 1, "+(1-2) to Strength", [["str_armour", 0], ["armour", 1]]),
    // multi-number lines can't be a row
    mod("Adds1", "Adds", "prefix", 1, "Adds (2-3) to (5-6) Fire Damage", [["armour", 1]]),
    // a stat that needs level 70
    mod("High1", "High", "suffix", 70, "+(5-6) to Spirit", [["armour", 1]]),
  ],
};
export const index = new GameDataIndex(DATA);


export const HELMET_TEXT = (life: number, fire: number): string => `Item Class: Helmets
Rarity: Rare
Doom Crown
Iron Hat
--------
Armour: 100
--------
Requires: Level 1
--------
Item Level: 50
--------
+${life} to maximum Life
+${fire}% to Fire Resistance`;
