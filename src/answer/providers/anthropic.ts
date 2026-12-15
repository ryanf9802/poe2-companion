import type Anthropic from "@anthropic-ai/sdk";
import type { AssistantMessage, Capabilities, ChatRequest, ChatResult, Message, Provider, StopReason, ToolCall, Usage } from "../types";

type Params = Anthropic.Beta.MessageCreateParamsStreaming;
type Reply = Anthropic.Beta.BetaMessage;
type Block = Reply["content"][number];

/** The part of the SDK client the adapter uses, so tests can stand in for it. */
export interface AnthropicClientLike {
  beta: {
    messages: {
      stream(params: Params): { on(event: "text", listener: (delta: string) => void): unknown; finalMessage(): Promise<Reply> };
    };
  };
}

export interface AnthropicOptions {
  client: AnthropicClientLike;
  model: string;
  capabilities: Capabilities;
}

const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** A request the API refuses because of an optional feature: leave the feature out and try again. */
const OPTIONAL_FEATURE_ERROR = /effort|output_config|fallback|beta/i;

function toParams(m: Message): Anthropic.Beta.BetaMessageParam {
  if (m.role === "user") return { role: "user", content: m.text };
  if (m.role === "tool") {
    return { role: "user", content: m.results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.id, content: r.content, ...(r.isError ? { is_error: true } : {}) })) };
  }
  // Thinking and fallback blocks go back exactly as they came, or the API rejects the turn.
  if (m.state?.provider === "anthropic") return { role: "assistant", content: m.state.data as Anthropic.Beta.BetaContentBlockParam[] };
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (m.text) blocks.push({ type: "text", text: m.text });
  for (const c of m.toolCalls) blocks.push({ type: "tool_use", id: c.id, name: c.name, input: c.input });
  return { role: "assistant", content: blocks };
}

const STOPS: Record<string, StopReason> = {
  tool_use: "wants_tools",
  refusal: "refused",
  max_tokens: "cut_off",
  model_context_window_exceeded: "cut_off",
};

function usageOf(reply: Reply): Usage {
  const u = reply.usage;
  return {
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
    searches: u.server_tool_use?.web_search_requests ?? 0,
  };
}

/** Turn the finished reply into our message. Tool calls made before a server-side fallback are void and aren't sent back. */
export function fromReply(reply: Reply): ChatResult {
  const lastFallback = reply.content.findLastIndex((b: Block) => b.type === "fallback");
  const kept = reply.content.filter((b: Block, i: number) => b.type !== "tool_use" || i > lastFallback);
  const toolCalls: ToolCall[] = kept
    .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use")
    .map((b) => ({ id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> }));
  const text = kept
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const message: AssistantMessage = { role: "assistant", text, toolCalls, state: { provider: "anthropic", data: kept } };
  let stop: StopReason = STOPS[reply.stop_reason ?? ""] ?? "answered";
  if (stop === "wants_tools" && !toolCalls.length) stop = "answered";
  return { message, usage: usageOf(reply), stop };
}

export class AnthropicProvider implements Provider {
  readonly id = "anthropic" as const;
  private effort: boolean;
  private fallbacks: boolean;

  constructor(private readonly o: AnthropicOptions) {
    this.effort = o.capabilities.effort;
    this.fallbacks = o.capabilities.fallbacks;
  }

  private params(req: ChatRequest): Params {
    const { capabilities } = this.o;
    return {
      model: this.o.model,
      max_tokens: req.maxTokens,
      system: [{ type: "text", text: req.system, ...(capabilities.caching ? { cache_control: { type: "ephemeral" } } : {}) }],
      tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
      tool_choice: { type: req.allowTools ? "auto" : "none" },
      ...(this.effort && req.effort ? { output_config: { effort: req.effort } } : {}),
      ...(this.fallbacks ? { betas: [FALLBACK_BETA], fallbacks: "default" } : {}),
      messages: req.messages.map(toParams),
    } as Params;
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    for (let attempt = 0; ; attempt++) {
      try {
        const stream = this.o.client.beta.messages.stream(this.params(req));
        if (req.onText) stream.on("text", req.onText);
        return fromReply(await stream.finalMessage());
      } catch (err) {
        // A model that doesn't take the effort or fallback setting: drop it (for good) and ask again.
        const status = (err as { status?: number }).status;
        const message = err instanceof Error ? err.message : "";
        if (attempt === 0 && status === 400 && OPTIONAL_FEATURE_ERROR.test(message) && (this.effort || this.fallbacks)) {
          this.effort = false;
          this.fallbacks = false;
          continue;
        }
        throw err;
      }
    }
  }
}
