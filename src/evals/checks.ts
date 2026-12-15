import type { LookupTrace } from "../answer/loop";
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
}

export interface CheckEnv {
  engine: EngineEnv;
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
  if (/^data:/.test(t)) return s.lookups.some((l) => l.name === "query_wiki_table" || l.name === "list_table_fields");
  if (/currency exchange/.test(t)) return s.lookups.some((l) => l.name === "currency_rate");
  if (lower(s.wikiText).includes(t)) return true;
  return s.lookups.some((l) => lower(JSON.stringify(l.input)).includes(t) || lower(l.output).includes(t));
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
    case "maxLookups":
      return `at most ${spec.n} lookups`;
    case "component":
      return `used a ${spec.name} component`;
    case "noComponent":
      return "used no component";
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
      return { ok: new RegExp(spec.pattern, spec.flags ?? "i").test(text) };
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
      const raw = await engineValue(spec.value, env.engine);
      if (typeof raw !== "number") return { ok: false, detail: `${spec.value} isn't a number` };
      const expected = spec.abs ? Math.abs(raw) : raw;
      const tolerance = spec.tolerance ?? Math.max(0.6, Math.abs(expected) * 0.01);
      const candidates = spec.pattern ? numbersMatching(text, spec.pattern) : numbersIn(text);
      const near = candidates.some((n) => Math.abs(n - expected) <= tolerance);
      return { ok: near, detail: `engine ${spec.value} = ${expected}${spec.pattern ? ` (looking for ${spec.pattern})` : ""}` };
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
    case "maxLookups":
      return { ok: s.lookups.length <= spec.n, detail: `${s.lookups.length} lookups` };
    case "component": {
      const names = Object.keys(s.components).map((k) => k.split(":")[0]);
      return { ok: names.includes(spec.name), detail: `components: ${names.join(", ") || "none"}` };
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
      const invented = s.sources.map((x) => x.title).filter((t) => !wasRead(t, s));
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
