import type { Row } from "../data/tables";
import type { GameTables } from "../data/tablesQuery";
import { nameKey } from "../data/tablesQuery";
import type { TreeNode, TreeRoutes } from "../data/trees";
import { deriveFacets, FACET_BY_ID, keystoneFacet, labelOf, weaponFacetsOf, type BuildFacets, type FacetInput, type SkillRef, type WeaponRef } from "./facets";
import { judgePassive, totalOf, type Verdict } from "./match";
import { readStat } from "./stats";

// The passives that fit a build, worked out in code (decision 0029): the build's facets, every notable and keystone judged against them,
// the matches grouped by where they sit in the tree and priced in points from the class start, and the player's ascendancy ranked on its own.
// The model is given the result to explain; it never searches 2,480 passives by keyword.

export interface BuildInputs {
  /** The one line the player wrote about their build. */
  build?: string;
  /** What the game log called the character: a class, or an ascendancy. */
  className?: string;
  ascendancy?: string;
  /** Skills to count in beside those the build line names (by name). */
  skills?: string[];
  /** The text to find skill and keystone names in besides the build line: what the player asked. */
  question?: string;
  /** Weapons attached to the question. Only used when the build says nothing about its weapon (it may be a weapon the player is only looking at). */
  weapons?: WeaponRef[];
  /** Passives the player has taken. Unknown today; a Path of Building import is the planned source. Their keystones count as facts, they are not offered again and the costs start from them. */
  allocated?: string[];
}

export interface Options {
  /** What to rank by: "damage", "defence", or a facet or mechanic ("warcry", "rage", "ignite"). Default: everything. */
  focus?: string;
  /** How many clusters to list. Default 5. */
  limit?: number;
  /** Passives to judge by name instead of listing (for "does X synergise with this build"). */
  check?: string[];
}

export interface Pick {
  name: string;
  kind: string;
  /** What the passive scored, and the part of it that is offence and defence. */
  score: number;
  reasons: string[];
  text: string;
  /** Points to reach it alone from the class start (or from the ascendancy's start). */
  cost?: number;
  hash?: number;
  /** Why part of it, or all of it, can't work for this build. */
  excluded: string[];
  conflicts: string[];
}

export interface Cluster {
  picks: Pick[];
  /** Points to take all of them, counted by the tree's own connections: the cheapest way in order, each sharing the passives before it. */
  points: number;
  /** How many passives on the way aren't picks (small ones, mostly). */
  onTheWay: number;
  /** Score per point: what the clusters are ordered by. */
  value: number;
}

export interface Section {
  title: string;
  clusters: Cluster[];
}

export interface AscendancyPick extends Pick {
  status: "fits" | "neutral" | "conflict" | "left out";
}

export interface BuildPassives {
  facets: BuildFacets;
  /** The class whose start the costs count from, when known. */
  classStart?: string;
  ascendancy?: { name: string; picks: AscendancyPick[] };
  /** The ascendancies of the player's class ranked by how well they fit, when the player's own isn't known. */
  ascendancyFit?: Array<{ name: string; score: number; top: string[] }>;
  /** The matches grouped by where they sit and ranked: damage and defence on their own, or the one thing asked for. */
  sections: Section[];
  /** Passives judged and how they came out. */
  counts: { considered: number; matched: number; leftOut: number; conflicts: number; utility: number };
  /** Why passives were left out: what they needed, and how many. */
  leftOut: Array<{ facet: string; label: string; count: number }>;
  conflicts: Array<{ name: string; why: string }>;
  /** Every passive by name: the ones offered, and the ones the build rules out (left out, or defeated by a keystone). For the evals and the tests. */
  names: { offered: string[]; ruledOut: string[] };
  /** Judgements of the passives asked about by name. */
  checked: Array<Pick & { found: boolean; note?: string }>;
  notes: string[];
}

// ---------------------------------------------------------------- finding names in text

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const regexCache = new WeakMap<object, Map<string, RegExp>>();

