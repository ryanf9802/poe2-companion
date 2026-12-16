/**
 * The game's own lists a player asks about (areas, skills and supports, keywords, runes, uniques, ascendancies, passives,
 * classes), built from the repoe-fork/poe2 export next to the mods and bases (decision 0022). Held in `data/game-tables.json`.
 */

export type Cell = string | number | boolean | string[] | null;
export type Row = Record<string, Cell>;

export const TABLE_SCHEMA = 3;

export interface FieldDef {
  type: "string" | "number" | "boolean" | "list";
  about: string;
}

export interface TableDef {
  about: string;
  fields: Record<string, FieldDef>;
  /** Fields shown by default in a list (the row's name is always first). */
  summary: string[];
}

const s = (about: string): FieldDef => ({ type: "string", about });
const n = (about: string): FieldDef => ({ type: "number", about });
const b = (about: string): FieldDef => ({ type: "boolean", about });
const l = (about: string): FieldDef => ({ type: "list", about });

/** What each table holds. The tool's description and its input checks are generated from this, so they can't drift from the data. */
export const TABLE_DEFS = {
  areas: {
    about:
      "Places in the game: campaign areas, towns, side areas of the acts (such as the Kalguuran and Abyss ones) and endgame maps. Hideouts, developer areas and duplicate ids of one place are already left out.",
    summary: ["kind", "act", "level", "waypoint", "town"],
    fields: {
      name: s("Area name"),
      id: s("The game's id for it"),
      kind: s('"campaign" (the main story areas, towns included), "side" (side areas of acts 1-6), "endgame" (endgame areas other than maps) or "map"'),
      act: n("Act 1-6, empty for endgame areas and maps"),
      level: n("Area level"),
      waypoint: b("Has a waypoint (towns have one too)"),
      town: b("Is a town"),
      bosses: n("Number of boss monsters listed for it"),
      connections: l("Names of the areas it connects to"),
      parentTown: s("Town it belongs to"),
    },
  },
  skills: {
    about:
      "Every released skill gem, spirit gem and support gem, one row each (tiers such as Brutality II are separate rows). Unused, removed and test gems are already left out.",
    summary: ["kind", "color", "attribute", "tags"],
    fields: {
      name: s("Gem name, with its tier for supports (Efficiency II)"),
      kind: s('"skill", "spirit" (a meta gem, which reserves Spirit to work, such as Cast on Critical) or "support". Skills with a reservation, like banners and heralds, are "skill"'),
      lineage: b("A lineage support gem"),
      source: s('"gem" (a gem that drops or is bought), "ascendancy" (granted by an ascendancy), "item" (granted by a unique item), "triggered" (only triggered by something) or "weapon" (a weapon\'s basic attack)'),
      color: s("red, green, blue or white"),
      attribute: s("The attribute it needs: Strength, Dexterity, Intelligence or a pair such as Strength/Dexterity"),
      tags: l("Tags such as Spell, Attack, Fire, AoE, Projectile, Minion"),
      weapons: l("Weapon types its tags name (Sword, Bow...); empty when none"),
      description: s("The gem's description (for supports, what it supports and does)"),
      castTime: n("Cast or use time in seconds"),
      critChance: n("Base critical hit chance in percent"),
      cooldown: n("Cooldown in seconds"),
      cost: s("Cost text, such as '5 Mana at level 1, 56 at level 20'"),
      manaCost: n("Mana cost at level 1"),
      manaCost20: n("Mana cost at level 20"),
      spirit: n("Spirit reserved (at level 20 when it changes with level)"),
      reservation: s("Reservation text, such as '30 Spirit'"),
      costMultiplier: n("For supports: the percentage of cost the support multiplies the skill's cost by (120 = 20% more)"),
      appliesTo: l("For supports: the skill types it can support (empty: any)"),
      excludes: l("For supports: the skill types it can't support"),
      stats: s("What the gem does that doesn't depend on level, from the game's own text"),
      level1: s("Key numbers at gem level 1"),
      level10: s("Key numbers at gem level 10"),
      level20: s("Key numbers at gem level 20"),
      quality: s("What 20% quality adds, when the gem has it"),
      recommendedSupports: l("The supports the game itself recommends for this skill, in the game's order (a suggestion, not a measured best). Removed gems are left out"),
      removed: s("Set when the game can no longer give this gem (the game version it was removed in, from the patch notes): it can't be obtained, so never suggest it. Empty for gems that can be had"),
      removedNote: s("The patch notes or wiki line that says it was removed"),
    },
  },
  keywords: {
    about: "The game's own definitions of terms (ailments, mechanics, resources, limits). The exact wording the game shows on hover.",
    // A search by name returns the definitions themselves: a list of bare names made a model go to the wiki for "how long does Freeze last".
    summary: ["definition"],
    fields: {
      name: s("The term"),
      definition: s("The game's definition"),
    },
  },
  augments: {
    about: "Runes, soul cores, idols and other things that go in item sockets, with what they do on each kind of item.",
    summary: ["type", "requiredLevel"],
    fields: {
      name: s("Name"),
      type: s("Rune, Soul Core, Idol, Abyssal Eye or Congealed Mist"),
      requiredLevel: n("Level needed to use it"),
      limit: s("Limit on how many can be used, when there is one"),
      appliesTo: l("Item categories it can go in (Body Armour, Martial Weapon, ...)"),
      effects: s("What it does for each category, and the bonded effect where it has one"),
      removed: s("Set when it can no longer be obtained (the game version, from the patch notes). Empty otherwise"),
      removedNote: s("The patch notes line that says so"),
    },
  },
  uniques: {
    about: "Unique items: names and item classes only (the game data holds no mods or base types for them; use the wiki for those).",
    summary: ["class"],
    fields: {
      name: s("Name"),
      class: s("Item class, such as Body Armour or Ring"),
      removed: s("Set when the item can no longer be obtained (the game version, from the patch notes). Empty otherwise"),
      removedNote: s("The patch notes line that says so"),
    },
  },
  ascendancies: {
    about: "Ascendancy classes with their base class and notable passives. Unused ones are left out.",
    summary: ["class", "notableCount"],
    fields: {
      name: s("Ascendancy name"),
      class: s("The class it belongs to"),
      notables: l("Names of its notable passives"),
      notableCount: n("How many notable passives it has"),
    },
  },
  passives: {
    about:
      "Keystones and notable passives of the passive tree, and the notables of each ascendancy. `access` says who can take one: some notables are hidden passives only an Oracle with The Unseen Path can take, and some exist only by instilling an amulet; lists leave the Oracle-only ones out unless asked. The effect text comes from Path of Building's tree data where it has the passive, else is rebuilt from item modifier wording, so a few effects have none (text is empty); a search of the text can't see those.",
    summary: ["kind", "access", "ascendancy", "text"],
    fields: {
      name: s("Passive name"),
      kind: s('"keystone" or "notable"'),
      access: s('"normal" (on the passive tree for anyone who can reach it), "oracle only" (a hidden passive that only an Oracle with the Oracle\'s The Unseen Path can take; no other class can) or "off the tree" (one of the notables that are not on the passive tree at all and can be had only by instilling an amulet. Ordinary tree notables can be instilled too, so this is NOT the list of notables that can be instilled)'),
      ascendancy: s("The ascendancy it belongs to, empty for the main tree"),
      class: s("The class of that ascendancy"),
      text: s("What it does"),
    },
  },
  emotions: {
    about:
      "Liquid emotions (distilled emotions): currency used at The Withered Willow to instil an amulet with a notable passive, or applied to a jewel to add a crafted modifier. One row per emotion; `ancientName` is its Time-Lost version, which works on Time-Lost Jewels and isn't counted again. Unreleased ones are left out. The game data gives each its tier name and the level it first drops at, not a strength order.",
    summary: ["tier", "emotion", "dropLevel"],
    fields: {
      name: s("Item name, such as Liquid Despair"),
      emotion: s("The emotion, such as Despair"),
      tier: s('The tier named in the item name: "Diluted", "Standard" (no prefix), "Concentrated" or "Potent". This is a name, not an order of strength'),
      dropLevel: n("Level it first drops at"),
      ancientName: s("Name of its Time-Lost version"),
      effect: s("What it does"),
    },
  },
  classes: {
    about: "The player classes with their starting attributes and ascendancies. Classes that have no released ascendancy are left out.",
    summary: ["strength", "dexterity", "intelligence", "ascendancies"],
    fields: {
      name: s("Class name"),
      strength: n("Starting Strength"),
      dexterity: n("Starting Dexterity"),
      intelligence: n("Starting Intelligence"),
      life: n("Starting Life"),
      mana: n("Starting Mana"),
      primaryAttribute: s("The attribute the class starts highest in, or a pair when tied"),
      ascendancies: l("Its ascendancies"),
    },
  },
} as const satisfies Record<string, TableDef>;

