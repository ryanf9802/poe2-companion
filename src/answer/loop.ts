import { describeLookup, type ToolRunner } from "./tools";
import { addUsage, NO_USAGE, type Effort, type Message, type Provider, type StopReason, type ToolDef, type ToolResult, type Usage } from "./types";

/** Model calls that may use tools. The call after these has to answer with what it found. */
export const MAX_LOOKUP_ROUNDS = 6;

export interface LookupTrace {
  name: string;
  input: Record<string, unknown>;
  ms: number;
  chars: number;
  output: string;
  error?: string;
}

export interface LoopOptions {
  provider: Provider;
  system: string;
  messages: Message[];
  tools: ToolDef[];
  run: ToolRunner;
  maxTokens: number;
  effort?: Effort;
  onText?: (delta: string) => void;
  /** A lookup is starting: anything streamed so far was thinking aloud, not the answer. */
  onLookup?: (label: string) => void;
  onTool?: (info: { name: string; input: unknown; ms: number; chars: number; error?: string }) => void;
}

export interface LoopResult {
  /** The text of the last model call. */
  text: string;
  usage: Usage;
  /** Model calls made. */
  rounds: number;
  lookups: LookupTrace[];
  stop: StopReason;
}

/** An error that carries what was spent before it happened, so the cost can still be recorded. */
export class LoopError extends Error {
  constructor(
    message: string,
    readonly partial: Pick<LoopResult, "usage" | "rounds" | "lookups">,
    readonly original?: unknown,
  ) {
    super(message);
  }
}

/** Ask, run whatever lookups the model wants, and repeat until it answers. */
export async function runLoop(o: LoopOptions): Promise<LoopResult> {
  const messages = [...o.messages];
  let usage = NO_USAGE;
  const lookups: LookupTrace[] = [];
  let rounds = 0;
  try {
    for (let round = 0; ; round++) {
      const reply = await o.provider.chat({
        system: o.system,
        messages,
        tools: o.tools,
        allowTools: round < MAX_LOOKUP_ROUNDS,
        maxTokens: o.maxTokens,
        effort: o.effort,
        onText: o.onText,
      });
      rounds++;
      usage = addUsage(usage, reply.usage);
      if (reply.stop === "refused") throw new Error("The model declined to answer this one. Try rephrasing.");
      const { message } = reply;
      if (reply.stop !== "wants_tools" || !message.toolCalls.length || round >= MAX_LOOKUP_ROUNDS) {
        return { text: message.text, usage, rounds, lookups, stop: reply.stop };
      }
      const first = message.toolCalls[0]!;
      o.onLookup?.(describeLookup(first.name, first.input));
      const results = await Promise.all(
        message.toolCalls.map(async (call): Promise<ToolResult> => {
          const started = Date.now();
          const trace = (output: string, error?: string): void => {
            const ms = Date.now() - started;
            lookups.push({ name: call.name, input: call.input, ms, chars: output.length, output, ...(error ? { error } : {}) });
            o.onTool?.({ name: call.name, input: call.input, ms, chars: error ? 0 : output.length, ...(error ? { error } : {}) });
          };
          try {
            const text = await o.run(call);
            trace(text);
            return { id: call.id, content: text };
          } catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            trace(error, error);
            return { id: call.id, content: error, isError: true };
          }
        }),
      );
      messages.push(message, { role: "tool", results });
    }
  } catch (err) {
    if (err instanceof LoopError) throw err;
    throw new LoopError(err instanceof Error ? err.message : String(err), { usage, rounds, lookups }, err);
  }
}
