// What we know about an area from its id. The table itself is game data (#65 builds it from world_areas.json in the
// repoe-fork export, versioned with the rest, see decision 0003); this file holds the interface and a stand-in that
// knows only what the id's shape says. The log's own name and level fill the rest.

export interface AreaInfo {
  id: string;
  name?: string;
  act?: number;
  /** The area level of a normal visit. The log's level wins: it is the level of the instance the player is in. */
  level?: number;
  town?: boolean;
  /** A hideout: town-like, not a campaign zone. */
  hideout?: boolean;
  waypoint?: boolean;
  bosses?: string[];
  /** Names of the areas it connects to. */
  connections?: string[];
}

export type AreaLookup = (id: string) => AreaInfo | undefined;

/** Ids that mean the player isn't in the world at all. */
const NOT_A_PLACE = new Set(["NULL", "CharacterSelect"]);
export const isNotAPlace = (id: string): boolean => NOT_A_PLACE.has(id);

/** The stand-in: act and town from the id's shape ("G6_1" is act 6; "G6_town" is act 6's town; "Hideout..." is a hideout). */
export const minimalAreaLookup: AreaLookup = (id) => {
  const campaign = /^G(\d+)_(town|\w+)$/.exec(id);
  if (campaign && !/WorldMap$/i.test(id)) return { id, act: Number(campaign[1]), ...(campaign[2] === "town" ? { town: true } : {}) };
  if (/^(Map)?Hideout/i.test(id) || id === "PersonalHideout") return { id, hideout: true };
  return undefined;
};

let lookup: AreaLookup = minimalAreaLookup;

/** #65's table replaces the stand-in by calling this once the game data is loaded. Pass nothing to go back to the stand-in. */
export function setAreaLookup(next: AreaLookup = minimalAreaLookup): void {
  lookup = next;
}

export function areaById(id: string): AreaInfo | undefined {
  return lookup(id) ?? minimalAreaLookup(id);
}
