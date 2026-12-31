/**
 * The game's own lists a player asks about (areas, skills and supports, keywords, runes, uniques, ascendancies, passives,
 * classes), built from the repoe-fork/poe2 export next to the mods and bases (decision 0022). Held in `data/game-tables.json`.
 */

import type { StoredTree } from "./trees";

export type Cell = string | number | boolean | string[] | null;
export type Row = Record<string, Cell>;

export const TABLE_SCHEMA = 10;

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
      kind: s('"campaign" (towns too), "side", "endgame", "map", "trial" or "league" (mechanic instance)'),
      mechanic: s("Our name, from file folders"),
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
    summary: ["kind", "tier", "color", "attribute", "tags"],
    fields: {
      name: s("Gem name, with its tier for supports (Efficiency II)"),
      kind: s('"skill", "spirit" (a meta gem, which reserves Spirit to work, such as Cast on Critical) or "support". Skills with a reservation, like banners and heralds, are "skill"'),
      tier: n("Lowest level of uncut gem that cuts it: answers 'what level gem do I need for X'. Not the gem's level or a character level"),
      cutFrom: s("The uncut gem and level that cut it. Empty (like tier) when none does: it comes from elsewhere"),
      characterLevel: n("Character level needed to use it at gem level = tier (wiki's Gemcutting page); higher gem levels need more. Empty: not known"),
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
      removed: s("Version it was removed in; empty if obtainable"),
      removedNote: s("The line that says so"),
    },
  },
  keywords: {
    about: "The game's own definitions of terms (ailments, mechanics, resources, limits). The exact wording the game shows on hover.",
    // A search by name returns the definitions themselves: a list of bare names made a model go to the wiki for "how long does Freeze last".
    summary: ["definition"],
    fields: {
      name: s("The term"),
      definition: s("The game's definition"),
      removed: s("Version its last source was removed in; empty otherwise"),
      removedNote: s("What removed it"),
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
      removed: s("Version it was removed in; empty if obtainable"),
      removedNote: s("The line that says so"),
    },
  },
  uniques: {
    about: "Unique items: base type, source and the current version's modifiers with ranges, as (120-160)% (from Path of Building's item data). Variant lines end [Variant].",
    summary: ["class", "base", "mods"],
    fields: {
      name: s("Name"),
      class: s("Item class, such as Body Armour or Ring"),
      base: s("Base type, such as Iron Cuirass"),
      source: s('League or drop source, such as "League: Dawn of the Hunt"'),
      implicits: l("Implicit modifiers"),
      mods: l("Explicit modifiers, with ranges"),
      removed: s("Version it was removed in; empty if obtainable"),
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
      passives: l("Every passive it has: notables, choice options and small passives"),
      passiveCount: n("How many passives it has in all"),
    },
  },
  passives: {
    about:
      "Every named passive of the passive tree and of each ascendancy: keystones, notables, small passives, the options of a choice (a choice names its options, an option its choice) and jewel sockets. Lists, counts and text searches mean keystones and notables unless the filter names another kind. `access` says who can take one: some notables are hidden passives only an Oracle with The Unseen Path can take, and some exist only by instilling an amulet; lists leave the Oracle-only ones out unless asked. The effect text comes from Path of Building's tree data where it has the passive, else is rebuilt from item modifier wording, so a few effects have none (text is empty); a search of the text can't see those.",
    summary: ["kind", "access", "ascendancy", "text"],
    fields: {
      name: s("Passive name"),
      kind: s('"keystone", "notable", "small", "choice option" (one of the passives a choice such as Traditions of Combat offers) or "jewel socket"'),
      options: l("For a choice: the names of the passives it offers"),
      parent: s("For a choice option: the choice it belongs to"),
      copies: n("How many places in the tree have this same passive (small ones repeat; 67 are jewel sockets)"),
      access: s('"normal" (on the passive tree for anyone who can reach it), "oracle only" (a hidden passive that only an Oracle with the Oracle\'s The Unseen Path can take; no other class can) or "off the tree" (one of the notables that are not on the passive tree at all and can be had only by instilling an amulet. Ordinary tree notables can be instilled too, so this is NOT the list of notables that can be instilled)'),
      ascendancy: s("The ascendancy it belongs to, empty for the main tree"),
      class: s("The class of that ascendancy"),
      text: s("What it does"),
    },
  },
  emotions: {
    about:
      "Liquid emotions (distilled emotions): currency used at The Withered Willow to instil an amulet with a notable passive, or applied to a jewel to add a crafted modifier. One row per emotion; `ancientName` is its Time-Lost version, which works on Time-Lost Jewels and isn't counted again. The game data gives each its tier name and the level it first drops at, not a strength order.",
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
  atlas_passives: {
    about:
      "The atlas passive tree: every named passive of the atlas (the main tree and the Expedition, Delirium, Abyss, Incursion, Breach and Ritual subtrees), with what it does and the passives it is connected to. A choice node says which options it offers when its text names them.",
    summary: ["kind", "subtree", "text"],
    fields: {
      name: s("Passive name"),
      kind: s('"keystone", "notable" or "small"'),
      subtree: s('"main" or the subtree it is in: Expedition, Delirium, Abyss, Incursion, Breach or Ritual'),
      text: s("What it does"),
      options: l("For a choice node: the options its text names"),
      choice: b("A node that asks the player to choose a bonus"),
      connections: l("Names of the passives it is directly connected to"),
    },
  },
  items: {
    about:
      "Currency, omens, fragments, breachstones, incubators, uncut gems and other items that have a description in the game files, with their description and directions exactly as the game words them. `keywords` names the game terms the description links to (look them up in keywords: Forgemarks, Fractured Modifiers). Soul cores are in augments.",
    summary: ["class", "description"],
    fields: {
      name: s("Item name, such as Incurable Hide"),
      class: s("Item class, such as Stackable Currency or Omen"),
      description: s("What it does, as the game words it"),
      directions: s("How to use it"),
      dropLevel: n("Level it first drops at"),
      keywords: l("Game terms its description links to (names of keywords rows)"),
      removed: s("Version it was removed in; empty if obtainable"),
      removedNote: s("The line that says so"),
    },
  },
  mods: {
    about:
      "Every modifier an item can roll (prefixes, suffixes, desecrated), one row per tier: prefix or suffix, the item classes it rolls on, its tier on each (T1 best), the level it needs, its value range. All spawn weights are equal (no odds); no essence or corrupted modifiers. Jewels are classes \"Jewel\", \"Time-Lost Jewel\". For \"prefix or suffix\", \"which slots\", \"highest tier\", \"what rolls on X\": filter classes with contains.",
    summary: ["generation", "level", "text", "tiers"],
    fields: {
      name: s("The affix's name, such as Runner's"),
      id: s("The game's id for it"),
      text: s("What it does, with the range of its values, such as 10% increased Movement Speed"),
      generation: s('"prefix" or "suffix"'),
      kind: s('"normal" or "desecrated" (a desecrated modifier from the Abyss)'),
      level: n("Modifier level the item level must reach for it to roll"),
      classes: l("Item classes it can roll on (Boots, Gloves, Amulet, Body Armour, One Hand Sword...)"),
      tiers: l('Its tier on each class, such as "Boots T2 of 6"'),
      bases: l("Jewels: bases that roll it"),
      groups: l("Its modifier groups: an item can't have two modifiers of one group"),
    },
  },
  uncut_gems: {
    about: 'Where uncut gems drop (from the wiki): "what area/level do level N uncut gems start dropping". Area level is the drop level. Which gem a skill needs is skills.tier.',
    summary: ["gem", "gemLevel", "areaLevel", "earliestLeagueArea", "firstAreas"],
    fields: {
      name: s("Row name"),
      gem: s('"skill", "spirit" or "support"'),
      gemLevel: n("Uncut gem level"),
      areaLevel: n("Lowest area level dropping it"),
      areaLevels: s("Area levels dropping it"),
      earliestLeagueArea: s("Say it first if set"),
      firstAreas: l("First campaign areas that high (empty: endgame)"),
      note: s("Caveats"),
    },
  },
  classes: {
    about: "The player classes with their starting attributes and ascendancies.",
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
  /** The passive tree and atlas tree as graphs, for routes (src/engine/data/trees.ts). */
  trees?: { passive?: StoredTree; atlas?: StoredTree };
  /** Where the uniques' modifier text came from (decision 0022): for the build log and the tests. */
  uniqueText?: UniqueTextReport;
  /** Where the passives' effect text came from (decision 0022), for the build log and the tests. Absent in files built before. */
  passiveText?: PassiveTextReport;
  /** Why Path of Building couldn't say which passives the Time-Lost jewel modifiers go to, when it couldn't. */
  jewelNote?: string;
}

export interface UniqueTextReport {
  /** Uniques Path of Building's files hold, and how many of them the export has too. */
  pob: number;
  matched: number;
  /** Path of Building uniques the export doesn't list (not added: the export decides which exist). */
  notInExport: string[];
  note?: string;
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
