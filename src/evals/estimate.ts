import { costOf } from "../answer/cost";
import type { ModelInfo, Usage } from "../answer/types";

/**
 * What one answer typically uses before the first real one is measured: the system prompt and tools, the item facts, a lookup or
 * two and the answer, over the model calls of a typical answer. Real answers vary a lot (the app has seen $0.03 to $0.27 on one model).
 */
export const TYPICAL_ANSWER: Usage = { input: 14_000, output: 900, cacheRead: 0, cacheWrite: 0, searches: 0 };
/** One judged check: the question, the answer and the rubric in, a line of JSON out. */
export const TYPICAL_JUDGING: Usage = { input: 900, output: 60, cacheRead: 0, cacheWrite: 0, searches: 0 };

export const estimateAnswer = (m: ModelInfo): number | null => costOf(TYPICAL_ANSWER, m);
export const estimateJudging = (m: ModelInfo): number | null => costOf(TYPICAL_JUDGING, m);

export interface Estimate {
  answers: number;
  perModel: Array<{ model: string; answers: number; each: number | null; total: number | null }>;
  judging: { checks: number; total: number | null } | undefined;
  /** Null when any price is unknown. */
  total: number | null;
}

export function estimateRun(o: { cases: number; judgedChecks: number; models: ModelInfo[]; runs: number; judge?: ModelInfo }): Estimate {
  const perModel = o.models.map((m) => {
    const each = estimateAnswer(m);
    const answers = o.cases * o.runs;
    return { model: m.id, answers, each, total: each === null ? null : each * answers };
  });
  const checks = o.judge ? o.judgedChecks * o.models.length * o.runs : 0;
  const eachJudge = o.judge ? estimateJudging(o.judge) : null;
  const judging = o.judge ? { checks, total: eachJudge === null ? null : eachJudge * checks } : undefined;
  const parts = [...perModel.map((p) => p.total), judging?.total ?? 0];
  return { answers: perModel.reduce((s, p) => s + p.answers, 0), perModel, judging, total: parts.some((p) => p === null) ? null : parts.reduce((s, p) => s! + p!, 0) };
}
