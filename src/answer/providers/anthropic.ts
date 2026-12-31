import type Anthropic from "@anthropic-ai/sdk";
import type { AssistantMessage, Capabilities, ChatRequest, ChatResult, Message, Provider, StopReason, ToolCall, Usage, WebResult } from "../types";

type Params = Anthropic.Beta.MessageCreateParamsStreaming;
type Reply = Anthropic.Beta.BetaMessage;
type Block = Reply["content"][number];

/** The part of the SDK client the adapter uses, so tests can stand in for it. */
export interface AnthropicClientLike {
  beta: {
    messages: {
      stream(params: Params, options?: { signal?: AbortSignal }): {
        on(event: "text", listener: (delta: string) => void): unknown;
        on(event: "streamEvent", listener: () => void): unknown;
        on(event: "contentBlock", listener: (block: Block) => void): unknown;
        finalMessage(): Promise<Reply>;
      };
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
/** A refusal that names the web search (not enabled for the account, a site it can't use, ...). The answer carries on without it. */
const WEB_SEARCH_ERROR = /web[_ ]search|allowed_domains|blocked_domains|search tool|domain/i;
/** Told to the model when the search had to be dropped, so it says so instead of guessing. */
const SEARCH_DOWN_NOTE = "Web search is unavailable right now. If the question needed it, say that you couldn't search and answer only from the wiki and the tables.";
/** Blocks the provider ran on its side. They go back unchanged, and they aren't the answer. */
const SERVER_BLOCKS = new Set(["server_tool_use", "web_search_tool_result", "code_execution_tool_result", "bash_code_execution_tool_result", "text_editor_code_execution_tool_result"]);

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
  pause_turn: "paused",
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

/** The pages a reply's web searches returned, and any error a search reported. */
function searchOutcome(content: Block[]): { results: WebResult[]; warnings: string[] } {
  const results: WebResult[] = [];
  const warnings: string[] = [];
  for (const b of content) {
    if (b.type !== "web_search_tool_result") continue;
    const c = b.content;
    if (Array.isArray(c)) for (const r of c) results.push({ title: r.title, url: r.url, ...(r.page_age ? { age: r.page_age } : {}) });
    else if (c && typeof c === "object") warnings.push(`web search error: ${(c as { error_code?: string }).error_code ?? "unknown"}`);
  }
  return { results, warnings };
}

/** Turn the finished reply into our message. Tool calls made before a server-side fallback are void and aren't sent back. */
export function fromReply(reply: Reply): ChatResult {
  const lastFallback = reply.content.findLastIndex((b: Block) => b.type === "fallback");
  const kept = reply.content.filter((b: Block, i: number) => b.type !== "tool_use" || i > lastFallback);
  const toolCalls: ToolCall[] = kept
    .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use")
    .map((b) => ({ id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> }));
  // Text written before a server-side search ("let me look that up") isn't the answer: keep what follows the last one.
  const lastServer = kept.findLastIndex((b: Block) => SERVER_BLOCKS.has(b.type));
  const textOf = (from: number): string =>
    kept
      .filter((b, i): b is Anthropic.Beta.BetaTextBlock => b.type === "text" && i > from)
      .map((b) => b.text)
      .join("");
  const text = textOf(lastServer) || textOf(-1);
  const { results: webResults, warnings } = searchOutcome(kept);
  const message: AssistantMessage = { role: "assistant", text, toolCalls, state: { provider: "anthropic", data: kept } };
  let stop: StopReason = STOPS[reply.stop_reason ?? ""] ?? "answered";
  if (stop === "wants_tools" && !toolCalls.length) stop = "answered";
  return { message, usage: usageOf(reply), stop, webResults, warnings };
}

/** Our webSearch request as the provider's tool. "direct" only: no code-execution blocks, which made it slower and needed a bigger model. */
function webSearchTool(w: NonNullable<ChatRequest["webSearch"]>): Anthropic.Beta.BetaToolUnion {
  return { type: "web_search_20260318", name: "web_search", max_uses: w.maxUses, allowed_callers: ["direct"], ...(w.blockedDomains.length ? { blocked_domains: w.blockedDomains } : {}) };
}

/** Messages without the blocks of server-side search, for asking again once the search has had to be dropped. */
function withoutSearch(messages: Anthropic.Beta.BetaMessageParam[]): Anthropic.Beta.BetaMessageParam[] {
  return messages.map((m) => (m.role === "assistant" && Array.isArray(m.content) ? { ...m, content: m.content.filter((b) => !SERVER_BLOCKS.has(b.type)) } : m));
}

export class AnthropicProvider implements Provider {
  readonly id = "anthropic" as const;
  private effort: boolean;
  private fallbacks: boolean;
  private webSearch: boolean;
  /** Why the search was dropped, kept so the log can say. */
  private searchDropped: string | undefined;

  constructor(private readonly o: AnthropicOptions) {
    this.effort = o.capabilities.effort;
    this.fallbacks = o.capabilities.fallbacks;
    this.webSearch = o.capabilities.webSearch;
  }

  private params(req: ChatRequest): Params {
    const { capabilities } = this.o;
    const search = this.webSearch && req.webSearch ? req.webSearch : undefined;
    const system = this.searchDropped && req.webSearch ? `${req.system}\n\n${SEARCH_DOWN_NOTE}` : req.system;
    const messages = req.messages.map(toParams);
    return {
      model: this.o.model,
      max_tokens: req.maxTokens,
      system: [{ type: "text", text: system, ...(capabilities.caching ? { cache_control: { type: "ephemeral" } } : {}) }],
      tools: [...req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })), ...(search ? [webSearchTool(search)] : [])],
      tool_choice: req.forceTool ? { type: "tool", name: req.forceTool } : { type: req.allowTools ? "auto" : "none" },
      // A forced tool call is a plain structured-output call: no effort setting (which can switch thinking on, and thinking can't be combined with a forced tool) and no fallbacks.
      ...(this.effort && req.effort && !req.forceTool ? { output_config: { effort: req.effort } } : {}),
      ...(this.fallbacks && !req.forceTool ? { betas: [FALLBACK_BETA], fallbacks: "default" } : {}),
      messages: search || !req.webSearch ? messages : withoutSearch(messages),
    } as Params;
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    for (let attempt = 0; ; attempt++) {
      try {
        const stream = this.o.client.beta.messages.stream(this.params(req), req.signal ? { signal: req.signal } : undefined);
        if (req.onActivity) stream.on("streamEvent", req.onActivity);
        if (req.onText) stream.on("text", req.onText);
        if (req.onWebSearch) {
          const onSearch = req.onWebSearch;
          stream.on("contentBlock", (b) => {
            if (b.type === "server_tool_use" && b.name === "web_search") onSearch(String((b.input as { query?: unknown } | null)?.query ?? ""));
          });
        }
        const result = fromReply(await stream.finalMessage());
        return this.searchDropped ? { ...result, warnings: [...(result.warnings ?? []), `web search dropped: ${this.searchDropped}`] } : result;
      } catch (err) {
        // A model that doesn't take the effort or fallback setting: drop it (for good) and ask again.
        const status = (err as { status?: number }).status;
        const message = err instanceof Error ? err.message : "";
        // A search that can't be used (not enabled for the account, a site it can't read): leave it out and say so.
        if (attempt < 2 && this.webSearch && req.webSearch && (status === 400 || status === 403) && WEB_SEARCH_ERROR.test(message)) {
          this.webSearch = false;
          this.searchDropped = `${status} ${message.slice(0, 160)}`;
          continue;
        }
        if (attempt < 2 && status === 400 && OPTIONAL_FEATURE_ERROR.test(message) && (this.effort || this.fallbacks)) {
          this.effort = false;
          this.fallbacks = false;
          continue;
        }
        throw err;
      }
    }
  }
}
