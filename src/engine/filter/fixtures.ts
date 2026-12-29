import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

// Small filters written for the tests, the app test and the evals. They follow the layout of a real online filter (a header, numbered
// sections, a $tier tag on each block) but are not copied from one. Written only into a throwaway folder, never the game's.

export const FIXTURE_FILTER = `#Online Item Filter
#name:Fixture-2semistr-PoE2
#version:1.0.0
#realm:poe2
#filterVersion:9.9.1.test
#filterType:Normal
#lastUpdate:2026-12-01T10:00:00Z
#===================================
# Fixture filter for tests
#===================================
# VERSION:  9.9.1.test
# TYPE:     2-SEMI-STRICT
# STYLE:    DEFAULT
# AUTHOR:   Test Author

#===================================
# [[0100]] Currency
#===================================
Show # $type->currency $tier->divine
	Class == "Stackable Currency"
	BaseType == "Divine Orb"
	SetFontSize 45
	PlayAlertSound 1 300

Show # $type->currency $tier->bigstack
	Class == "Stackable Currency"
	StackSize >= 10
	SetFontSize 38

#===================================
# [[0200]] Rare Decorators
#===================================
Show # $type->decorators $tier->widerares
	Rarity Rare
	Width >= 2
	SetBorderColor 220 220 0
	Continue

#===================================
# [[0300]] Gear
#===================================
Show # $type->gear $tier->exactbase
	BaseType == "Gallant Helm"
	Rarity Rare
	SetFontSize 40

Show # $type->gear $tier->goodbelts
	Class "Belts"
	Rarity Magic
	ItemLevel >= 70
	SetFontSize 36

#===================================
# [[0400]] Hiding Rules
#===================================
Hide # $type->hiding $tier->lowjewellery
	Rarity <= Magic
	Class == "Rings" "Amulets" "Belts"
	AreaLevel >= 65
	Corrupted False

Hide # $type->hiding $tier->socketless
	Rarity Normal
	Class "Sword"
	Sockets < 2
	ItemLevel < 40

#===================================
# [[0900]] Everything else
#===================================
Show # $type->rest $tier->default
	SetFontSize 30
`;

export const FIXTURE_CONFIG = `[UI]
some_other_key=1
item_filter=ER174xSj
item_filter_loaded_successfully=ER174xSj
[Game]
language=English
`;

export const FIXTURE_ONLINE_ID = "ER174xSj";

/** The currency the fixture filter shows. */
export const DIVINE_ORB = `Item Class: Stackable Currency
Rarity: Currency
Divine Orb
--------
Stack Size: 1/10
--------
Randomises the numeric values of the random modifiers on an item
--------
Shift click to unstack`;

export const NORMAL_IRON_RING = `Item Class: Rings
Rarity: Normal
Iron Ring
--------
Requires: Level 8
--------
Item Level: 70
--------
Adds 1 to 4 Physical Damage to Attacks (implicit)`;

export const MAGIC_BELT = `Item Class: Belts
Rarity: Magic
Sturdy Leather Belt of the Fox
--------
Requires: Level 20
--------
Item Level: 72
--------
+30 to maximum Life`;

/** The fixture filter as a followed filter of a NeverSink-style name: the strictness only in the name, as on a filter whose header has no TYPE line. */
const asNamed = (name: string): string => FIXTURE_FILTER.replace("#name:Fixture-2semistr-PoE2", `#name:${name}`).replace(/^# (TYPE|AUTHOR):.*\n/gm, "");

export interface FixtureFolder {
  config?: string;
  /** File name to text, relative to the folder. */
  files: Record<string, string>;
}

export const FIXTURE_FOLDERS: Record<string, FixtureFolder> = {
  /** The player follows an online filter: the usual case. */
  online: { config: FIXTURE_CONFIG, files: { [`OnlineFilters/${FIXTURE_ONLINE_ID}`]: FIXTURE_FILTER } },
  /** A local filter file picked in the game. */
  local: { config: "item_filter=My Filter.filter\nitem_filter_loaded_successfully=My Filter.filter\n", files: { "My Filter.filter": FIXTURE_FILTER.replace(/^#.*\n/gm, (l) => (/^#(name|version|realm|filterVersion|filterType|lastUpdate|Online)/.test(l) ? "" : l)) } },
  /** A followed filter whose name carries NeverSink's tag for Semi-Strict. */
  neversinkSemi: { config: FIXTURE_CONFIG, files: { [`OnlineFilters/${FIXTURE_ONLINE_ID}`]: asNamed("NeverSink-2semistr-PoE2") } },
  /** The same at Very Strict. */
  neversinkVeryStrict: { config: FIXTURE_CONFIG, files: { [`OnlineFilters/${FIXTURE_ONLINE_ID}`]: asNamed("NeverSink-4verystr-PoE2") } },
  /** The game has not been run: no config at all. */
  missing: { files: {} },
  /** No filter selected. */
  none: { config: "item_filter=\nitem_filter_loaded_successfully=\n", files: {} },
};

/** Write a fixture into `dir` (a temp folder). The only place a fixture is written, and never the game's folder. */
export function writeFixtureFolder(dir: string, fixture: FixtureFolder): void {
  mkdirSync(dir, { recursive: true });
  if (fixture.config !== undefined) writeFileSync(path.join(dir, "poe2_production_Config.ini"), fixture.config);
  for (const [name, text] of Object.entries(fixture.files)) {
    const file = path.join(dir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}
