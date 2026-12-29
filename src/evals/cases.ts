import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import * as gemFixtures from "../engine/gem/fixtures";
import * as loadoutFixtures from "../engine/loadout/fixtures";
import * as filterFixtures from "../engine/filter/fixtures";
import * as fixtures from "../engine/item/fixtures";
import { FIXTURE_FOLDERS } from "../engine/filter/fixtures";
import { CATEGORIES, type CheckSpec, type CheckType, type EvalCase } from "./types";

// Cases live in evals/cases/*.json: each file is an array of cases.

/** What each check type needs. Used to catch typos when cases are loaded, not halfway through a paid run. */
const REQUIRED: Record<CheckType, string[]> = {
  contains: [],
  notContains: ["any"],
  matches: ["pattern"],
  notMatches: ["pattern"],
  verdict: ["startsWith"],
  boldVerdict: [],
  numberInRange: ["min", "max"],
  engineValue: ["value"],
  engineText: ["value"],
  verdictDirection: ["value"],
  toolUsed: ["any"],
  toolNotUsed: ["any"],
  maxLookups: ["n"],
  notablesBeyond: ["access"],
  passivesFromShortlist: ["min"],
  noRuledOutPassives: [],
  webSearchUsed: [],
  webSearchNotUsed: [],
  maxSearches: ["n"],
  minWebSources: ["n"],
  noStaleSources: [],
  component: ["name"],
  marketCard: [],
  document: [],
  noComponent: [],
  memoryHas: ["ids"],
  memoryHasAny: ["ids"],
  memoryLacks: ["ids"],
  memoryUnchanged: [],
  memoryLine: ["text"],
  maxWords: ["n"],
  sourceNamed: ["any"],
  noInventedSources: [],
  judge: ["rubric"],
};

export class CaseError extends Error {}

function fail(where: string, message: string): never {
  throw new CaseError(`${where}: ${message}`);
}

/** Resolve "fixture:NAME" to the sample item text; anything else is returned as is. */
export function resolveItem(text: string, where = "item"): string {
  if (!text.startsWith("fixture:")) return text;
  const name = text.slice("fixture:".length);
  const all: Record<string, unknown> = { ...fixtures, ...gemFixtures, ...loadoutFixtures, ...filterFixtures };
  // "GEARSET[3]": one item of a set.
  const at = /^(\w+)\[(\d+)\]$/.exec(name);
  const value = at ? (all[at[1]!] as unknown[] | undefined)?.[Number(at[2])] : all[name];
  if (typeof value !== "string") fail(where, `unknown fixture "${name}"`);
  return value;
}