/** The names (from a list) that a text mentions, as whole words, longest first and without overlapping. */
export function namedIn(text: string, names: readonly string[]): string[] {
  if (!text.trim() || !names.length) return [];
  const key = names.length + ":" + names[0] + names[names.length - 1];
  let perList = regexCache.get(names);
  if (!perList) regexCache.set(names, (perList = new Map()));
  let re = perList.get(key);
  if (!re) {
    const sorted = [...names].filter((n) => n.length >= 4).sort((a, b) => b.length - a.length);
    re = new RegExp(`(?<![\\w'])(?:${sorted.map(escape).join("|")})(?![\\w])`, "gi");
    perList.set(key, re);
  }
  const found: string[] = [];
  const lower = new Map(names.map((n) => [n.toLowerCase(), n]));
  re.lastIndex = 0;
  for (const m of text.matchAll(re)) {
    const n = lower.get(m[0].toLowerCase());
    if (n && !found.includes(n)) found.push(n);
  }
  return found;
}

// ---------------------------------------------------------------- the player

/** The class and ascendancy a log name stands for ("Witchhunter" is Mercenary's; "Duelist" is a class). */
export function resolvePlayer(tables: GameTables, className?: string, ascendancy?: string): { class?: string; ascendancy?: string; oracle: boolean } {
  const asc = tables.rows("ascendancies");
  const classes = tables.rows("classes");
  const key = (s: string | undefined): string => (s ? nameKey(s) : "");
  const byName = (n: string | undefined): Row | undefined => (n ? asc.find((a) => key(String(a.name)) === key(n)) : undefined);
  const a = byName(ascendancy) ?? byName(className);
  if (a) return { class: String(a.class), ascendancy: String(a.name), oracle: key(String(a.name)) === "oracle" };
  const c = [className, ascendancy].map((n) => (n ? classes.find((r) => key(String(r.name)) === key(n)) : undefined)).find(Boolean);
  return { ...(c ? { class: String(c.name) } : {}), oracle: false };
}

/** Which mechanics and kinds of skill an ascendancy's passives are built around: facet -> how many of its passives are about it. */
export function ascendancyThemes(tables: GameTables, ascendancy: string): Array<{ facet: string; count: number }> {
  const themes = new Map<string, number>();
  for (const row of tables.rows("passives")) {
    if (String(row.ascendancy ?? "") !== ascendancy) continue;
    const facets = new Set<string>();
    for (const id of (row.statIds as string[] | undefined) ?? []) for (const h of readStat(id).hits) if (FACET_BY_ID.get(h.facet)?.group === "mechanic" || (FACET_BY_ID.get(h.facet)?.group === "kind" && !["attack", "spell", "melee", "area", "projectile"].includes(h.facet))) facets.add(h.facet);
    for (const f of facets) themes.set(f, (themes.get(f) ?? 0) + 1);
  }
  return [...themes].map(([facet, count]) => ({ facet, count }));
}

const skillRef = (r: Row): SkillRef => ({
  name: String(r.name),
  tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
  weapons: Array.isArray(r.weapons) ? (r.weapons as string[]) : [],
  description: typeof r.description === "string" ? r.description : "",
  stats: typeof r.stats === "string" ? r.stats : "",
});

