// The few game rules a gear review rests on. None is in the game data we hold, so each is one constant with its source (decision 0003).

/** Maximum resistances are soft capped at 75% by default (hard cap 90%). Source: the wiki's Resistance page, read 2026-12-15. */
export const RESISTANCE_CAP = 75;
/** "Characters receive a -10% penalty to elemental resistance at the start of each new act after the first." Same page. */
export const ACT_PENALTY = 10;
/** "By endgame, the cumulative penalty is -60% to all elemental resistances." Same page. */
export const ENDGAME_PENALTY = 60;

/**
 * What an Artificer's Orb adds a socket to: "an armour, martial weapon, wand, staff or sceptre" (the wiki's Artificer's Orb page, read
 * 2026-12-15). The game data holds no socket maximum per base, so a review says only that a socket could be added, never how many fit.
 */
export const SOCKETABLE_SLOTS: ReadonlySet<string> = new Set(["helmet", "bodyArmour", "gloves", "boots", "weapon"]);

/** A modifier is "low" when its tier is at least this many tiers below the best one the item's level allows. */
export const LOW_TIER_GAP = 3;
