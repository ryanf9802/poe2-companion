import type { ParsedItem } from "../item/types";

export type Slot = "weapon" | "offhand" | "helmet" | "bodyArmour" | "gloves" | "boots" | "amulet" | "ring" | "belt" | "charm" | "lifeFlask" | "manaFlask" | "utilityFlask" | "other";

export const SLOT_LABEL: Record<Slot, string> = {
  weapon: "weapon",
  offhand: "off-hand",
  helmet: "helmet",
  bodyArmour: "body armour",
  gloves: "gloves",
  boots: "boots",
  amulet: "amulet",
  ring: "ring",
  belt: "belt",
  charm: "charm",
  lifeFlask: "life flask",
  manaFlask: "mana flask",
  utilityFlask: "utility flask",
  other: "item",
};

const WEAPON = /^(One Hand|Two Hand|Bows?|Crossbows?|Quarterstaves|Staves|Staffs?|Spears?|Wands?|Sceptres?|Flails?|Claws?|Daggers?|Talismans?|Warstaves)/i;
const OFFHAND = /^(Shields?|Bucklers?|Quivers?|Foci|Focuses|Focus|Towers?|Targes?|Crest)/i;

/** The slot an item is worn in, from its item class ("Body Armours", "Talismans", "Life Flasks"). */
export function slotOf(item: ParsedItem): Slot {
  const c = item.itemClass.trim();
  if (/^Rings?$/i.test(c)) return "ring";
  if (/^Amulets?$/i.test(c)) return "amulet";
  if (/^Belts?$/i.test(c)) return "belt";
  if (/^Helmets?$/i.test(c)) return "helmet";
  if (/^Body Armou?rs?$/i.test(c)) return "bodyArmour";
  if (/^Gloves$/i.test(c)) return "gloves";
  if (/^Boots$/i.test(c)) return "boots";
  if (/^Charms?$/i.test(c)) return "charm";
  if (/^Life Flasks?$/i.test(c)) return "lifeFlask";
  if (/^Mana Flasks?$/i.test(c)) return "manaFlask";
  if (/Flasks?$/i.test(c)) return "utilityFlask";
  if (WEAPON.test(c)) return "weapon";
  if (OFFHAND.test(c)) return "offhand";
  return "other";
}

/** How many a character wears at once. A slot with no entry has no fixed number (charms depend on the belt; weapons on the weapon sets). */
export const SLOT_COUNT: Partial<Record<Slot, number>> = { helmet: 1, bodyArmour: 1, gloves: 1, boots: 1, amulet: 1, belt: 1, ring: 2 };

/** Slots that carry the defences and modifiers of the character, in the order a review lists them. */
export const WORN_ORDER: Slot[] = ["weapon", "offhand", "helmet", "bodyArmour", "gloves", "boots", "amulet", "ring", "belt"];
/** Charms and flasks only count while they are active or being drunk: their modifiers are not part of the character's sums. */
export const CONSUMABLE: ReadonlySet<Slot> = new Set(["charm", "lifeFlask", "manaFlask", "utilityFlask"]);
