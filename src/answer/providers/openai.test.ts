import { describe, expect, it } from "vitest";
import { chunk, fakeOpenAI } from "../testing";
import type { Capabilities, ChatRequest } from "../types";
import { OpenAIProvider } from "./openai";

const caps: Capabilities = { caching: false, webSearch: false, effort: true, fallbacks: false };
const req = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  system: "sys",
  messages: [{ role: "user", text: "hi" }],
  tools: [{ name: "t", description: "d", parameters: { type: "object", properties: { q: { type: "string" } }, required: ["q"] } }],
  allowTools: true,
  maxTokens: 500,
  effort: "medium",
  ...over,
});
const say = (text: string) => [chunk({ content: text }), chunk({}, "stop"), chunk({}, null, { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 })];
const make = (streams = [say("ok")], options: Partial<ConstructorParameters<typeof OpenAIProvider>[0]> = {}) => {
  const client = fakeOpenAI(streams);
  return { client, provider: new OpenAIProvider({ client, model: "gpt-x", capabilities: caps, ...options }) };
};

describe("OpenAI adapter", () => {
  it("sends the system prompt, the tools as functions, usage streaming and effort", async () => {
    const { client, provider } = make();
    await provider.chat(req());
    expect(client.requests[0]).toMatchObject({
      model: "gpt-x",
      stream: true,
      stream_options: { include_usage: true },
      max_completion_tokens: 500,
      reasoning_effort: "medium",
      tool_choice: "auto",
      messages: [{ role: "system", content: "sys" }, { role: "user", content: "hi" }],
      tools: [{ type: "function", function: { name: "t", description: "d", parameters: { type: "object", properties: { q: { type: "string" } }, required: ["q"] } } }],
    });
  });

  it("forces one tool for a side call", async () => {
    const { client, provider } = make([say("ok")]);
    await provider.chat(req({ forceTool: "remember" }));
    expect(client.requests[0]).toMatchObject({ tool_choice: { type: "function", function: { name: "remember" } } });
  });

  it("leaves out effort the model lacks, turns tools off with tool_choice none, and uses max_tokens for compatible services", async () => {
    const { client, provider } = make([say("ok")], { capabilities: { ...caps, effort: false }, compatible: true });
    await provider.chat(req({ allowTools: false }));
    const sent = client.requests[0]!;
    expect(sent).not.toHaveProperty("reasoning_effort");
    expect(sent).not.toHaveProperty("max_completion_tokens");
    expect(sent).toMatchObject({ max_tokens: 500, tool_choice: "none" });
  });

  it("converts calls and results into assistant tool_calls and tool messages", async () => {
    const { client, provider } = make();
    await provider.chat(
      req({
        messages: [
          { role: "user", text: "q" },
          { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "t", input: { q: "x" } }] },
          { role: "tool", results: [{ id: "c1", content: "bad", isError: true }] },
        ],
      }),
    );
    expect(client.requests[0]!.messages).toEqual([
      { role: "system", content: "sys" },
      { role: "user", content: "q" },
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "t", arguments: '{"q":"x"}' } }] },
      { role: "tool", tool_call_id: "c1", content: "Error: bad" },
    ]);
  });

  it("assembles streamed tool calls (several, out of order) and streams text", async () => {
    const { provider } = make([
      [
        chunk({ content: "a" }),
        chunk({ tool_calls: [{ index: 1, id: "c2", type: "function", function: { name: "t", arguments: '{"q":' } }] }),
        chunk({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "t", arguments: '{"q":"one"}' } }] }),
        chunk({ tool_calls: [{ index: 1, function: { arguments: '"two"}' } }] }),
        chunk({}, "tool_calls"),
      ],
    ]);
    const got: string[] = [];
    const r = await provider.chat(req({ onText: (d) => got.push(d) }));
    expect(got).toEqual(["a"]);
    expect(r.stop).toBe("wants_tools");
    expect(r.message.toolCalls).toEqual([
      { id: "c1", name: "t", input: { q: "one" } },
      { id: "c2", name: "t", input: { q: "two" } },
    ]);
  });

  it("takes cached tokens out of the input count", async () => {
    const { provider } = make([[chunk({ content: "x" }), chunk({}, "stop"), chunk({}, null, { prompt_tokens: 1000, completion_tokens: 40, total_tokens: 1040, prompt_tokens_details: { cached_tokens: 800 } })]]);
    expect((await provider.chat(req())).usage).toEqual({ input: 200, output: 40, cacheRead: 800, cacheWrite: 0, searches: 0 });
  });

  it("maps finish reasons and refusals", async () => {
    expect((await make([[chunk({ content: "x" }), chunk({}, "length")]]).provider.chat(req())).stop).toBe("cut_off");
    expect((await make([[chunk({ refusal: "No." }), chunk({}, "stop")]]).provider.chat(req())).stop).toBe("refused");
    expect((await make([[chunk({}, "content_filter")]]).provider.chat(req())).stop).toBe("refused");
  });

  it("calls it a tool turn when a compatible service says stop but called a tool", async () => {
    const { provider } = make([[chunk({ tool_calls: [{ index: 0, id: "c", type: "function", function: { name: "t", arguments: "{}" } }] }), chunk({}, "stop")]]);
    expect((await provider.chat(req())).stop).toBe("wants_tools");
  });

  it("gives a call with broken arguments an empty input, for the tool to complain about", async () => {
    const { provider } = make([[chunk({ tool_calls: [{ index: 0, id: "c", type: "function", function: { name: "t", arguments: "{oops" } }] }), chunk({}, "tool_calls")]]);
    expect((await provider.chat(req())).message.toolCalls).toEqual([{ id: "c", name: "t", input: {} }]);
  });
});