/** `themes: false` leaves out what the ascendancy itself is built around, for ranking that ascendancy's own passives (they would all fit it). */
export function facetsFor(tables: GameTables, input: BuildInputs, themes = true): BuildFacets {
  const skillRows = tables.rows("skills").filter((s) => s.kind !== "support" && !s.removed);
  const text = [input.build, input.question].filter(Boolean).join("\n");
  const names = new Set<string>([...namedIn(text, skillRows.map((s) => String(s.name))), ...(input.skills ?? [])]);
  const skills = [...names].flatMap((n) => skillRows.filter((r) => nameKey(String(r.name)) === nameKey(n)).slice(0, 1).map(skillRef));
  const keystoneNames = tables.rows("passives").filter((r) => r.kind === "keystone").map((r) => String(r.name));
  const keystones = namedIn(text, keystoneNames);
  const player = resolvePlayer(tables, input.className, input.ascendancy);
  const base: FacetInput = {
    ...(input.build ? { build: input.build } : {}),
    ...(player.class ? { className: player.class } : {}),
    ...(player.ascendancy ? { ascendancy: player.ascendancy } : {}),
    skills,
    keystones,
    ...(input.allocated?.length ? { allocated: input.allocated.filter((n) => keystoneNames.includes(n)) } : {}),
    ...(player.ascendancy && themes ? { ascendancyThemes: ascendancyThemes(tables, player.ascendancy) } : {}),
  };
  const first = deriveFacets(base);
  // A weapon in the question counts only while the build says nothing about its weapon: the player may only be looking at it.
  if (input.weapons?.length && !first.known("weapon") && !first.known("hands")) return deriveFacets({ ...base, weapons: input.weapons.map((w) => ({ ...w, name: `${w.name} (attached to the question; not necessarily worn)` })) });
  return first;
}

/** The damage types a weapon item deals, from its report. */
export function weaponOf(item: { name: string; itemClass: string; report?: { weapon?: { modeled: { physical: { max?: number }; elemental: Record<string, { max?: number }> } } } }): WeaponRef | undefined {
  if (!weaponFacetsOf(item.itemClass).length) return undefined;
  const m = item.report?.weapon?.modeled;
  const damage: NonNullable<WeaponRef["damage"]> = [];
  if (m) {
    if ((m.physical.max ?? 0) > 0) damage.push("physical");
    for (const e of ["fire", "cold", "lightning"] as const) if ((m.elemental[e]?.max ?? 0) > 0) damage.push(e);
  }
  return { name: item.name, itemClass: item.itemClass, ...(damage.length ? { damage } : {}) };
}

// ---------------------------------------------------------------- picks

function pickOf(row: Row, v: Verdict, extra: Partial<Pick> = {}): Pick {
  return {
    name: String(row.name),
    kind: String(row.kind),
    score: totalOf(v),
    reasons: v.matched.slice(0, 3).map(labelOf),
    text: String(row.text ?? ""),
    excluded: [...new Set(v.excluded.map((e) => e.why))],
    conflicts: [...new Set(v.conflicts)],
    ...extra,
  };
}

/** The facet a focus names: a facet id or label ("warcry", "Rage", "fire damage"), or "damage" / "defence". */
function focusOf(focus: string | undefined): { mode: "all" | "damage" | "defence" | "facet"; facet?: string } {
  const f = (focus ?? "").trim().toLowerCase();
  if (!f || f === "all" || f === "everything") return { mode: "all" };
  if (/^(damage|offence|offense|offensive)$/.test(f)) return { mode: "damage" };
  if (/^(defence|defense|defensive|survivability|tankiness)$/.test(f)) return { mode: "defence" };
  const key = f.replace(/[- ]+/g, "_");
  const hit = [...FACET_BY_ID.values()].find((x) => x.id === key || x.label.toLowerCase() === f || x.label.toLowerCase().replace(/s$/, "") === f.replace(/s$/, ""));
  return hit ? { mode: "facet", facet: hit.id } : { mode: "all" };
}

const MAIN_KINDS = new Set(["notable", "keystone"]);
/** The most picks a cluster is made of before it is split: a long route is several decisions. */
const NEAR = 3;
/** A passive counts as a match at one facet (a spell build and "increased Spell Damage"); generic damage is worth half a point and never counts alone. */
const MIN_SCORE = 1;
/** Clusters are ordered by score over (points + this): a far cluster of strong passives beats a near one of weak ones, and the near one is never free. */
const SLACK = 8;