export function validateCase(raw: unknown, file: string): EvalCase {
  const c = raw as Partial<EvalCase> & Record<string, unknown>;
  const where = `${file}: case "${String(c?.id ?? "?")}"`;
  if (!c || typeof c !== "object") fail(file, "a case must be an object");
  for (const key of ["id", "question", "source", "gameVersion"] as const) {
    if (typeof c[key] !== "string" || !c[key]) fail(where, `"${key}" is required`);
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(c.id!)) fail(where, "id must be lowercase letters, digits and dashes");
  if (!CATEGORIES.includes(c.category as never)) fail(where, `category must be one of ${CATEGORIES.join(", ")}`);
  if (!Array.isArray(c.checks) || !c.checks.length) fail(where, "at least one check is required");
  for (const spec of c.checks as CheckSpec[]) {
    const required = REQUIRED[spec?.type];
    if (!required) fail(where, `unknown check type "${String((spec as { type?: unknown })?.type)}"`);
    for (const key of required) if ((spec as unknown as Record<string, unknown>)[key] === undefined) fail(where, `check "${spec.type}" needs "${key}"`);
    if (spec.type === "contains" && spec.text === undefined && !spec.any?.length && !spec.all?.length) fail(where, 'check "contains" needs "text", "any" or "all"');
    if (spec.type === "matches" || spec.type === "notMatches") {
      try {
        new RegExp(spec.pattern, spec.flags);
      } catch {
        fail(where, `bad pattern ${spec.pattern}`);
      }
    }
  }
  if (c.area !== undefined && (typeof c.area?.id !== "string" || !c.area.id || !Number.isInteger(c.area.level) || (c.area.before ?? []).some((b) => typeof b?.id !== "string"))) fail(where, '"area" needs an "id" and an integer "level"');
  if (c.item !== undefined) resolveItem(c.item, where);
  if (c.items !== undefined && (!Array.isArray(c.items) || !c.items.length || c.items.length > 24 || c.items.some((i) => typeof i !== "string"))) fail(where, '"items" must be a list of 1 to 24 item texts');
  for (const i of c.items ?? []) resolveItem(i, where);
  for (const seed of c.memory?.entries ?? []) {
    if (!["preferences", "build", "equipment", "skills", "passives", "goals"].includes(seed?.section)) fail(where, `memory entry needs a section, got "${String(seed?.section)}"`);
    if (seed.item !== undefined) resolveItem(seed.item, where);
  }
  if (c.filters !== undefined && !Object.hasOwn(FIXTURE_FOLDERS, c.filters)) fail(where, `"filters" must be one of ${Object.keys(FIXTURE_FOLDERS).join(", ")}`);
  if (c.now !== undefined && !Number.isFinite(Date.parse(c.now))) fail(where, '"now" must be a date and time');
  if (c.items && c.item) fail(where, 'use either "item" or "items"');
  for (const t of c.history ?? []) for (const i of t.items ?? []) resolveItem(i, where);
  if (c.trade !== undefined && (!c.trade?.league || !c.trade.rates || !Array.isArray(c.trade.stats) || !Array.isArray(c.trade.listings))) fail(where, '"trade" needs "league", "rates", "stats" and "listings"');
  if (c.history !== undefined && (!Array.isArray(c.history) || c.history.some((t) => typeof t?.q !== "string" || typeof t?.a !== "string" || (t.item !== undefined && typeof t.item !== "string") || (t.items !== undefined && !Array.isArray(t.items))))) fail(where, '"history" must be a list of { q, a, item?, items? }');
  for (const t of c.history ?? []) if (t.item !== undefined) resolveItem(t.item, where);
  if (c.documents !== undefined && (!Array.isArray(c.documents) || c.documents.some((d) => typeof d?.title !== "string" || !d.title))) fail(where, '"documents" must be a list of { title, fill?, columns?, rows?, ticked? }');
  if (c.examples !== undefined && (typeof c.examples?.correct !== "string" || typeof c.examples?.wrong !== "string" || !c.examples.correct || !c.examples.wrong)) fail(where, '"examples" needs "correct" and "wrong" answers');
  return c as unknown as EvalCase;
}

export async function loadCases(dir: string): Promise<EvalCase[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  const cases: EvalCase[] = [];
  const seen = new Map<string, string>();
  for (const file of files) {
    let list: unknown;
    try {
      list = JSON.parse(await readFile(path.join(dir, file), "utf8"));
    } catch (err) {
      fail(file, `not valid JSON (${err instanceof Error ? err.message : String(err)})`);
    }
    if (!Array.isArray(list)) fail(file, "must hold an array of cases");
    for (const raw of list) {
      const c = validateCase(raw, file);
      if (seen.has(c.id)) fail(file, `case id "${c.id}" is also in ${seen.get(c.id)}`);
      seen.set(c.id, file);
      cases.push(c);
    }
  }
  return cases;
}

/** `--cases` values: case ids, category names, or a prefix ending in * ("data-*"). Empty means all. */
export function selectCases(all: EvalCase[], selectors: string[]): EvalCase[] {
  if (!selectors.length) return all;
  const picked = new Set<EvalCase>();
  for (const sel of selectors) {
    const matches = all.filter((c) => c.id === sel || c.category === sel || (sel.endsWith("*") && c.id.startsWith(sel.slice(0, -1))));
    if (!matches.length) throw new CaseError(`No case matches "${sel}". Use an id, a category (${CATEGORIES.join(", ")}) or a prefix like "data-*".`);
    for (const m of matches) picked.add(m);
  }
  return all.filter((c) => picked.has(c));
}

/** Does this case offer the web search? `--web on|off` overrides; "auto" follows the case (meta cases do). */
export function usesWeb(c: EvalCase, mode: "auto" | "on" | "off"): boolean {
  return mode === "on" ? true : mode === "off" ? false : (c.web ?? c.category === "meta");
}

/** Does the case's pinned version fit the data's? Prefix match on dotted versions: "1.0" fits "1.0.0.4". */
export function versionFits(pinned: string, actual: string): boolean {
  return actual === pinned || actual.startsWith(`${pinned}.`);
}
