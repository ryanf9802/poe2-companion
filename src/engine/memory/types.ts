/** Bump when the stored shape changes, and add a step to `normalizeMemory`. */
export const MEMORY_VERSION = 1;

/** Equipment slots we track. Weapon sets 1 and 2 are separate. */
export const EQUIPMENT_SLOTS = [
  "weapon1",
  "offhand1",
  "weapon2",
  "offhand2",
  "helmet",
  "bodyArmour",
  "gloves",
  "boots",
  "amulet",
  "ring1",
  "ring2",
  "belt",
  "lifeFlask",
  "manaFlask",
  "charm1",
  "charm2",
  "charm3",
] as const;
export type EquipmentSlot = (typeof EQUIPMENT_SLOTS)[number];

/** Companion preferences: a short fixed list, there is no free-form place. */
export const PREFERENCE_KEYS = ["league", "playMode", "hardcore", "budget", "answerStyle"] as const;
export type PreferenceKey = (typeof PREFERENCE_KEYS)[number];

export const BUILD_KEYS = ["archetype", "ascendancy", "mainSkill", "defences", "playstyle"] as const;
export type BuildKey = (typeof BUILD_KEYS)[number];

export const PASSIVE_KEYS = ["keystones", "notables", "goals"] as const;
export type PassiveKey = (typeof PASSIVE_KEYS)[number];

/** `upgrade:<slot>` is an upgrade wanted for one slot. */
export type GoalKey = "budget" | "content" | `upgrade:${EquipmentSlot}`;
export const GOAL_KEYS: GoalKey[] = ["budget", "content", ...EQUIPMENT_SLOTS.map((s): GoalKey => `upgrade:${s}`)];

/** Sections in the order they are shown. Preferences belong to the companion, the rest to a character. */
export const SECTIONS = ["preferences", "build", "equipment", "skills", "passives", "goals"] as const;
export type Section = (typeof SECTIONS)[number];
export const CHARACTER_SECTIONS: Section[] = ["build", "equipment", "skills", "passives", "goals"];

export type Source = "shown" | "told";

interface EntryBase {
  /**
   * Equipment: the raw copied item text, re-parsed on use. Skills: the raw gem text, or the skill's name when it can't
   * be copied (an attack a weapon gives). Anything else: short text.
   */
  value: string;
  /** Epoch ms when it was learned or last confirmed. */
  learnedAt: number;
  /** The character's level then, when known. */
  level?: number;
  /** "shown": the item was attached. "told": the player said it. */
  source: Source;
  /** The player's own words that back a told entry. Never sent to the model. */
  quote?: string;
}

/** One remembered fact in its fixed place. There is deliberately no miscellaneous section. */
export type Entry = EntryBase &
  (
    | { section: "preferences"; key: PreferenceKey }
    | { section: "build"; key: BuildKey }
    | { section: "equipment"; key: EquipmentSlot }
    | {
        section: "skills";
        /** Skill name (lower case) plus `@1` or `@2` for a weapon set, so Sword Slash can exist once per set. */
        key: string;
        name: string;
        weaponSet?: 1 | 2;
        /** Names of the supports in its sockets, in order. */
        supports: string[];
        /** When the supports were learned. Kept when the skill is saved again without them, so they age on their own. */
        supportsAt: { learnedAt: number; level?: number; source: Source };
        /** True when `value` is a copied gem. */
        copied: boolean;
      }
    | { section: "passives"; key: PassiveKey }
    | { section: "goals"; key: GoalKey }
  );

/** Entries by id (`section:key`). */
export type Entries = Record<string, Entry>;

export interface CharacterMemory {
  name: string;
  className: string;
  level?: number;
  entries: Entries;
}

export interface MemoryFile {
  version: typeof MEMORY_VERSION;
  companion: Entries;
  characters: Record<string, CharacterMemory>;
  /** Facts learned before any character was known. They move to the first character that becomes known. */
  unassigned: Entries;
}

/** Whose memory an entry is in. */
export type Owner = { scope: "companion" } | { scope: "unassigned" } | { scope: "character"; name: string };

export function entryId(entry: { section: Section; key: string }): string {
  return `${entry.section}:${entry.key}`;
}

export function emptyMemory(): MemoryFile {
  return { version: MEMORY_VERSION, companion: {}, characters: {}, unassigned: {} };
}

