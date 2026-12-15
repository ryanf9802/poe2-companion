import { resolveMarker, type ComponentData, type RefLookup } from "../engine/components";
import { findMarkers } from "../engine/markers";
import { splitSources } from "../engine/wiki/lookup";
import { LoopError, runLoop, type LookupTrace } from "./loop";
import { buildMessages, SYSTEM_PROMPT, type PromptInput } from "./prompt";
import { TOOLS, type ToolRunner } from "./tools";
import type { Effort, Provider, StopReason, Usage } from "./types";

export interface FinishedAnswer {
  /** The answer without its sources line. */
  text: string;
  sources: { title: string; url: string }[];
  /** Data for each component marker in the answer, by marker key. */
  components: Record<string, ComponentData>;
}

/** The model names the pages it used on a last line, which becomes links; component markers are resolved from engine data. Anything unresolvable is dropped. */
export function finishAnswer(raw: string, refLookup: RefLookup | undefined, onDropped?: (marker: string, why: string) => void): FinishedAnswer {
  const { text, sources } = splitSources(raw);
  const components: Record<string, ComponentData> = {};
  if (refLookup) {
    for (const m of findMarkers(text)) {
      const data = resolveMarker(m.name, m.args, refLookup, (why) => onDropped?.(m.key, why));
      if (data) components[m.key] = data;
    }
  }
  return { text, sources, components };
}

export interface AnswerOptions extends PromptInput {
  provider: Provider;
  run: ToolRunner;
  refLookup?: RefLookup;
  effort?: Effort;
  maxTokens?: number;
  onText?: (delta: string) => void;
  /** A wiki lookup is starting; text streamed before it isn't part of the answer. */
  onLookup?: (label: string) => void;
  onTool?: (info: { name: string; input: unknown; ms: number; chars: number; error?: string }) => void;
  onComponentDropped?: (marker: string, why: string) => void;
}

export interface AnswerResult extends FinishedAnswer {
  /** Everything the model wrote in its last call, sources line included. */
  raw: string;
  usage: Usage;
  rounds: number;
  lookups: LookupTrace[];
  stop: StopReason;
  ms: number;
}

/** Spent before an answer failed. */
export type FailedAnswer = Pick<AnswerResult, "usage" | "rounds" | "lookups" | "ms">;

/** One question, start to finish: the prompt, the tool loop, the sources and the components. The app and the eval runner both call this. */
export async function answer(o: AnswerOptions): Promise<AnswerResult> {
  const started = Date.now();
  try {
    const loop = await runLoop({
      provider: o.provider,
      system: SYSTEM_PROMPT,
      messages: buildMessages(o),
      tools: TOOLS,
      run: o.run,
      maxTokens: o.maxTokens ?? 8000,
      effort: o.effort ?? "medium",
      onText: o.onText,
      onLookup: o.onLookup,
      onTool: o.onTool,
    });
    const finished = finishAnswer(loop.text, o.refLookup, o.onComponentDropped);
    return { ...finished, raw: loop.text, usage: loop.usage, rounds: loop.rounds, lookups: loop.lookups, stop: loop.stop, ms: Date.now() - started };
  } catch (err) {
    if (err instanceof LoopError) throw new AnswerError(err.message, { usage: err.partial.usage, rounds: err.partial.rounds, lookups: err.partial.lookups, ms: Date.now() - started }, err.original);
    throw err;
  }
}

export class AnswerError extends Error {
  constructor(
    message: string,
    readonly partial: FailedAnswer,
    readonly original?: unknown,
  ) {
    super(message);
  }
}
