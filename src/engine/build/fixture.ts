import type { GameTablesFile, Row } from "../data/tables";
import type { StoredNode } from "../data/trees";
import { GameTables } from "../data/tablesQuery";

// A made-up passive tree and tables for the build tests: nothing here is real game data. The tree:
//
//   Duelist(1) - 2 - 3 - Blazing Test(4) - 5 - Roar Test(6)        fire and ignite; warcry. Close together: one cluster of 5 points
//        |       \- Axe Test(7)    \- Spell Test(8)                  an axe passive and a spell passive (can't work for a sword attack build)
//        |
//        +- 20 - 21 - 22 - 23 - Far Fire(24)                          fire damage per rage, far away: its own cluster of 5 points
//        +- Hard Skin(30)     armour per rage, 1 point
//        +- Dodgy(31)         evasion, 1 point
//        +- Life Test(32)     maximum life, 1 point
//        +- Iron Reflexes(33) keystone
//   Testmaster(40) ascendancy start - Echo Strike(41), Ice Test(42), Bespoke(43)

const node = (hash: number, name: string, kind: string, links: number[], area = "", free = false): StoredNode => [hash, name, kind, area, 0, links, free ? 1 : 0];

const NODES: StoredNode[] = [
  node(1, "Duelist", "small", [2, 20, 30, 31, 32, 33]),
  node(2, "Mere Strength", "small", [1, 3, 7, 8]),
  node(3, "Mere Dexterity", "small", [2, 4]),
  node(4, "Blazing Test", "notable", [3, 5]),
  node(5, "Mere Fortitude", "small", [4, 6]),
  node(6, "Roar Test", "notable", [5]),
  node(7, "Axe Test", "notable", [2]),
  node(8, "Spell Test", "notable", [2]),
  node(20, "Mere Speed", "small", [1, 21]),
  node(21, "Mere Reach", "small", [20, 22]),
  node(22, "Mere Might", "small", [21, 23]),
  node(23, "Mere Spirit", "small", [22, 24]),
  node(24, "Far Fire", "notable", [23]),
  node(30, "Hard Skin", "notable", [1]),
  node(31, "Dodgy", "notable", [1]),
  node(32, "Life Test", "notable", [1]),
  node(33, "Iron Reflexes", "keystone", [1]),
  node(40, "Testmaster", "ascendancy start", [41, 42, 43], "Testmaster", true),
  node(41, "Echo Strike", "notable", [40], "Testmaster"),
  node(42, "Ice Test", "notable", [40], "Testmaster"),
  node(43, "Bespoke", "notable", [40], "Testmaster"),
];

const passive = (name: string, kind: string, hash: number, statIds: string[], text: string, extra: Row = {}): Row => ({ name, kind, access: "normal", ascendancy: null, class: null, text, copies: 1, statIds, nodes: [String(hash)], ...extra });
const asc = (name: string, hash: number, statIds: string[], text: string): Row => passive(name, "notable", hash, statIds, text, { ascendancy: "Testmaster", class: "Duelist" });

export const FIXTURE_PASSIVES: Row[] = [
  passive("Blazing Test", "notable", 4, ["fire_damage_+%", "ignite_chance_+%"], "20% increased Fire Damage; 20% increased Chance to Ignite"),
  passive("Roar Test", "notable", 6, ["warcry_speed_+%"], "25% increased Warcry Speed"),
  passive("Axe Test", "notable", 7, ["maximum_rage_+_while_wielding_axe"], "+10 to Maximum Rage while wielding an Axe"),
  passive("Spell Test", "notable", 8, ["spell_damage_+%"], "30% increased Spell Damage"),
  passive("Far Fire", "notable", 24, ["fire_damage_+%_per_rage"], "Every Rage also grants 1% increased Fire Damage"),
  passive("Hard Skin", "notable", 30, ["armour_+%_per_rage"], "Every Rage also grants 1% increased Armour"),
  passive("Dodgy", "notable", 31, ["evasion_rating_+%"], "30% increased Evasion Rating"),
  passive("Life Test", "notable", 32, ["maximum_life_+%"], "10% increased maximum Life"),
  passive("Iron Reflexes", "keystone", 33, ["keystone_iron_reflexes"], "Converts all Evasion Rating to Armour"),
  asc("Echo Strike", 41, ["strike_damage_+%"], "30% increased Damage with Strikes"),
  asc("Ice Test", 42, ["cold_damage_+%"], "30% increased Cold Damage"),
  asc("Bespoke", 43, ["ascendancy_testmaster_bespoke"], "Warcries Empower an additional Attack"),
];

const skill = (name: string, tags: string[], weapons: string[] = [], description = "", stats = ""): Row => ({ name, kind: "skill", tags, weapons, description, stats, removed: null });

export const FIXTURE_FILE: GameTablesFile = {
  schema: 10,
  gameVersion: "0.0.0.0",
  source: "test",
  builtAt: "2026-01-01T00:00:00.000Z",
  dropped: {},
  tables: {
    areas: [],
    skills: [
      skill("Cinder Slash", ["Attack", "Sword", "Melee", "Strike", "AoE", "Fire"], ["Sword"], "Strike enemies with a burning blade.", ""),
      skill("Raise Husk", ["Minion", "Spell", "Duration"], [], "Summon a husk.", ""),
      skill("Frost Needle", ["Spell", "Projectile", "Cold"], [], "Fire a needle of ice.", ""),
    ],
    keywords: [],
    augments: [],
    uniques: [],
    ascendancies: [{ name: "Testmaster", class: "Duelist", notables: ["Echo Strike", "Ice Test", "Bespoke"], notableCount: 3, passives: [], passiveCount: 3 }],
    passives: FIXTURE_PASSIVES,
    emotions: [],
    atlas_passives: [],
    items: [],
    classes: [{ name: "Duelist", strength: 1, dexterity: 1, intelligence: 1, life: 1, mana: 1, primaryAttribute: "Strength", ascendancies: ["Testmaster"] },
      { name: "Mercenary", strength: 1, dexterity: 1, intelligence: 1, life: 1, mana: 1, primaryAttribute: "Dexterity", ascendancies: [] },
    ],
  } as unknown as GameTablesFile["tables"],
  trees: { passive: { roots: [{ hash: 1, name: "Duelist", classes: ["Duelist", "Mercenary"] }], nodes: NODES } },
};

export const fixtureTables = (): GameTables => new GameTables(FIXTURE_FILE);