export const SLOT_LABELS: Record<EquipmentSlot, string> = {
  weapon1: "Weapon (set 1)",
  offhand1: "Off-hand (set 1)",
  weapon2: "Weapon (set 2)",
  offhand2: "Off-hand (set 2)",
  helmet: "Helmet",
  bodyArmour: "Body armour",
  gloves: "Gloves",
  boots: "Boots",
  amulet: "Amulet",
  ring1: "Ring 1",
  ring2: "Ring 2",
  belt: "Belt",
  lifeFlask: "Life flask",
  manaFlask: "Mana flask",
  charm1: "Charm 1",
  charm2: "Charm 2",
  charm3: "Charm 3",
};

export const SECTION_TITLES: Record<Section, string> = {
  preferences: "Preferences",
  build: "Build",
  equipment: "Equipment",
  skills: "Skills",
  passives: "Passive tree",
  goals: "Goals",
};

export const KEY_LABELS: Record<PreferenceKey | BuildKey | PassiveKey | "budget" | "content", string> = {
  league: "League",
  playMode: "Trade or solo",
  hardcore: "Hardcore",
  budget: "Budget",
  answerStyle: "Answer style",
  archetype: "Archetype",
  ascendancy: "Ascendancy",
  mainSkill: "Main skill",
  defences: "Defences",
  playstyle: "Playstyle",
  keystones: "Keystones",
  notables: "Notables",
  goals: "Passive goals",
  content: "Content aimed at",
};

const FIXED: Record<string, EquipmentSlot[]> = {
  Helmets: ["helmet"],
  "Body Armours": ["bodyArmour"],
  Gloves: ["gloves"],
  Boots: ["boots"],
  Amulets: ["amulet"],
  Rings: ["ring1", "ring2"],
  Belts: ["belt"],
  "Life Flasks": ["lifeFlask"],
  "Mana Flasks": ["manaFlask"],
  Charms: ["charm1", "charm2", "charm3"],
};
const OFFHAND = /^(Shields|Bucklers|Quivers|Foci|Focuses)$/;
const WEAPON =
  /^(One Hand|Two Hand|Bows?|Crossbows?|Quarterstaves|Staves|Staffs?|Spears?|Wands?|Sceptres?|Flails?|Claws?|Daggers?|Talismans?|Warstaves)/;
const TWO_HANDED = /^(Two Hand|Bows?|Crossbows?|Quarterstaves|Staves|Staffs?|Warstaves|Talismans?)/;

/** Which slots an item class can go in, in the order they fill. Empty: not tracked. */
export function slotChoices(itemClass: string): EquipmentSlot[] {
  const fixed = FIXED[itemClass];
  if (fixed) return fixed;
  if (OFFHAND.test(itemClass)) return ["offhand1", "offhand2"];
  if (WEAPON.test(itemClass)) return ["weapon1", "weapon2"];
  return [];
}

/** Does a weapon of this class leave no room for this off-hand? Same rule as the profile: a bow takes a quiver. */
export function blocksOffhand(weaponClass: string, offhandClass?: string): boolean {
  if (!TWO_HANDED.test(weaponClass)) return false;
  if (/^Bows?$/.test(weaponClass)) return offhandClass !== undefined && !/^Quivers?$/.test(offhandClass);
  return true;
}

/** What an entry is called to the player: "Helmet", "Sword Slash (weapon set 2)", "Upgrade wanted: Boots". */
export function entryLabel(entry: Pick<Entry, "section" | "key"> & { name?: string; weaponSet?: 1 | 2 }): string {
  switch (entry.section) {
    case "equipment":
      return SLOT_LABELS[entry.key as EquipmentSlot] ?? entry.key;
    case "skills":
      return `${entry.name ?? entry.key}${entry.weaponSet ? ` (weapon set ${entry.weaponSet})` : ""}`;
    case "goals":
      return entry.key.startsWith("upgrade:")
        ? `Upgrade wanted: ${SLOT_LABELS[entry.key.slice(8) as EquipmentSlot] ?? entry.key}`
        : (KEY_LABELS[entry.key as keyof typeof KEY_LABELS] ?? entry.key);
    default:
      return KEY_LABELS[entry.key as keyof typeof KEY_LABELS] ?? entry.key;
  }
}
