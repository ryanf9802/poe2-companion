// Our own types for talking to a model. Nothing outside src/answer/providers/ knows a provider's SDK types.

export type ProviderId = "anthropic" | "openai";

/** A tool the model may call. Defined once as JSON Schema; each adapter converts it. */
export interface ToolDef {
  name: string;
  description: string;
  parameters: { type: "object"; properties: Record<string, unknown>; required?: string[] };
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolResult {
  id: string;
  content: string;
  isError?: boolean;
}

/** Provider state that must go back unchanged next turn (Anthropic thinking and fallback blocks, say). The loop never looks inside. */
export interface ProviderState {
  provider: ProviderId;
  data: unknown;
}

export interface UserMessage {
  role: "user";
  text: string;
}
export interface AssistantMessage {
  role: "assistant";
  text: string;
  toolCalls: ToolCall[];
  state?: ProviderState;
}
export interface ToolResultsMessage {
  role: "tool";
  results: ToolResult[];
}
export type Message = UserMessage | AssistantMessage | ToolResultsMessage;

/** Tokens by kind. `input` excludes tokens read from or written to the cache. */
export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Searches the provider ran on its side (the web search of #22). */
  searches: number;
}

export const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0 };

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    searches: a.searches + b.searches,
  };
}

/**
 * answered: done. wants_tools: it called tools and expects results. refused: it declined. cut_off: ran out of room.
 * paused: the provider stopped a long turn (Anthropic's pause_turn) and expects the same conversation back to carry on.
 */
export type StopReason = "answered" | "wants_tools" | "refused" | "cut_off" | "paused";

/** A page the provider's web search returned. The only URLs an answer may link to (decision 0021). */
export interface WebResult {
  title: string;
  url: string;
  /** How old the page is, as the search reports it ("2 days ago"). */
  age?: string;
}

/** The provider's own web search (#22). The adapter turns this into its tool; it is left out for models that can't search. */
export interface WebSearchRequest {
  /** Searches allowed in one question. */
  maxUses: number;
  /** Sites that must never appear in results. */
  blockedDomains: string[];
}

export type Effort = "low" | "medium" | "high";

export interface ChatRequest {
  system: string;
  messages: Message[];
  tools: ToolDef[];
  /** False when the model has to answer now, without calling tools. */
  allowTools: boolean;
  /** The model must call this tool (a forced call: structured output for a small side task). */
  forceTool?: string;
  maxTokens: number;
  /** How hard to think. Ignored by models that don't support it (capabilities.effort). */
  effort?: Effort;
  /** Streamed text, as it arrives. */
  onText?: (delta: string) => void;
  /** Offer the provider's web search. Ignored when the model's capabilities.webSearch is false. */
  webSearch?: WebSearchRequest;
  /** A web search is starting (with its query, when known). */
  onWebSearch?: (query: string) => void;
  /** Set by the watchdog (providers/watchdog.ts): the adapter stops the request when this fires. */
  signal?: AbortSignal;
  /** The adapter calls this for every real event of the stream, so the watchdog can tell a slow answer from a stalled one. */
  onActivity?: () => void;
  /** When the question as a whole runs out of time (epoch ms), and which model call of it this is (0 is the first). */
  deadline?: number;
  round?: number;
}

export interface ChatResult {
  message: AssistantMessage;
  usage: Usage;
  stop: StopReason;
  /** Pages the web search returned in this call. */
  webResults?: WebResult[];
  /** Things that went wrong with an optional feature and were worked around (a search that failed, say). For the log, never for the player. */
  warnings?: string[];
  /** Times this call stalled and was asked again (the stalled tries' cost isn't known: only the last try's usage is here). */
  stalls?: number;
  /** What each stall was (providers/watchdog.ts StallInfo), for the eval report. */
  stallInfo?: Array<{ ms: number; round: number; attempt: number; retried: boolean; reason: string }>;
}

/** What a model can do. Flags that are false make the adapter leave the feature out, so answers still work. */
export interface Capabilities {
  /** Prompt caching we have to ask for (Anthropic). Providers that cache on their own don't need the flag. */
  caching: boolean;
  /** A search the provider runs itself (Anthropic's hosted web search). */
  webSearch: boolean;
  /** Reasoning effort setting. */
  effort: boolean;
  /** Anthropic's server-side fallback to another model when one refuses. */
  fallbacks: boolean;
}

export interface Provider {
  readonly id: ProviderId;
  chat(request: ChatRequest): Promise<ChatResult>;
}

/** One entry of models.json. */
export interface ModelInfo {
  id: string;
  provider: ProviderId;
  label: string;
  /** False: not in the Settings list, and a saved choice of it falls back to the default. Evals can still use it. */
  offered?: boolean;
  /** The model setup preselects for its provider. */
  providerDefault?: boolean;
  /** US dollars per million tokens; null when not confirmed. */
  inputPerM: number | null;
  outputPerM: number | null;
  cacheReadPerM: number | null;
  cacheWritePerM: number | null;
  /** US dollars per 1000 provider-side searches; null when not confirmed. */
  searchPerK: number | null;
  /** Date the prices were checked (YYYY-MM-DD); null when there are none. */
  pricesChecked: string | null;
  capabilities: Capabilities;
  note?: string;
}
