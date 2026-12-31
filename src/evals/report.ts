import { formatMoney } from "../answer/cost";
import type { ModelInfo } from "../answer/types";
import { CATEGORIES, type Category } from "./types";
import { describeExtraction, type Attempt, type EvalRun } from "./runner";

export interface ReportInfo {
  models: ModelInfo[];
  gameVersion: string;
  wikiVersion?: string;
  judgeModel?: string;
  runs: number;
  fake: boolean;
}

const pct = (n: number, d: number): string => (d ? `${Math.round((n / d) * 100)}% (${n}/${d})` : "–");
const mean = (xs: number[]): number | undefined => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
const median = (xs: number[]): number | undefined => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1]! + s[mid]!) / 2;
};
const secs = (ms: number | undefined): string => (ms === undefined ? "–" : `${(ms / 1000).toFixed(1)} s`);
const dollars = (n: number | undefined): string => (n === undefined ? "–" : n < 0.01 ? `$${n.toFixed(4)}` : formatMoney(n));
const cell = (s: string): string => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Attempts that count toward the pass rate: they ran, aren't meta questions, and had checks that count. */
const graded = (a: Attempt): boolean => a.category !== "meta" && a.status !== "skipped" && a.passed !== null;

export interface ModelSummary {
  model: string;
  provider: string;
  graded: number;
  passed: number;
  byCategory: Partial<Record<Category, { graded: number; passed: number }>>;
  /** Answers within their word limit, out of those that have one. */
  short: number;
  measured: number;
  /** Mean over answers whose cost is known; undefined when none is. */
  avgCost?: number;
  unpriced: number;
  totalCost: number;
  avgMs?: number;
  medianMs?: number;
  avgLookups?: number;
  /** Web searches per answer, over the answers that could search. */
  avgSearches?: number;
  /** Searches whose price isn't confirmed, so the cost figures leave them out. */
  searchesUnpriced: number;
  errors: number;
  skipped: number;
}

export type CaseVerdict = "split" | "always" | "never" | "flaky" | "few";

export interface CaseRow {
  caseId: string;
  category: Category;
  /** Per model: attempts that were graded, and how many passed. */
  models: Array<{ model: string; graded: number; passed: number }>;
  /**
   * split: the models differ in how often they pass (the cases that tell them apart).
   * always: every model passed every time (a candidate to retire, once there's enough evidence).
   * never: every model failed every time (a broken check, or too hard for all of them).
   * flaky: the models pass equally often, but not always.
   * few: too little evidence to say (under 3 graded answers).
   */
  verdict: CaseVerdict;
}

/** How often each case passes, per model, and which cases split the models. Meta cases and attempts with nothing scored are left out. */
export function caseRows(run: EvalRun): CaseRow[] {
  const rows = new Map<string, CaseRow>();
  for (const a of run.attempts.filter(graded)) {
    const row = rows.get(a.caseId) ?? { caseId: a.caseId, category: a.category, models: [], verdict: "few" as CaseVerdict };
    let m = row.models.find((x) => x.model === a.model);
    if (!m) row.models.push((m = { model: a.model, graded: 0, passed: 0 }));
    m.graded++;
    if (a.passed) m.passed++;
    rows.set(a.caseId, row);
  }
  for (const row of rows.values()) {
    row.models.sort((x, y) => x.model.localeCompare(y.model));
    const total = row.models.reduce((n, m) => n + m.graded, 0);
    const passed = row.models.reduce((n, m) => n + m.passed, 0);
    const rate = (m: { graded: number; passed: number }): number => m.passed / m.graded;
    const rates = row.models.map(rate);
    if (total < 3) row.verdict = "few";
    else if (row.models.length > 1 && Math.max(...rates) - Math.min(...rates) > 0.0001) row.verdict = "split";
    else if (passed === total) row.verdict = "always";
    else if (passed === 0) row.verdict = "never";
    else row.verdict = "flaky";
  }
  return [...rows.values()];
}

/** The kind of a case, from its id ("trap-efficiency-spirit" is a trap): only the harder kinds have one. */
export const HARD_KINDS: Record<string, string> = {
  trap: "traps (false premise, similar names, misleading first result, unused rows)",
  multi: "several steps (combine pages, count, compare, convert, total)",
  reason: "item reasoning (limits that change the answer)",
  profile: "using the player's profile",
  honest: "honesty (no answer in any source)",
  follow: "following instructions (one word, follow-ups)",
  patch: "patch notes (what changed and when, the player's hotfix)",
  place: "knowing where the player is (decision 0023)",
  gd: "game data (counts, lists and stats from the game tables)",
  review: "gear reviews (a set of items worked out in code, #106)",
};
export const kindOf = (caseId: string): string | undefined => (caseId.split("-")[0]! in HARD_KINDS ? caseId.split("-")[0] : undefined);

