import type OpenAI from "openai";
import type { AssistantMessage, Capabilities, ChatRequest, ChatResult, Message, Provider, StopReason, ToolCall, Usage } from "../types";

type Chunk = OpenAI.Chat.Completions.ChatCompletionChunk;
type Param = OpenAI.Chat.Completions.ChatCompletionMessageParam;
type CreateParams = OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming;

/** The part of the SDK client the adapter uses, so tests can stand in for it. */
export interface OpenAIClientLike {
  chat: { completions: { create(params: CreateParams, options?: { signal?: AbortSignal }): PromiseLike<AsyncIterable<Chunk>> } };
}

export interface OpenAIOptions {
  client: OpenAIClientLike;
  model: string;
  capabilities: Capabilities;
  /** True when talking to a service other than OpenAI itself: it may only know the older max_tokens name. */
  compatible?: boolean;
}

function toParams(system: string, messages: Message[]): Param[] {
  const out: Param[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", content: m.text });
    else if (m.role === "tool") {
      for (const r of m.results) out.push({ role: "tool", tool_call_id: r.id, content: r.isError ? `Error: ${r.content}` : r.content });
    } else {
      out.push({
        role: "assistant",
        content: m.text || null,
        ...(m.toolCalls.length
          ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.input) } })) }
          : {}),
      });
    }
  }
  return out;
}

const FINISH: Record<string, StopReason> = { tool_calls: "wants_tools", function_call: "wants_tools", length: "cut_off", content_filter: "refused" };

function parseArguments(text: string): Record<string, unknown> {
  if (!text.trim()) return {};
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export class OpenAIProvider implements Provider {
  readonly id = "openai" as const;

  constructor(private readonly o: OpenAIOptions) {}

  async chat(req: ChatRequest): Promise<ChatResult> {
    const { capabilities } = this.o;
    const params: CreateParams = {
      model: this.o.model,
      stream: true,
      stream_options: { include_usage: true },
      messages: toParams(req.system, req.messages),
      tools: req.tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.parameters } })),
      tool_choice: req.forceTool ? { type: "function" as const, function: { name: req.forceTool } } : req.allowTools ? "auto" : "none",
      ...(this.o.compatible ? { max_tokens: req.maxTokens } : { max_completion_tokens: req.maxTokens }),
      ...(capabilities.effort && req.effort ? { reasoning_effort: req.effort } : {}),
    };
    const stream = await this.o.client.chat.completions.create(params, req.signal ? { signal: req.signal } : undefined);

    let text = "";
    let refusal = "";
    let finish: string | null = null;
    let usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0 };
    const calls = new Map<number, { id: string; name: string; args: string }>();
    for await (const chunk of stream) {
      req.onActivity?.();
      if (chunk.usage) {
        const cached = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
        // prompt_tokens counts cached tokens too; ours doesn't.
        usage = { input: Math.max(0, chunk.usage.prompt_tokens - cached), output: chunk.usage.completion_tokens, cacheRead: cached, cacheWrite: 0, searches: 0 };
      }
      const choice = chunk.choices[0];
      if (!choice) continue;
      const delta = choice.delta;
      if (delta.content) {
        text += delta.content;
        req.onText?.(delta.content);
      }
      if (delta.refusal) refusal += delta.refusal;
      for (const t of delta.tool_calls ?? []) {
        const call = calls.get(t.index) ?? { id: "", name: "", args: "" };
        if (t.id) call.id = t.id;
        if (t.function?.name) call.name += t.function.name;
        if (t.function?.arguments) call.args += t.function.arguments;
        calls.set(t.index, call);
      }
      if (choice.finish_reason) finish = choice.finish_reason;
    }

    const toolCalls: ToolCall[] = [...calls.entries()]
      .sort(([a], [b]) => a - b)
      .filter(([, c]) => c.name)
      .map(([i, c]) => ({ id: c.id || `call_${i}`, name: c.name, input: parseArguments(c.args) }));
    const message: AssistantMessage = { role: "assistant", text: text || refusal, toolCalls };
    let stop: StopReason = refusal && !toolCalls.length ? "refused" : (FINISH[finish ?? ""] ?? "answered");
    // Some compatible services say "stop" even when they called a tool.
    if (toolCalls.length && stop === "answered") stop = "wants_tools";
    if (stop === "wants_tools" && !toolCalls.length) stop = "answered";
    return { message, usage, stop };
  }
}
