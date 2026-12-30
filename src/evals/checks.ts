import { inputsFrom } from "../answer/buildAdvice";
import { buildPassives } from "../engine/build/passives";
import type { LookupTrace } from "../answer/loop";
import type { WebResult } from "../answer/types";
import type { MarketCardData } from "../engine/market";
import type { MemoryChanges } from "../answer/memoryTools";
import { buildLine, rememberedSkills, entriesOf, type MemoryFile } from "../engine/memory";
import { computeDoc, errorOf, mainColumn, checkColumns, type Doc } from "../engine/docs";
import { engineValue, type EngineEnv } from "./engine";
import type { CheckOutcome, CheckSpec, EvalCase } from "./types";

/** What a check can look at: the finished answer and how it was reached. */
export interface Subject {
  /** The answer without its sources line. */
  text: string;
  sources: { title: string; url: string }[];
  components: Record<string, unknown>;
  lookups: LookupTrace[];
  /** The excerpts of the first, automatic wiki search, as the model saw them. */
  wikiText: string;
  /** The game data entries of the first search, as the model saw them. */
  dataText?: string;
  /** The question had an item: its facts come from the engine, which builds them from the game data. */
  itemFacts?: boolean;
  /** Pages the model's own web searches returned. Absent when none ran. */
  webResults?: WebResult[];
  /** Searches the provider ran. */
  searches?: number;
  /** Web sources the model named that matched no search result, so the app dropped them. */
  droppedSources?: string[];
  /** The memory before and after the answer, what it saved and forgot, and the line under the answer (decision 0030). Only in cases with memory tools. */
  memory?: { before: MemoryFile; after: MemoryFile; changes: MemoryChanges; line?: string };
  /** The conversation's documents after the answer (decision 0031). */
  docs?: Doc[];
}

/** Every entry of a memory by id, in all the places it can be (companion, the unassigned bucket, each character). */
function entriesById(file: MemoryFile): Map<string, { value: string; name?: string }> {
  const all = [{ scope: "companion" }, { scope: "unassigned" }, ...Object.keys(file.characters).map((name) => ({ scope: "character", name }))] as Array<Parameters<typeof entriesOf>[1]>;
  return new Map(all.flatMap((o) => Object.entries(entriesOf(file, o)).map(([id, e]): [string, { value: string; name?: string }] => [id, { value: e.value, ...(e.section === "skills" ? { name: `${e.name} ${e.supports.join(" ")}` } : {}) }])));
}

export interface CheckEnv {
  engine: EngineEnv;
  /** Today (YYYY-MM-DD) and the current major patch's release date, for the staleness check. */
  today?: string;
  patchDate?: string;
  /** Grades an answer against a rubric. Absent when judging is off. */
  judge?: (rubric: string, subject: Subject) => Promise<{ pass: boolean; reason: string }>;
}

const lower = (s: string): string => s.toLowerCase();

/** Every number in a text. "1,234" is 1234. */
export function numbersIn(text: string): number[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replace(/,/g, ""))).filter((n) => Number.isFinite(n));
}

/** The numbers following a pattern such as "{n}%" or "T{n}". */
function numbersMatching(text: string, pattern: string): number[] {
  const source = pattern.split("{n}").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(\\d[\\d,]*(?:\\.\\d+)?)");
  return [...text.matchAll(new RegExp(source, "gi"))].map((m) => Number(m[1]!.replace(/,/g, "")));
}

export const wordCount = (text: string): number => (text.replace(/\[\[[^\]]*\]\]/g, " ").match(/\S+/g) ?? []).length;

