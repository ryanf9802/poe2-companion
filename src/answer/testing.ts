// Fake SDK clients for tests: they return recorded-style responses and keep what they were sent.
import type Anthropic from "@anthropic-ai/sdk";
import type OpenAI from "openai";
import type { AnthropicClientLike } from "./providers/anthropic";
import type { OpenAIClientLike } from "./providers/openai";

type Reply = Anthropic.Beta.BetaMessage;
type Chunk = OpenAI.Chat.Completions.ChatCompletionChunk;

export const anthropicReply = (stop_reason: string, content: unknown[], usage: Record<string, unknown> = {}): Reply =>
  ({ stop_reason, content, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: null, server_tool_use: null, ...usage } }) as unknown as Reply;

export function fakeAnthropic(replies: Array<Reply | Error>): AnthropicClientLike & { requests: Record<string, unknown>[] } {
  const requests: Record<string, unknown>[] = [];
  return {
    requests,
    beta: {
      messages: {
        stream(params) {
          requests.push(JSON.parse(JSON.stringify(params)) as Record<string, unknown>);
          const next = replies[Math.min(requests.length, replies.length) - 1]!;
          const texts: Array<(d: string) => void> = [];
          const blocks: Array<(b: Reply["content"][number]) => void> = [];
          const events: Array<() => void> = [];
          return {
            on(event: "text" | "contentBlock" | "streamEvent", listener: ((d: string) => void) | ((b: Reply["content"][number]) => void) | (() => void)) {
              if (event === "text") texts.push(listener as (d: string) => void);
              else if (event === "contentBlock") blocks.push(listener as (b: Reply["content"][number]) => void);
              else events.push(listener as () => void);
            },
            async finalMessage() {
              if (next instanceof Error) throw next;
              for (const e of events) e();
              for (const b of next.content) {
                if (b.type === "text") for (const l of texts) l(b.text ?? "");
                else for (const l of blocks) l(b);
              }
              return next;
            },
          };
        },
      },
    },
  };
}

export const chunk = (delta: Record<string, unknown>, finish: string | null = null, usage?: Record<string, unknown>): Chunk =>
  ({ id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: delta || finish ? [{ index: 0, delta, finish_reason: finish }] : [], ...(usage ? { usage } : {}) }) as unknown as Chunk;

export function fakeOpenAI(streams: Chunk[][]): OpenAIClientLike & { requests: Record<string, unknown>[] } {
  const requests: Record<string, unknown>[] = [];
  return {
    requests,
    chat: {
      completions: {
        async create(params) {
          requests.push(JSON.parse(JSON.stringify(params)) as Record<string, unknown>);
          const chunks = streams[Math.min(requests.length, streams.length) - 1]!;
          return (async function* () {
            for (const c of chunks) yield c;
          })();
        },
      },
    },
  };
}
