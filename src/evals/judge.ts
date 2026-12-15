import { costOf } from "../answer/cost";
import type { ModelInfo, Provider, Usage } from "../answer/types";
import { addUsage, NO_USAGE } from "../answer/types";
import type { Subject } from "./checks";

const JUDGE_SYSTEM = `You grade one answer from a Path of Exile 2 assistant against a short rubric.
Judge only what the rubric asks. Don't reward length or style, and don't use your own knowledge of the game to add requirements.
Reply with one line of JSON and nothing else: {"pass": true or false, "reason": "one short sentence"}`;

/** Pull the verdict out of the judge's reply. A reply that isn't the JSON asked for counts as a failed grade, with the reply as the reason. */
export function parseVerdict(reply: string): { pass: boolean; reason: string } {
  const m = /\{[\s\S]*\}/.exec(reply);
  if (m) {
    try {
      const v = JSON.parse(m[0]) as { pass?: unknown; reason?: unknown };
      if (typeof v.pass === "boolean") return { pass: v.pass, reason: typeof v.reason === "string" ? v.reason : "" };
    } catch {
      /* fall through */
    }
  }
  return { pass: false, reason: `unreadable grade: ${reply.slice(0, 120)}` };
}

export interface Judge {
  grade: (question: string, rubric: string, subject: Subject) => Promise<{ pass: boolean; reason: string }>;
  /** What the judging has cost so far. */
  usage: () => Usage;
  cost: () => number | null;
}

/** Grades with one fixed model. Its usage is kept so the report and the cost limit count it. */
export function makeJudge(provider: Provider, model: ModelInfo): Judge {
  let usage = NO_USAGE;
  return {
    async grade(question, rubric, subject) {
      const sources = subject.sources.map((s) => s.title).join("; ") || "none";
      const prompt = `Question: ${question}\n\nAnswer:\n<answer>\n${subject.text}\n</answer>\n\nSources the answer names: ${sources}\n\nRubric: ${rubric}`;
      const r = await provider.chat({ system: JUDGE_SYSTEM, messages: [{ role: "user", text: prompt }], tools: [], allowTools: false, maxTokens: 400 });
      usage = addUsage(usage, r.usage);
      return parseVerdict(r.message.text);
    },
    usage: () => usage,
    cost: () => costOf(usage, model),
  };
}