export function summarize(run: EvalRun, searchPrice: (model: string) => number | null = () => null): ModelSummary[] {
  const unpricedSearches = new Map<string, number>();
  for (const a of run.attempts) if (a.usage.searches > 0 && searchPrice(a.model) === null) unpricedSearches.set(a.model, (unpricedSearches.get(a.model) ?? 0) + a.usage.searches);
  const byModel = new Map<string, Attempt[]>();
  for (const a of run.attempts) byModel.set(a.model, [...(byModel.get(a.model) ?? []), a]);
  return [...byModel.entries()].map(([model, list]) => {
    const ran = list.filter((a) => a.status !== "skipped");
    const g = list.filter(graded);
    const byCategory: ModelSummary["byCategory"] = {};
    for (const a of g) {
      const e = (byCategory[a.category] ??= { graded: 0, passed: 0 });
      e.graded++;
      if (a.passed) e.passed++;
    }
    const priced = ran.filter((a) => a.cost !== null);
    const style = ran.flatMap((a) => a.checks.filter((k) => k.style));
    return {
      model,
      provider: list[0]!.provider,
      graded: g.length,
      passed: g.filter((a) => a.passed).length,
      byCategory,
      short: style.filter((k) => k.ok).length,
      measured: style.length,
      avgCost: mean(priced.map((a) => a.cost!)),
      unpriced: ran.length - priced.length,
      totalCost: priced.reduce((s, a) => s + a.cost!, 0),
      avgMs: mean(ran.map((a) => a.ms)),
      medianMs: median(ran.map((a) => a.ms)),
      avgLookups: mean(ran.filter((a) => a.status === "done").map((a) => a.lookups.length)),
      avgSearches: ran.some((a) => a.web) ? mean(ran.filter((a) => a.web).map((a) => a.usage.searches)) : undefined,
      searchesUnpriced: unpricedSearches.get(model) ?? 0,
      errors: list.filter((a) => a.status === "error").length,
      skipped: list.filter((a) => a.status === "skipped").length,
    };
  });
}

const failedChecks = (a: Attempt): string =>
  a.checks
    .filter((c) => c.scored && c.ok !== true)
    .map((c) => `${c.label}${c.detail ? ` (${c.detail})` : ""}`)
    .join("; ");