/** The verdict: the first line with bold marks and trailing punctuation taken off. */
export function verdictOf(text: string): string {
  const first = text.split("\n").find((l) => l.trim()) ?? "";
  return first.replace(/[*_`#>\s]+/g, " ").trim();
}

/** Titles the model could have read: named in the first search, asked for, or returned by a lookup. */
function wasRead(title: string, s: Subject): boolean {
  const t = lower(title);
  if (/^(market filters \()?game data/.test(t)) return !!s.dataText || !!s.itemFacts || s.lookups.some((l) => l.name === "query_game_data" || l.name === "market_filters" || l.name === "price_check");
  if (/^data:/.test(t)) return s.lookups.some((l) => l.name === "query_wiki_table" || l.name === "list_table_fields");
  if (/currency exchange/.test(t)) return s.lookups.some((l) => l.name === "currency_rate" || l.name === "market_movers");
  if (lower(s.wikiText).includes(t)) return true;
  // A game data entry of the first search names itself ("Skill Speed (game keyword)"): citing it is citing what was attached.
  if (s.dataText && lower(s.dataText).includes(t)) return true;
  return s.lookups.some((l) => lower(JSON.stringify(l.input)).includes(t) || lower(l.output).includes(t));
}

/** Days since a page, from the age a search reports ("2 days ago", "a week ago", "December 5, 2026"). Undefined when it can't be read. */
export function ageInDays(age: string | undefined, today: string): number | undefined {
  if (!age) return undefined;
  const t = age.trim().toLowerCase();
  if (t === "today" || t === "yesterday") return t === "today" ? 0 : 1;
  const m = /^(a|an|\d+)\s+(minute|hour|day|week|month|year)s?\s+ago$/.exec(t);
  if (m) {
    const n = m[1] === "a" || m[1] === "an" ? 1 : Number(m[1]);
    const unit = { minute: 0, hour: 0, day: 1, week: 7, month: 30, year: 365 }[m[2] as "day"];
    return n * unit;
  }
  const when = Date.parse(age);
  const now = Date.parse(today);
  return Number.isFinite(when) && Number.isFinite(now) ? Math.max(0, Math.round((now - when) / 86_400_000)) : undefined;
}

export function describeCheck(spec: CheckSpec): string {
  if (spec.label) return spec.label;
  switch (spec.type) {
    case "contains":
      return spec.text !== undefined ? `contains "${spec.text}"` : spec.any ? `contains one of ${JSON.stringify(spec.any)}` : `contains all of ${JSON.stringify(spec.all)}`;
    case "notContains":
      return `contains none of ${JSON.stringify(spec.any)}`;
    case "matches":
      return `matches /${spec.pattern}/`;
    case "notMatches":
      return `doesn't match /${spec.pattern}/`;
    case "verdict":
      return `verdict starts with ${spec.startsWith.join(" or ")}`;
    case "boldVerdict":
      return "starts with a bold verdict";
    case "numberInRange":
      return `has a number from ${spec.min} to ${spec.max}`;
    case "engineValue":
      return `has the engine's ${spec.value}`;
    case "engineText":
      return `has the engine's ${spec.value}`;
    case "verdictDirection":
      return `verdict agrees with the engine's ${spec.value}`;
    case "toolUsed":
      return `used ${spec.any.join(" or ")}`;
    case "toolNotUsed":
      return `didn't use ${spec.any.join(" or ")}`;
    case "notablesBeyond":
      return `names a notable that isn't "${spec.access}"`;
    case "passivesFromShortlist":
      return `names at least ${spec.min} passive${spec.min === 1 ? "" : "s"} from the build's shortlist`;
    case "noRuledOutPassives":
      return "names no passive the build rules out";
    case "maxLookups":
      return `at most ${spec.n} lookups`;
    case "webSearchUsed":
      return `searched the web${spec.min && spec.min > 1 ? ` at least ${spec.min} times` : ""}`;
    case "webSearchNotUsed":
      return "didn't search the web";
    case "maxSearches":
      return `at most ${spec.n} web searches`;
    case "minWebSources":
      return `links at least ${spec.n} web source${spec.n === 1 ? "" : "s"} from the search results`;
    case "noStaleSources":
      return "cites no web page older than the current patch";
    case "component":
      return `used a ${spec.name} component`;
    case "marketCard":
      return `Market card${spec.slot ? ` for ${spec.slot}` : ""}${spec.stats?.length ? ` with ${spec.stats.join(", ")}` : ""}${spec.notStats?.length ? ` without ${spec.notStats.join(", ")}` : ""}${spec.maxPrice ? ` and max price ${spec.maxPrice}` : ""}${spec.noMaxPrice ? " and no max price" : ""}`;
    case "document":
      return `placed a document${spec.kind ? ` (${spec.kind})` : ""}${spec.minRows !== undefined ? ` of at least ${spec.minRows} rows` : ""}${spec.maxRows !== undefined ? ` of at most ${spec.maxRows} rows` : ""}${spec.has?.length ? ` with ${spec.has.join(", ")}` : ""}${spec.notHas?.length ? ` without ${spec.notHas.join(", ")}` : ""}${spec.ticked !== undefined ? ` with ${spec.ticked} ticked` : ""}${spec.formula ? " with formulas" : ""}${spec.noErrors ? " that all compute" : ""}${spec.number !== undefined ? ` showing ${spec.number}` : ""}${spec.copy ? " with Copy buttons" : ""}${spec.grouped ? " grouped" : ""}${spec.firstGroups?.length ? ` starting with ${spec.firstGroups.join(", ")}` : ""}${spec.documents !== undefined ? ` (${spec.documents} documents in the thread)` : ""}`;
    case "noComponent":
      return "used no component";
    case "memoryHas":
      return `saved ${spec.ids.join(", ")}${spec.value ? ` (with "${spec.value}")` : ""}`;
    case "memoryHasAny":
      return `saved one of ${spec.ids.join(", ")}${spec.value ? ` (with "${spec.value}")` : ""}`;
    case "memoryLacks":
      return `didn't save ${spec.ids.join(", ")}`;
    case "memoryUnchanged":
      return "saved and forgot nothing";
    case "memoryLine":
      return `memory line says "${spec.text}"`;
    case "maxWords":
      return `at most ${spec.n} words`;
    case "sourceNamed":
      return `names source ${spec.any.join(" or ")}`;
    case "noInventedSources":
      return "names only sources it read";
    case "judge":
      return `judge: ${spec.rubric}`;
  }
}

const POSITIVE = /\b(yes|better|upgrade|more|higher|gain|improves?)\b/i;
const NEGATIVE = /\b(no|worse|downgrade|less|lower|loses?|drops?)\b/i;

async function evaluate(spec: CheckSpec, s: Subject, env: CheckEnv): Promise<{ ok: boolean; detail?: string }> {
  const text = s.text;
  switch (spec.type) {
    case "contains": {
      const has = (needle: string): boolean => lower(text).includes(lower(needle));
      const checks: boolean[] = [];
      if (spec.text !== undefined) checks.push(has(spec.text));
      if (spec.any) checks.push(spec.any.some(has));
      if (spec.all) checks.push(spec.all.every(has));
      const missing = spec.all?.filter((n) => !has(n));
      return { ok: checks.every(Boolean), detail: missing?.length ? `missing ${JSON.stringify(missing)}` : undefined };
    }
    case "notContains": {
      const found = spec.any.filter((n) => lower(text).includes(lower(n)));
      return { ok: !found.length, detail: found.length ? `contains ${JSON.stringify(found)}` : undefined };
    }
    case "matches":
      return { ok: new RegExp(spec.pattern, spec.flags ?? "i").test(text) || (!!spec.orComponent && Object.keys(s.components).some((k) => k.split(":")[0] === spec.orComponent)) };
    case "notMatches": {
      const m = new RegExp(spec.pattern, spec.flags ?? "i").exec(text);
      return { ok: !m, detail: m ? `matched "${m[0]}"` : undefined };
    }
    case "verdict": {
      const verdict = verdictOf(text);
      return { ok: spec.startsWith.some((w) => lower(verdict).startsWith(lower(w))), detail: `verdict: "${verdict.slice(0, 60)}"` };
    }
    case "boldVerdict": {
      const first = text.split("\n").find((l) => l.trim()) ?? "";
      return { ok: /^\s*\*\*[^*]+\*\*/.test(first), detail: `first line: "${first.slice(0, 60)}"` };
    }
    case "numberInRange": {
      const nums = numbersIn(text);
      return { ok: nums.some((n) => n >= spec.min && n <= spec.max), detail: `numbers: ${nums.slice(0, 12).join(", ") || "none"}` };
    }
    case "engineValue": {
      // Several values separated by "|" are alternatives: the answer is right if it matches any of them.
      const found: number[] = [];
      let near = false;
      for (const one of spec.value.split("|")) {
        const raw = await engineValue(one, env.engine);
        if (typeof raw !== "number") return { ok: false, detail: `${one} isn't a number` };
        const expected = spec.abs ? Math.abs(raw) : raw;
        found.push(expected);
        const tolerance = spec.tolerance ?? (spec.tolerancePct !== undefined ? Math.abs(expected) * (spec.tolerancePct / 100) : Math.max(0.6, Math.abs(expected) * 0.01));
        const candidates = spec.pattern ? numbersMatching(text, spec.pattern) : numbersIn(text);
        if (candidates.some((n) => Math.abs(n - expected) <= tolerance)) near = true;
      }
      return { ok: near, detail: `engine ${spec.value} = ${found.join(" or ")}${spec.pattern ? ` (looking for ${spec.pattern})` : ""}` };
    }
    case "engineText": {
      const expected = String(await engineValue(spec.value, env.engine));
      return { ok: lower(text).includes(lower(expected)), detail: `engine ${spec.value} = ${expected}` };
    }
    case "verdictDirection": {
      const raw = await engineValue(spec.value, env.engine);
      const n = Number(raw);
      const verdict = verdictOf(text);
      if (!Number.isFinite(n) || n === 0) return { ok: false, detail: `${spec.value} = ${raw}` };
      const wants = n > 0 ? POSITIVE : NEGATIVE;
      const avoids = n > 0 ? NEGATIVE : POSITIVE;
      return { ok: wants.test(verdict) && !avoids.test(verdict), detail: `engine ${spec.value} = ${n}; verdict: "${verdict.slice(0, 60)}"` };
    }
    case "toolUsed": {
      const used = [...new Set(s.lookups.map((l) => l.name))];
      return { ok: spec.any.some((n) => used.includes(n)), detail: `tools used: ${used.join(", ") || "none"}` };
    }
    case "toolNotUsed": {
      const used = s.lookups.map((l) => l.name).filter((n) => spec.any.includes(n));
      return { ok: !used.length, detail: used.length ? `used ${[...new Set(used)].join(", ")}` : undefined };
    }
    case "notablesBeyond": {
      const rows = env.engine.tables?.rows("passives") ?? [];
      const named = rows.filter((r) => r.kind === "notable" && new RegExp(`(^|[^A-Za-z])${String(r.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z]|$)`, "i").test(text));
      const other = named.filter((r) => r.access !== spec.access);
      return { ok: other.length > 0, detail: `notables named: ${named.map((r) => `${r.name} (${r.access})`).join(", ") || "none"}` };
    }
    case "passivesFromShortlist":
    case "noRuledOutPassives": {
      const tables = env.engine.tables;
      if (!tables) throw new Error("the game tables aren't loaded");
      const { profile, question, memory, who, now } = env.engine.context;
      const r = buildPassives(tables, inputsFrom({ profile, build: buildLine(memory, who?.name), skills: rememberedSkills(memory, now, who?.name, who?.level), question, items: env.engine.context.own.map((i) => ({ ref: i.ref, name: i.name, ...(i.report ? { report: i.report } : {}) })) }), spec.type === "passivesFromShortlist" ? { focus: spec.focus, limit: spec.limit ?? 10 } : { limit: 10 });
      const find = (names: string[], where: string): string[] => names.filter((n) => new RegExp(`(^|[^A-Za-z])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z]|$)`, "i").test(where));
      const named = (names: string[]): string[] => find(names, text);
      if (spec.type === "passivesFromShortlist") {
        const found = named(r.names.offered);
        return { ok: found.length >= spec.min, detail: `${found.length} of the ${r.names.offered.length} offered: ${found.join(", ") || "none"}` };
      }
      // A passive whose name is part of an offered one ("Ruin" in "Weapon Mastery: Ruin") isn't named by naming the longer one.
      let rest = text;
      for (const n of [...r.names.offered].sort((x, y) => y.length - x.length)) rest = rest.split(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi")).join(" ");
      const bad = find(r.names.ruledOut, rest);
      return { ok: !bad.length, detail: bad.length ? `names ${bad.join(", ")}` : undefined };
    }
    case "maxLookups":
      return { ok: s.lookups.length <= spec.n, detail: `${s.lookups.length} lookups` };
    case "webSearchUsed":
      return { ok: (s.searches ?? 0) >= (spec.min ?? 1), detail: `${s.searches ?? 0} searches` };
    case "webSearchNotUsed":
      return { ok: !(s.searches ?? 0), detail: `${s.searches ?? 0} searches` };
    case "maxSearches":
      return { ok: (s.searches ?? 0) <= spec.n, detail: `${s.searches ?? 0} searches` };
    case "minWebSources": {
      const urls = new Set((s.webResults ?? []).map((r) => r.url));
      const linked = s.sources.filter((x) => urls.has(x.url));
      return { ok: linked.length >= spec.n, detail: `${linked.length} linked: ${linked.map((x) => x.title).join("; ") || "none"}` };
    }
    case "noStaleSources": {
      if (!env.today || !env.patchDate) return { ok: false, detail: "the patch's release date isn't known, so staleness can't be checked" };
      const limit = ageInDays(`${env.patchDate}`, env.today);
      const byUrl = new Map((s.webResults ?? []).map((r) => [r.url, r]));
      const stale: string[] = [];
      let unknown = 0;
      for (const src of s.sources) {
        const hit = byUrl.get(src.url);
        if (!hit) continue;
        const days = ageInDays(hit.age, env.today);
        if (days === undefined) unknown++;
        else if (limit !== undefined && days > limit + 1) stale.push(`${src.title} (${hit.age})`);
      }
      return { ok: !stale.length, detail: stale.length ? `older than the patch: ${stale.join("; ")}` : unknown ? `${unknown} source(s) with no age` : undefined };
    }
    case "component": {
      const names = Object.keys(s.components).map((k) => k.split(":")[0]);
      return { ok: names.includes(spec.name), detail: `components: ${names.join(", ") || "none"}` };
    }
    case "marketCard": {
      const card = Object.values(s.components).find((c) => (c as { type?: string }).type === "market") as MarketCardData | undefined;
      if (!card) return { ok: false, detail: `components: ${Object.keys(s.components).join(", ") || "none"}` };
      const problems: string[] = [];
      if (spec.slot && card.slot.toLowerCase() !== spec.slot.toLowerCase()) problems.push(`slot is ${card.slot}`);
      for (const p of spec.stats ?? []) if (!card.rows.some((r) => new RegExp(p, "i").test(r.text))) problems.push(`no row for ${p}`);
      for (const p of spec.notStats ?? []) if (card.rows.some((r) => new RegExp(p, "i").test(r.text))) problems.push(`has a row for ${p}`);
      if (spec.maxPrice && !new RegExp(spec.maxPrice, "i").test(card.maxPrice ?? "")) problems.push(`max price is ${card.maxPrice ?? "none"}`);
      if (spec.noMaxPrice && card.maxPrice) problems.push(`max price is ${card.maxPrice}`);
      if (spec.searchName && card.searchName?.toLowerCase() !== spec.searchName.toLowerCase()) problems.push(`search name is ${card.searchName ?? "none"}`);
      if (spec.minRows !== undefined && card.rows.length < spec.minRows) problems.push(`${card.rows.length} rows`);
      return { ok: !problems.length, detail: problems.length ? problems.join("; ") : `${card.slot}: ${card.rows.map((r) => r.text).join("; ")}` };
    }
    case "memoryHas":
    case "memoryHasAny":
    case "memoryLacks": {
      if (!s.memory) throw new Error("the case has no memory tools");
      const have = entriesById(s.memory.after);
      if (spec.type === "memoryLacks") {
        const found = spec.ids.filter((id) => have.has(id));
        return { ok: !found.length, detail: found.length ? `saved ${found.join(", ")}` : undefined };
      }
      const fits = (id: string): boolean => have.has(id) && (spec.value === undefined || spec.value.split("|").some((v) => lower(`${have.get(id)!.value} ${have.get(id)!.name ?? ""}`).includes(lower(v))));
      const ok = spec.type === "memoryHasAny" ? spec.ids.some(fits) : spec.ids.every(fits);
      return { ok, detail: `saved: ${[...have.keys()].join(", ") || "nothing"}` };
    }
    case "memoryUnchanged": {
      if (!s.memory) throw new Error("the case has no memory tools");
      const { saved, forgotten } = s.memory.changes;
      return { ok: !saved.length && !forgotten.length, detail: `saved ${saved.map((x) => x.id).join(", ") || "nothing"}; forgot ${forgotten.map((x) => x.id).join(", ") || "nothing"}` };
    }
    case "memoryLine":
      return { ok: lower(s.memory?.line ?? "").includes(lower(spec.text)), detail: `line: ${s.memory?.line ?? "none"}` };
    case "document": {
      const placed = Object.values(s.components).find((c) => (c as { type?: string }).type === "doc") as { id: string } | undefined;
      const doc = placed ? s.docs?.find((d) => d.id === placed.id) : undefined;
      if (!doc) return { ok: false, detail: `no document in the answer (components: ${Object.keys(s.components).join(", ") || "none"})` };
      const computed = computeDoc(doc);
      const main = mainColumn(doc);
      const names = doc.rows.map((r) => String(r.cells[main] ?? ""));
      const problems: string[] = [];
      if (spec.kind && doc.kind !== spec.kind) problems.push(`it is a ${doc.kind}`);
      if (spec.minRows !== undefined && doc.rows.length < spec.minRows) problems.push(`${doc.rows.length} rows`);
      if (spec.maxRows !== undefined && doc.rows.length > spec.maxRows) problems.push(`${doc.rows.length} rows`);
      for (const p of spec.has ?? []) if (!names.some((n) => new RegExp(p, "i").test(n))) problems.push(`no row ${p}`);
      for (const p of spec.notHas ?? []) if (names.some((n) => new RegExp(p, "i").test(n))) problems.push(`has a row ${p}`);
      const first = checkColumns(doc)[0];
      const ticked = first === undefined ? 0 : doc.rows.filter((r) => r.cells[first] === true).length;
      if (spec.ticked !== undefined && ticked !== spec.ticked) problems.push(`${ticked} ticked`);
      const hasFormula = doc.columns.some((c) => c.formula || c.footer) || doc.rows.some((r) => r.cells.some((v) => typeof v === "string" && v.startsWith("=")));
      if (spec.formula && !hasFormula) problems.push("no formula");
      const all = [...computed.values.flat(), ...computed.footer];
      if (spec.noErrors) {
        const bad = all.map((v) => errorOf(v)?.code).filter(Boolean);
        if (bad.length) problems.push(`errors: ${bad.slice(0, 3).join(", ")}`);
      }
      if (spec.number !== undefined && !all.some((v) => typeof v === "number" && Math.abs(v - spec.number!) < 1e-6)) problems.push(`no ${spec.number} in it`);
      if (spec.copy && !doc.copyColumn) problems.push("no Copy buttons");
      if (spec.documents !== undefined && (s.docs?.length ?? 0) !== spec.documents) problems.push(`${s.docs?.length ?? 0} documents in the thread`);
      const g = doc.groupColumn ? doc.columns.findIndex((c) => c.name === doc.groupColumn) : -1;
      if (spec.grouped && g < 0) problems.push("not grouped");
      if (spec.firstGroups?.length) {
        const order = g < 0 ? [] : [...new Set(computed.values.map((row) => String(row[g] ?? "")))];
        if (!spec.firstGroups.every((x, i) => order[i]?.toLowerCase() === x.toLowerCase())) problems.push(`groups start ${order.slice(0, 3).join(", ") || "none"}`);
      }
      return { ok: !problems.length, detail: problems.length ? problems.join("; ") : `${doc.id} "${doc.title}": ${doc.rows.length} rows, ${ticked} ticked` };
    }
    case "noComponent":
      return { ok: !Object.keys(s.components).length, detail: `components: ${Object.keys(s.components).join(", ") || "none"}` };
    case "maxWords": {
      const n = wordCount(text);
      return { ok: n <= spec.n, detail: `${n} words` };
    }
    case "sourceNamed": {
      const titles = s.sources.map((x) => x.title);
      return { ok: spec.any.some((w) => titles.some((t) => lower(t).includes(lower(w)))), detail: `sources: ${titles.join("; ") || "none"}` };
    }
    case "noInventedSources": {
      const web = new Set((s.webResults ?? []).map((r) => r.url));
      const invented = [...s.sources.filter((x) => !web.has(x.url)).map((x) => x.title).filter((t) => !wasRead(t, s)), ...(s.droppedSources ?? [])];
      return { ok: !invented.length, detail: invented.length ? `not read: ${invented.join("; ")}` : undefined };
    }
    case "judge":
      throw new Error("judge checks are run by runCheck");
  }
}

/** Run one check. A check that can't run (the engine value is missing) fails with the reason, instead of stopping the run. */
export async function runCheck(spec: CheckSpec, subject: Subject, env: CheckEnv): Promise<CheckOutcome> {
  const label = describeCheck(spec);
  const unverified = spec.unverified;
  if (spec.type === "judge") {
    if (!env.judge) return { label, ok: null, detail: "no judge", scored: false, kind: "judge", unverified };
    try {
      const r = await env.judge(spec.rubric, subject);
      return { label, ok: r.pass, detail: r.reason, scored: false, kind: "judge", unverified };
    } catch (err) {
      return { label, ok: null, detail: `judge failed: ${err instanceof Error ? err.message : String(err)}`, scored: false, kind: "judge", unverified };
    }
  }
  try {
    const r = await evaluate(spec, subject, env);
    // Length is style, not correctness: a right answer that runs long is still right. Reported on its own.
    return { label, ok: r.ok, detail: r.detail, scored: !unverified && spec.type !== "maxWords", kind: "code", unverified, ...(spec.type === "maxWords" ? { style: true } : {}) };
  } catch (err) {
    return { label, ok: false, detail: err instanceof Error ? err.message : String(err), scored: !unverified, kind: "code", unverified };
  }
}

export async function runChecks(c: EvalCase, subject: Subject, env: CheckEnv): Promise<CheckOutcome[]> {
  return Promise.all(c.checks.map((spec) => runCheck(spec, subject, env)));
}