export function buildPassives(tables: GameTables, input: BuildInputs, opts: Options = {}): BuildPassives {
  const facets = facetsFor(tables, input);
  const player = resolvePlayer(tables, input.className, input.ascendancy);
  const routes = tables.treeRoutes("passive");
  const focus = focusOf(opts.focus);
  const notes: string[] = [];
  const rows = tables.rows("passives");
  // Passives the player has taken, and keystones their build line names (they are the build, not a suggestion).
  const taken = new Set((input.allocated ?? []).map((n) => nameKey(n)));
  for (const r of rows) if (r.kind === "keystone" && facets.has(keystoneFacet(String(r.name)))) taken.add(nameKey(String(r.name)));
  const mode = {
    damage: (v: Verdict): number => v.offence + v.defence * 0.1,
    defence: (v: Verdict): number => v.defence + v.offence * 0.1,
    all: totalOf,
    facet: (v: Verdict): number => (v.matched.includes(focus.facet ?? "") ? totalOf(v) : 0),
  };
  const rate = focus.mode === "all" ? mode.damage : mode[focus.mode];

  // ---- the main tree
  const candidates = rows.filter((r) => MAIN_KINDS.has(String(r.kind)) && !r.ascendancy && (r.access === "normal" || (r.access === "oracle only" && player.oracle)));
  const judged = candidates.map((row) => ({ row, v: judgePassive({ name: String(row.name), kind: String(row.kind), text: typeof row.text === "string" ? row.text : null, statIds: (row.statIds as string[] | undefined) ?? [] }, facets) }));
  const counts = { considered: judged.length, matched: 0, leftOut: 0, conflicts: 0, utility: 0 };
  const left = new Map<string, number>();
  const ruledOut: string[] = [];
  const conflicts: BuildPassives["conflicts"] = [];
  const open: Array<{ row: Row; v: Verdict }> = [];
  for (const j of judged) {
    if (taken.has(nameKey(String(j.row.name)))) continue;
    const total = totalOf(j.v);
    if (j.v.conflicts.length && total === 0) {
      counts.conflicts++;
      ruledOut.push(String(j.row.name));
      conflicts.push({ name: String(j.row.name), why: j.v.conflicts[0]! });
    } else if (total === 0 && j.v.excluded.length) {
      counts.leftOut++;
      ruledOut.push(String(j.row.name));
      const f = j.v.excluded[0]!.facet;
      left.set(f, (left.get(f) ?? 0) + 1);
    } else if (j.v.utilityOnly) counts.utility++;
    open.push(j);
  }
  counts.matched = open.filter((j) => totalOf(j.v) >= MIN_SCORE).length;

  // ---- where they sit in the tree, and what they cost
  const routeable = !!routes && !!player.class && !!routes.rootNamed(player.class);
  const classStart = routeable ? player.class : undefined;
  if (!routeable) {
    notes.push(player.class ? "The class start isn't in the tree data, so no point costs are given." : "The player's class isn't known, so no point costs are given (ask the class, or use route with from set).");
  }
  const section = (title: string, by: (v: Verdict) => number, limit: number): Section => {
    const good = open.filter((j) => by(j.v) >= MIN_SCORE).sort((a, b) => by(b.v) - by(a.v) || String(a.row.name).localeCompare(String(b.row.name)));
    const clusters = routeable
      ? clusterPicks(routes!, classStart!, good.slice(0, 36), by, { oracle: player.oracle, allocated: input.allocated ?? [] })
      : good.slice(0, limit * 3).map((g): Cluster => ({ picks: [pickOf(g.row, g.v)], points: 0, onTheWay: 0, value: by(g.v) }));
    clusters.sort((a, b) => b.value - a.value || b.picks.length - a.picks.length);
    return { title, clusters: clusters.slice(0, limit) };
  };
  const limit = Math.max(1, Math.min(opts.limit ?? 5, 10));
  const sections =
    focus.mode === "all"
      ? [section("Damage and mechanics", mode.damage, limit), section("Defence", (v) => (v.defence >= MIN_SCORE ? mode.defence(v) : 0), Math.max(1, Math.floor(limit / 3)))]
      : [section(focus.mode === "facet" ? labelOf(focus.facet!) : focus.mode === "damage" ? "Damage and mechanics" : "Defence", rate, limit)];

  // ---- the ascendancy, on its own
  const result: BuildPassives = { facets, ...(classStart ? { classStart } : {}), sections, counts, leftOut: [...left].sort((a, b) => b[1] - a[1]).map(([facet, count]) => ({ facet, label: labelOf(facet), count })), conflicts: conflicts.slice(0, 12), names: { offered: [], ruledOut }, checked: [], notes };
  const ascRate = focus.mode === "all" ? mode.all : rate;
  if (player.ascendancy) result.ascendancy = { name: player.ascendancy, picks: ascendancyPicks(tables, routes, player.ascendancy, facetsFor(tables, input, false), ascRate, player.oracle) };
  else if (player.class) result.ascendancyFit = ascendancyFit(tables, player.class, facetsFor(tables, input, false), ascRate);
  result.names.offered = [...new Set([...sections.flatMap((s) => s.clusters.flatMap((c) => c.picks.map((p) => p.name))), ...(result.ascendancy?.picks.filter((p) => p.status === "fits").map((p) => p.name) ?? [])])];
  result.names.ruledOut.push(...(result.ascendancy?.picks.filter((p) => p.status === "left out" || p.status === "conflict").map((p) => p.name) ?? []));
  if (opts.check?.length) result.checked = opts.check.map((n) => checkOne(tables, routes, n, facets, classStart, player));
  if (!input.allocated?.length) notes.push("The player's allocated passives are not known: costs count from the class start, so passives already taken would shorten them.");
  return result;
}

