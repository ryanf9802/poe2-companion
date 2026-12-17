import { FACET_BY_ID, labelOf, type BuildFacets } from "./facets";
import { GATES, readStat, normalise, type StatRead } from "./stats";

// Does a stat, and so a passive or a modifier, work for a build? Scored by one rule that can be said in a sentence (decision 0029): each facet a
// stat is about that the build has adds that facet's weight (half when the build only implies it); a stat that needs a facet the build
// lacks, in a respect of the build that is known, does nothing for it and is left out; generic stats (life, resistances, attributes) are
// defence or utility and never score as synergy.

export interface StatVerdict {
  score: number;
  domain: StatRead["domain"];
  /** Facets that gave the score, strongest first. */
  matched: string[];
  /** Why the stat can't work for the build, when it can't: "needs axes, and the build uses swords". */
  excluded?: { why: string; facet: string };
  /** A keystone of the build makes the stat pointless. */
  conflict?: string;
}

const KINDS_OF_DAMAGE = ["fire", "cold", "lightning"];

/** Whether the build has a facet a stat is about (an "elemental" build with no named element suits each of the three). */
function builds(facets: BuildFacets, id: string): boolean {
  if (facets.has(id)) return true;
  if (KINDS_OF_DAMAGE.includes(id) && facets.firm("elemental") && !KINDS_OF_DAMAGE.some((t) => facets.has(t))) return true;
  return false;
}

interface ConflictRule {
  keystone: string;
  applies: (read: StatRead, s: string) => boolean;
  why: string;
}

/**
 * The few places a keystone of the build makes a whole kind of stat pointless: its own text has to say so. Kept explicit and short on purpose.
 * Iron Reflexes is not one: "Converts all Evasion Rating to Armour" keeps the Evasion, as Armour (see `judgeStat`).
 */
const CONFLICTS: ConflictRule[] = [
  {
    keystone: "keystone:chaos_inoculation",
    applies: (_read, s) => /_maximum_life_(?!to_convert)/.test(s),
    why: "Chaos Inoculation sets maximum Life to 1, so bonuses to Life do nothing",
  },
  {
    keystone: "keystone:resolute_technique",
    applies: (read) => read.hits.some((h) => h.facet === "crit"),
    why: "Resolute Technique means you never deal Critical Hits, so critical bonuses do nothing",
  },
];

/** Judge one stat id (or a clause of effect text) against the build. */
export function judgeStat(raw: string, facets: BuildFacets): StatVerdict {
  let read = readStat(raw);
  const s = normalise(raw);
  // Iron Reflexes: all Evasion Rating becomes Armour, so a stat that gives Evasion gives Armour (it feeds defence, not the chance to evade).
  if (facets.has("keystone:iron_reflexes") && read.domain === "defence" && read.hits.some((h) => h.facet === "evasion")) {
    read = { ...read, hits: [...read.hits.filter((h) => h.facet !== "evasion"), ...(read.hits.some((h) => h.facet === "armour") ? [] : [{ facet: "armour", gate: false }])] };
  }
  for (const c of CONFLICTS) {
    if (facets.has(c.keystone) && c.applies(read, s)) return { score: 0, domain: read.domain, matched: [], conflict: `${c.why} (${facets.sources(c.keystone)[0] ?? "the build"})` };
  }
  if (read.domain === "utility") return { score: 0, domain: "utility", matched: [] };
  // A gate: this stat needs a weapon, a kind of damage or skill. It is judged only for what the build is known to do.
  for (const hit of read.hits) {
    if (!hit.gate) continue;
    const group = GATES[hit.facet];
    if (!group || builds(facets, hit.facet) || !facets.known(group)) continue;
    const have = facets.list().filter((id) => GATES[id] === group && facets.firm(id)).map((id) => labelOf(id));
    return { score: 0, domain: read.domain, matched: [], excluded: { facet: hit.facet, why: `needs ${labelOf(hit.facet)}, and the build has ${have.join(", ") || "none"}` } };
  }
  let score = 0;
  const matched: Array<[string, number]> = [];
  for (const hit of read.hits) {
    if (!builds(facets, hit.facet)) continue;
    const weight = (FACET_BY_ID.get(hit.facet)?.weight ?? 0) * (facets.has(hit.facet) ? facets.strength(hit.facet) : 1);
    score += weight;
    matched.push([hit.facet, weight]);
  }
  if (read.generic && read.domain === "offence") score += 0.5;
  matched.sort((a, b) => b[1] - a[1]);
  return { score, domain: read.domain, matched: matched.map(([id]) => id) };
}

export interface PassiveLike {
  name: string;
  kind?: string;
  text?: string | null;
  statIds?: string[];
  ascendancy?: string | null;
}

export interface Verdict {
  offence: number;
  defence: number;
  /** Facets the passive scored on, strongest first. */
  matched: string[];
  /** Parts of it that can't work for the build, with the facet each needed. */
  excluded: Array<{ why: string; facet: string }>;
  conflicts: string[];
  /** Read from the effect text because the passive has no stat ids (or none that name anything). */
  fromText: boolean;
  /** Every stat of it is generic (life, resistances...): nothing to rank. */
  utilityOnly: boolean;
}

const clauses = (text: string): string[] => text.split(/;|\n|\.\s/).map((c) => c.trim()).filter(Boolean);

export function judgePassive(row: PassiveLike, facets: BuildFacets): Verdict {
  const run = (ids: string[]): Verdict => {
    const v: Verdict = { offence: 0, defence: 0, matched: [], excluded: [], conflicts: [], fromText: false, utilityOnly: ids.length > 0 };
    const seen = new Map<string, number>();
    for (const id of ids) {
      const r = judgeStat(id, facets);
      if (r.domain !== "utility") v.utilityOnly = false;
      if (r.conflict) v.conflicts.push(r.conflict);
      if (r.excluded) v.excluded.push(r.excluded);
      if (r.domain === "offence") v.offence += r.score;
      else if (r.domain === "defence") v.defence += r.score;
      for (const m of r.matched) seen.set(m, Math.max(seen.get(m) ?? 0, FACET_BY_ID.get(m)?.weight ?? 0));
    }
    v.matched = [...seen].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    return v;
  };
  const byId = run(row.statIds ?? []);
  // The text is only for a passive whose ids say nothing about it: many ascendancy passives have one-off ids.
  const silent = byId.offence + byId.defence === 0 && !byId.excluded.length && !byId.conflicts.length;
  if (silent && row.text && !byId.utilityOnly) {
    const byText = run(clauses(row.text));
    if (byText.offence + byText.defence > 0 || byText.excluded.length || byText.conflicts.length) return { ...byText, fromText: true };
  }
  return byId;
}

/** A passive that does something for the build: the number the lists are ordered by. */
export const totalOf = (v: Verdict): number => v.offence + v.defence;
