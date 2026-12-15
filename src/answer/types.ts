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

/** answered: done. wants_tools: it called tools and expects results. refused: it declined. cut_off: ran out of room. */
export type StopReason = "answered" | "wants_tools" | "refused" | "cut_off";

export type Effort = "low" | "medium" | "high";

export interface ChatRequest {
  system: string;
  messages: Message[];
  tools: ToolDef[];
  /** False when the model has to answer now, without calling tools. */
  allowTools: boolean;
  maxTokens: number;
  /** How hard to think. Ignored by models that don't support it (capabilities.effort). */
  effort?: Effort;
  /** Streamed text, as it arrives. */
  onText?: (delta: string) => void;
  // Server-side web search (#22) will be one more optional field here, used only when the model's
  // capabilities.webSearch is true. Usage.searches already counts what the provider ran.
}

export interface ChatResult {
  message: AssistantMessage;
  usage: Usage;
  stop: StopReason;
}

/** What a model can do. Flags that are false make the adapter leave the feature out, so answers still work. */
export interface Capabilities {
  /** Prompt caching we have to ask for (Anthropic). Providers that cache on their own don't need the flag. */
  caching: boolean;
  /** A search the provider runs itself. Not used yet. */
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