export function renderMarkdown(run: EvalRun, info: ReportInfo): string {
  const out: string[] = [];
  const summaries = summarize(run, (id) => info.models.find((m) => m.id === id)?.searchPerK ?? null);
  out.push(`# Eval report${info.fake ? " (fake provider: the answers are scripted, not a model's)" : ""}`, "");
  out.push(`- Started ${run.startedAt}, finished ${run.finishedAt}`);
  out.push(`- Game data ${info.gameVersion}${info.wikiVersion ? `, wiki ${info.wikiVersion}` : ""}`);
  out.push(`- Models: ${info.models.map((m) => `${m.id}${m.pricesChecked ? ` (prices checked ${m.pricesChecked})` : " (price unknown)"}`).join(", ")}`);
  out.push(`- Runs per case: ${info.runs}. Lookups: ${run.tape.mode}${run.tape.mode === "live" ? "" : ` (${run.tape.hits} from the recording, ${run.tape.fresh} new, ${run.tape.misses} not recorded)`}`);
  const spent = run.answerCost + (run.judgeCost ?? 0);
  out.push(`- Spent ${dollars(spent)} on answers${run.judgeCost !== null ? ` and ${dollars(run.judgeCost)} on judging (${info.judgeModel ?? "judge"})` : ""}${run.maxCost !== undefined ? `, limit ${dollars(run.maxCost)}` : ""}`);
  if (summaries.some((s) => s.unpriced)) out.push("- Some answers have an unknown cost (no confirmed price); they aren't in the cost figures.");
  if (run.stoppedForCost) out.push(`- **Stopped early:** the next answers could have passed the cost limit, so ${run.attempts.filter((a) => a.reason === "cost limit").length} weren't started.`);
  out.push("");

  out.push("## Accuracy (code-checked cases)", "", "Meta cases and judged checks are not in these numbers. Unverified checks are left out of the score. \"Kept short\" is the share of answers within their word limit; it doesn't affect accuracy.", "");
  const used = CATEGORIES.filter((c) => c !== "meta" && summaries.some((s) => s.byCategory[c]));
  out.push(`| Model | Overall | ${used.join(" | ")} | Kept short |`, `|---|---|${used.map(() => "---").join("|")}|---|`);
  for (const s of summaries) out.push(`| ${s.model} | ${pct(s.passed, s.graded)} | ${used.map((c) => pct(s.byCategory[c]?.passed ?? 0, s.byCategory[c]?.graded ?? 0)).join(" | ")} | ${pct(s.short, s.measured)} |`);
  out.push("");

  out.push("## Cost and time per answer", "", "| Model | Avg cost | Total cost | Avg time | Median time | Avg lookups | Avg searches | Errors | Skipped |", "|---|---|---|---|---|---|---|---|---|");
  for (const s of summaries) {
    const avg = s.avgCost === undefined ? "unknown" : `${dollars(s.avgCost)}${s.unpriced ? ` (+${s.unpriced} unpriced)` : ""}`;
    out.push(`| ${s.model} | ${avg} | ${s.avgCost === undefined ? "unknown" : dollars(s.totalCost)} | ${secs(s.avgMs)} | ${secs(s.medianMs)} | ${s.avgLookups?.toFixed(1) ?? "–"} | ${s.avgSearches?.toFixed(1) ?? "–"} | ${s.errors} | ${s.skipped} |`);
  }
  const stalled = run.attempts.filter((a) => a.stalls);
  if (stalled.length) {
    const timedOut = stalled.filter((a) => a.status === "error").length;
    out.push("", `Stalls: ${stalled.length} answer${stalled.length === 1 ? "" : "s"} had a model call that stalled (${timedOut} ended in a time-out, the rest were asked again and answered; the stalled tries' cost isn't known and isn't in the costs). ${stalled.map((a) => `${a.caseId} · ${a.model}${a.stallInfo?.length ? ` (${a.stallInfo.map((i) => `try ${i.attempt + 1}, round ${i.round + 1}: ${i.reason} after ${(i.ms / 1000).toFixed(1)} s${i.retried ? ", asked again" : ", gave up"}`).join("; ")})` : ""}`).join("; ")}.`);
  }
  const unpricedTotal = summaries.reduce((n, s) => n + s.searchesUnpriced, 0);
  if (unpricedTotal) out.push("", `Web searches aren't in these costs: ${unpricedTotal} ran, and the price per search isn't confirmed (searchPerK in models.json is null).`);
  out.push("");

  const rows = caseRows(run);
  const kinds = [...new Set(rows.map((r) => kindOf(r.caseId)).filter((k): k is string => !!k))];
  if (kinds.length) {
    out.push("## Harder cases by type", "", "| Type | " + summaries.map((s) => s.model).join(" | ") + " |", "|---|" + summaries.map(() => "---").join("|") + "|");
    for (const k of kinds) {
      const mine = new Set(rows.filter((r) => kindOf(r.caseId) === k).map((r) => r.caseId));
      out.push(`| ${HARD_KINDS[k]} | ${summaries.map((s) => {
        const list = run.attempts.filter((a) => a.model === s.model && mine.has(a.caseId) && graded(a));
        return pct(list.filter((a) => a.passed).length, list.length);
      }).join(" | ")} |`);
    }
    out.push("");
  }

  out.push("## How often each case passes", "");
  if (!rows.length) out.push("No graded cases.", "");
  else {
    const split = rows.filter((r) => r.verdict === "split");
    const always = rows.filter((r) => r.verdict === "always");
    const never = rows.filter((r) => r.verdict === "never");
    const few = rows.filter((r) => r.verdict === "few");
    out.push(`${rows.length} cases: ${split.length} split the models, ${always.length} every model passed every time, ${never.length} none ever passed, ${rows.length - split.length - always.length - never.length - few.length} flaky, ${few.length} with too little evidence (under 3 graded answers).`, "");
    const cols = summaries.map((s) => s.model);
    const cellFor = (r: CaseRow, model: string): string => {
      const m = r.models.find((x) => x.model === model);
      return m ? `${m.passed}/${m.graded}` : "–";
    };
    out.push(`### Cases that split the models`, "", split.length ? `| Case | ${cols.join(" | ")} |\n|---|${cols.map(() => "---").join("|")}|\n${split.map((r) => `| ${r.caseId} | ${cols.map((c) => cellFor(r, c)).join(" | ")} |`).join("\n")}` : "None. With this run the cases don't tell the models apart.", "");
    out.push("### Candidates to retire", "", "Every model passed these every time. They no longer separate anything; keep a few as a smoke test and retire the rest once other runs agree.", "", always.length ? always.map((r) => `- ${r.caseId} (${r.models.map((m) => `${m.model} ${m.passed}/${m.graded}`).join(", ")})`).join("\n") : "None.", "");
    if (never.length) out.push("### Never passed", "", "A check may be wrong, or the case too hard for these models. Read the answers under \"Failed cases\".", "", ...never.map((r) => `- ${r.caseId}`), "");
    if (info.runs > 1 || rows.some((r) => r.models.some((m) => m.graded > 1))) {
      out.push("### Every case", "", `| Case | ${cols.join(" | ")} | |`, `|---|${cols.map(() => "---").join("|")}|---|`);
      for (const r of rows) out.push(`| ${r.caseId} | ${cols.map((c) => cellFor(r, c)).join(" | ")} | ${r.verdict === "always" ? "always" : r.verdict === "split" ? "split" : r.verdict === "never" ? "never" : ""} |`);
      out.push("");
    }
  }

  const judged = run.attempts.flatMap((a) => a.checks.filter((c) => c.kind === "judge").map((c) => ({ a, c })));
  out.push("## Model-graded checks (separate from accuracy)", "");
  if (!judged.length) out.push("None in the selected cases.");
  else if (judged.every(({ c }) => c.ok === null)) out.push("Not run. Add `--judge` to grade these with the fixed grader model.");
  else {
    out.push("| Model | Passed | Cases |", "|---|---|---|");
    for (const s of summaries) {
      const mine = judged.filter(({ a, c }) => a.model === s.model && c.ok !== null);
      out.push(`| ${s.model} | ${pct(mine.filter(({ c }) => c.ok).length, mine.length)} | ${[...new Set(mine.map(({ a }) => a.caseId))].join(", ")} |`);
    }
    out.push("", "| Case | Model | Rubric | Result | Reason |", "|---|---|---|---|---|");
    for (const { a, c } of judged) out.push(`| ${a.caseId} | ${a.model} | ${cell(c.label.replace(/^judge: /, ""))} | ${c.ok === null ? "not run" : c.ok ? "pass" : "fail"} | ${cell(c.detail ?? "")} |`);
  }
  out.push("");

  const meta = run.attempts.filter((a) => a.category === "meta" && a.status !== "skipped");
  out.push("## Meta questions (no single right answer)", "");
  if (!meta.length) out.push("None in the selected cases.");
  else {
    out.push("Each criterion is checked on its own. These are not a pass rate.", "", "| Case | Model | Criterion | Result |", "|---|---|---|---|");
    for (const a of meta) {
      if (a.status === "error") out.push(`| ${a.caseId} | ${a.model} | (no answer) | ${cell(a.reason ?? "error")} |`);
      for (const c of a.checks) out.push(`| ${a.caseId} | ${a.model} | ${cell(c.label)} | ${c.ok === null ? "not run" : `${c.ok ? "yes" : "no"}${c.detail ? ` (${cell(c.detail.slice(0, 100))})` : ""}`} |`);
    }
    out.push("");
    for (const a of meta.filter((x) => x.answer)) {
      out.push(`**${a.caseId} · ${a.model}**`, "", ...a.answer!.split("\n").map((l) => `> ${l}`), "");
      if (a.web) out.push(`Searched ${a.usage.searches} time${a.usage.searches === 1 ? "" : "s"}; pages returned: ${a.webResults?.map((w) => `${w.title}${w.age ? ` (${w.age})` : ""}`).join("; ") || "none"}`, "");
    }
  }

  const unverified = new Map<string, string>();
  for (const a of run.attempts) for (const c of a.checks) if (c.unverified) unverified.set(`${a.caseId}: ${c.label}`, c.unverified);
  out.push("## Unverified checks (shown, not scored)", "");
  if (!unverified.size) out.push("None.");
  for (const [k, v] of unverified) out.push(`- ${k} — ${v}`);
  out.push("");

  const failures = run.attempts.filter((a) => a.category !== "meta" && (a.status === "error" || (a.status === "done" && a.passed === false)));
  out.push("## Failed cases", "");
  if (!failures.length) out.push("None.", "");
  for (const a of failures) {
    out.push(`### ${a.caseId} · ${a.model}${info.runs > 1 ? ` · run ${a.run}` : ""}`, "");
    if (a.status === "error") out.push(`No answer: ${a.reason}`, "");
    else {
      out.push(`Failed: ${failedChecks(a)}`, "");
      out.push(`Lookups: ${a.lookups.map((l) => l.name).join(", ") || "none"} · ${secs(a.ms)} · ${a.cost === null ? "cost unknown" : dollars(a.cost)}`, "");
      if (a.extraction) out.push(`Memory: ${describeExtraction(a.extraction)}`, "");
      out.push(...(a.answer ?? "").split("\n").map((l) => `> ${l}`), "");
    }
  }
  const skipped = run.attempts.filter((a) => a.status === "skipped" && a.reason !== "cost limit");
  if (skipped.length) {
    out.push("## Skipped", "");
    for (const a of skipped) out.push(`- ${a.caseId} · ${a.model}: ${a.reason}`);
    out.push("");
  }
  return out.join("\n");
}

/** The JSON report: everything in the run, plus the summaries. */
export function renderJson(run: EvalRun, info: ReportInfo): string {
  return JSON.stringify({ info: { ...info, models: info.models.map((m) => m.id) }, summaries: summarize(run, (id) => info.models.find((m) => m.id === id)?.searchPerK ?? null), cases: caseRows(run), run }, null, 2);
}