export type TableName = keyof typeof TABLE_DEFS;
export const TABLE_NAMES = Object.keys(TABLE_DEFS) as TableName[];

export interface GameTablesFile {
  /** The Jeweller's Orbs that set a skill gem's support sockets, read from the base items (src/engine/gem/sockets.ts). Absent in older files. */
  socketOrbs?: Array<{ name: string; sockets: number }>;
  schema: typeof TABLE_SCHEMA;
  gameVersion: string;
  source: string;
  builtAt: string;
  tables: Record<TableName, Row[]>;
  /** How many raw entries each cleaning rule removed, by table and rule. For the build log and the tests. */
  dropped: Record<string, Record<string, number>>;
  /** Where the passives' effect text came from (decision 0022), for the build log and the tests. Absent in files built before. */
  passiveText?: PassiveTextReport;
}

export interface PassiveTextReport {
  total: number;
  /** Passives with effect text from Path of Building's tree data, which version of the tree that was, and how many have none. */
  fromPob: number;
  rebuilt: number;
  none: number;
  pobVersion: string | null;
  /** Passives where Path of Building's numbers differ from the export's: the export's wording (or none) is used instead. */
  disagreements: number;
  /** Why Path of Building's text wasn't used at all, when it wasn't. */
  note?: string;
}
