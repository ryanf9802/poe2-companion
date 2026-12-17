import type { ItemReport, ModReport } from "../analyze";
import type { BuildFacets } from "./facets";
import { judgeStat } from "./match";
import { readStat } from "./stats";

// Modifiers on an item that do nothing for the build (decision 0029): the same reading of stat ids as for passives, applied to the
// modifiers of an item the player attached. Only what the build's own facts rule out is reported: a bonus to evasion with Iron Reflexes,
// physical damage on a build that deals none, a spell modifier on an attack build. Flat added damage is real damage and never reported.

export interface GearConflict {
  item: string;
  mod: string;
  why: string;
  /** "conflict": does nothing for the build. "note": it works, but not as it reads. */
  kind: "conflict" | "note";
}

const FLAT_ADDED = /_added_|\badds?\b|\badded\b/i;

function statIds(m: ModReport): string[] {
  const ids = m.match?.def.stats.map((s) => s.id) ?? [];
  return ids.length ? ids : [m.mod.text, ...(m.mod.extraLines ?? [])];
}

/** The modifiers of one item that can't work for the build, each with why. */
export function conflictsOf(name: string, report: ItemReport, facets: BuildFacets): GearConflict[] {
  const out: GearConflict[] = [];
  for (const m of report.mods) {
    const verdicts = statIds(m).map((id) => ({ id, v: judgeStat(id, facets) }));
    if (facets.has("keystone:iron_reflexes") && statIds(m).some((id) => { const r = readStat(id); return r.domain === "defence" && r.hits.some((h) => h.facet === "evasion") && !r.hits.some((h) => h.facet === "armour"); })) {
      out.push({ item: name, mod: [m.mod.text, ...(m.mod.extraLines ?? [])].join(" / "), kind: "note", why: `with Iron Reflexes (${facets.sources("keystone:iron_reflexes")[0] ?? "the build"}), all Evasion Rating from any source is converted to Armour, so it counts as Armour for this build, not as a chance to evade (the keystone's text doesn't say whether increases to Evasion apply before the conversion)` });
      continue;
    }
    const works = verdicts.some((x) => x.v.score > 0 || (x.v.domain === "utility" && !x.v.conflict));
    if (works) continue;
    const bad = verdicts.find((x) => x.v.conflict) ?? verdicts.find((x) => x.v.excluded && !FLAT_ADDED.test(x.id));
    if (!bad) continue;
    out.push({ item: name, mod: [m.mod.text, ...(m.mod.extraLines ?? [])].join(" / "), kind: "conflict", why: bad.v.conflict ?? `${bad.v.excluded!.why}` });
  }
  return out;
}

/** The lines the model is given about the items in a question: what each does nothing for. Empty when nothing is ruled out. */
export function gearFacts(facets: BuildFacets, items: Array<{ ref: string; name: string; report?: ItemReport }>, max = 6): string[] {
  const lines: string[] = [];
  for (const i of items) {
    if (!i.report || i.report.item.rarity === "Gem") continue;
    for (const c of conflictsOf(i.name, i.report, facets)) lines.push(c.kind === "note" ? `- ${i.ref} ${c.item}: "${c.mod}": ${c.why}.` : `- ${i.ref} ${c.item}: "${c.mod}" does nothing for this build: ${c.why}.`);
  }
  return lines.slice(0, max);
}
