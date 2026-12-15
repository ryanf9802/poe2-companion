import { formatMoney } from "../answer/cost";
import type { ModelInfo } from "../answer/types";
import { CATEGORIES, type Category } from "./types";
import type { Attempt, EvalRun } from "./runner";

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
  errors: number;
  skipped: number;
}

export function summarize(run: EvalRun): ModelSummary[] {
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
  const summaries = summarize(run);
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

  out.push("## Cost and time per answer", "", "| Model | Avg cost | Total cost | Avg time | Median time | Avg lookups | Errors | Skipped |", "|---|---|---|---|---|---|---|---|");
  for (const s of summaries) {
    const avg = s.avgCost === undefined ? "unknown" : `${dollars(s.avgCost)}${s.unpriced ? ` (+${s.unpriced} unpriced)` : ""}`;
    out.push(`| ${s.model} | ${avg} | ${s.avgCost === undefined ? "unknown" : dollars(s.totalCost)} | ${secs(s.avgMs)} | ${secs(s.medianMs)} | ${s.avgLookups?.toFixed(1) ?? "–"} | ${s.errors} | ${s.skipped} |`);
  }
  out.push("");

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
    for (const a of meta.filter((x) => x.answer)) out.push(`**${a.caseId} · ${a.model}**`, "", ...a.answer!.split("\n").map((l) => `> ${l}`), "");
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
  return JSON.stringify({ info: { ...info, models: info.models.map((m) => m.id) }, summaries: summarize(run), run }, null, 2);
}