// ---------------------------------------------------------------- clusters

interface Candidate {
  row: Row;
  v: Verdict;
  hash: number;
  /** Points from the class start, alone. */
  alone: number;
}

function clusterPicks(routes: TreeRoutes, classStart: string, good: Array<{ row: Row; v: Verdict }>, rate: (v: Verdict) => number, o: { oracle: boolean; allocated: string[] }): Cluster[] {
  const root = routes.rootNamed(classStart);
  if (!root) return [];
  const have = new Set<number>([root.hash]);
  for (const n of o.allocated) for (const node of routes.find(n)) if (!node.area) have.add(node.hash);
  const ro = { oracle: o.oracle };
  const costs = routes.costsFrom(have, ro);
  const cands: Candidate[] = [];
  for (const g of good) {
    const hashes = ((g.row.nodes as string[] | undefined) ?? []).map(Number).filter((h) => costs.has(h));
    if (!hashes.length) continue;
    const hash = hashes.reduce((a, b) => (costs.get(b)! < costs.get(a)! ? b : a));
    cands.push({ row: g.row, v: g.v, hash, alone: costs.get(hash)! });
  }
  // Group the picks that sit near each other: two are in one cluster when a few passives join them.
  const parent = cands.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const index = new Map(cands.map((c, i) => [c.hash, i]));
  cands.forEach((c, i) => {
    const near = routes.costsFrom([c.hash], ro, NEAR);
    for (const [h, d] of near) {
      const j = index.get(h);
      if (j !== undefined && j !== i && d <= NEAR) parent[find(j)] = find(i);
    }
  });
  const groups = new Map<number, Candidate[]>();
  cands.forEach((c, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), c]));
  const out: Cluster[] = [];
  for (const members of groups.values()) {
    members.sort((a, b) => a.alone - b.alone);
    const taken = new Set(have);
    let points = 0;
    let way = 0;
    const picks: Pick[] = [];
    const names = new Set(members.map((m) => m.hash));
    for (const m of members) {
      const path = routes.pathFrom(taken, m.hash, ro);
      if (!path) continue;
      points += path.points;
      for (const step of path.steps) {
        taken.add(step.hash);
        if (!names.has(step.hash)) way++;
      }
      picks.push(pickOf(m.row, m.v, { cost: m.alone, hash: m.hash }));
    }
    if (!picks.length) continue;
    const score = members.reduce((s, m) => s + rate(m.v), 0);
    out.push({ picks: picks.sort((a, b) => b.score - a.score), points, onTheWay: way, value: score / (points + SLACK) });
  }
  return out;
}

