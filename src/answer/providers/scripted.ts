import type { AssistantMessage, ChatRequest, ChatResult, Provider, ProviderId, StopReason, ToolCall, Usage } from "../types";
import { NO_USAGE } from "../types";

/** One scripted model turn. */
export interface Step {
  text?: string;
  toolCalls?: Array<Omit<ToolCall, "id"> & { id?: string }>;
  usage?: Partial<Usage>;
  stop?: StopReason;
}

/**
 * A model that follows a script, for tests and the runner's --fake mode. It makes no network call.
 * Each call to chat() plays the next step (the last step repeats), streams its text, and keeps what it was asked.
 */
export class ScriptedProvider implements Provider {
  readonly requests: ChatRequest[] = [];
  private next = 0;

  constructor(
    private readonly script: Step[] | ((req: ChatRequest, call: number) => Step),
    readonly id: ProviderId = "anthropic",
  ) {}

  async chat(req: ChatRequest): Promise<ChatResult> {
    this.requests.push({ ...req, messages: [...req.messages] });
    const n = this.next++;
    const step = typeof this.script === "function" ? this.script(req, n) : this.script[Math.min(n, this.script.length - 1)]!;
    const text = step.text ?? "";
    for (let i = 0; i < text.length; i += 40) req.onText?.(text.slice(i, i + 40));
    const toolCalls = (step.toolCalls ?? []).map((c, i) => ({ id: c.id ?? `call_${n}_${i}`, name: c.name, input: c.input }));
    const message: AssistantMessage = { role: "assistant", text, toolCalls };
    return { message, usage: { ...NO_USAGE, ...step.usage }, stop: step.stop ?? (toolCalls.length ? "wants_tools" : "answered") };
  }
}
