// How many support sockets a skill gem has, and what changes it (#98). The orbs come from the game's base items, whose descriptions
// read "Sets a Skill Gem to have N Support Gem Sockets" (the tables build reads them, src/engine/data/tablesBuild.ts); the default below
// is only for an app without the tables file, and was read from those same descriptions on 2026-12-15 (game 1.0.0.4):
// Lesser Jeweller's Orb sets 3, Greater sets 4, Perfect sets 5, whatever the number was before.
// The wiki's Gem socket and Skill gem pages (2026-12-15) say a skill gem starts with 2 support sockets, has 2 to 5, and that corruption
// can change the number but never to more than 5.

export interface SocketOrb {
  name: string;
  /** The number of support sockets it sets the gem to. */
  sockets: number;
}

export const DEFAULT_SOCKET_ORBS: readonly SocketOrb[] = [
  { name: "Lesser Jeweller's Orb", sockets: 3 },
  { name: "Greater Jeweller's Orb", sockets: 4 },
  { name: "Perfect Jeweller's Orb", sockets: 5 },
];

/** Support sockets of a new skill gem. */
export const STARTING_SOCKETS = 2;

const SETS = /Sets a Skill Gem to have (\d+) Support Gem Sockets?/i;

/** The orbs described by a set of base items, fewest sockets first. Unreleased ones are left out. */
export function socketOrbsFrom(bases: Record<string, { name: string; release_state?: string; properties?: { description?: string | null } | null }>): SocketOrb[] {
  const orbs: SocketOrb[] = [];
  for (const b of Object.values(bases)) {
    const m = SETS.exec(b.properties?.description ?? "");
    if (m && (!b.release_state || b.release_state === "released")) orbs.push({ name: b.name.trim(), sockets: Number(m[1]) });
  }
  return orbs.sort((a, b) => a.sockets - b.sockets);
}

export const maxSockets = (orbs: readonly SocketOrb[]): number => Math.max(...orbs.map((o) => o.sockets), STARTING_SOCKETS);

/** "3 support sockets now (the most is 5). Greater Jeweller's Orb sets 4, Perfect Jeweller's Orb sets 5." One line, for the gem the player holds. */
export function socketLine(current: number, orbs: readonly SocketOrb[] = DEFAULT_SOCKET_ORBS): string {
  const max = maxSockets(orbs);
  const now = `${current} support socket${current === 1 ? "" : "s"} now`;
  const higher = orbs.filter((o) => o.sockets > current);
  if (current >= max) return `Support sockets: ${now}, the most a gem can have (${max}).`;
  return `Support sockets: ${now} (the most is ${max}). ${higher.map((o) => `${o.name} sets ${o.sockets}`).join(", ")}.`;
}

/** For the full facts: how the orbs behave. */
export function socketNote(orbs: readonly SocketOrb[] = DEFAULT_SOCKET_ORBS): string {
  return `A skill gem starts with ${STARTING_SOCKETS} support sockets. A Jeweller's Orb sets the number (${orbs.map((o) => `${o.name}: ${o.sockets}`).join(", ")}), whatever it was before, so a gem can always go up to the next number. Corruption can also change it, but never above ${maxSockets(orbs)}.`;
}

/** For a skill looked up by name, with no gem attached: what is known without the player's gem. */
export function socketLineForSkill(orbs: readonly SocketOrb[] = DEFAULT_SOCKET_ORBS): string {
  return `Support sockets: the player's number for this gem isn't known (no gem attached). ${socketNote(orbs)}`;
}