// ---------------------------------------------------------------- ascendancy

function ascendancyPicks(tables: GameTables, routes: TreeRoutes | undefined, ascendancy: string, facets: BuildFacets, rate: (v: Verdict) => number, oracle: boolean): AscendancyPick[] {
  const rows = tables.rows("passives").filter((r) => String(r.ascendancy ?? "") === ascendancy && (r.kind === "notable" || r.kind === "choice option" || r.kind === "keystone") && (r.access !== "oracle only" || oracle));
  const picks = rows.map((row): AscendancyPick => {
    const v = judgePassive({ name: String(row.name), kind: String(row.kind), text: typeof row.text === "string" ? row.text : null, statIds: (row.statIds as string[] | undefined) ?? [] }, facets);
    const cost = routes?.route(ascendancy, String(row.name), { oracle }).route;
    const status: AscendancyPick["status"] = v.conflicts.length && !totalOf(v) ? "conflict" : !totalOf(v) && v.excluded.length ? "left out" : rate(v) >= MIN_SCORE ? "fits" : "neutral";
    return { ...pickOf(row, v, cost ? { cost: cost.points } : {}), status };
  });
  const order = { fits: 0, neutral: 1, "left out": 2, conflict: 3 } as const;
  return picks.sort((a, b) => order[a.status] - order[b.status] || b.score - a.score || a.name.localeCompare(b.name));
}

function ascendancyFit(tables: GameTables, cls: string, facets: BuildFacets, rate: (v: Verdict) => number): BuildPassives["ascendancyFit"] {
  const fits = tables.rows("ascendancies").filter((a) => String(a.class) === cls).map((a) => {
    const rows = tables.rows("passives").filter((r) => String(r.ascendancy ?? "") === String(a.name) && r.kind === "notable" && r.access === "normal");
    const scored = rows.map((row) => ({ row, s: rate(judgePassive({ name: String(row.name), text: typeof row.text === "string" ? row.text : null, statIds: (row.statIds as string[] | undefined) ?? [] }, facets)) })).sort((x, y) => y.s - x.s);
    const top = scored.slice(0, 3);
    return { name: String(a.name), score: Math.round(top.reduce((s, x) => s + x.s, 0) * 10) / 10, top: top.filter((x) => x.s >= MIN_SCORE).map((x) => String(x.row.name)) };
  });
  return fits.sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------- one named passive

function checkOne(tables: GameTables, routes: TreeRoutes | undefined, name: string, facets: BuildFacets, classStart: string | undefined, player: { ascendancy?: string; oracle: boolean }): BuildPassives["checked"][number] {
  const row = tables.find(name, "passives")[0]?.row;
  if (!row) return { name, kind: "", score: 0, reasons: [], text: "", excluded: [], conflicts: [], found: false, note: `No passive is named "${name}".` };
  const v = judgePassive({ name: String(row.name), kind: String(row.kind), text: typeof row.text === "string" ? row.text : null, statIds: (row.statIds as string[] | undefined) ?? [] }, facets);
  let cost: number | undefined;
  let note: string | undefined;
  if (row.ascendancy && String(row.ascendancy) !== player.ascendancy) note = `It belongs to the ${String(row.ascendancy)} ascendancy${player.ascendancy ? `, not the player's ${player.ascendancy}` : ""}.`;
  else if (routes) {
    const from = row.ascendancy ? String(row.ascendancy) : classStart;
    const r = from ? routes.route(from, String(row.name), { oracle: player.oracle }).route : undefined;
    if (r) cost = r.points;
  }
  return { ...pickOf(row, v, cost !== undefined ? { cost } : {}), found: true, ...(note ? { note } : {}) };
}

export type { TreeNode };
