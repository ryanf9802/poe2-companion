import { describe, expect, it } from "vitest";
import { anthropicReply, fakeAnthropic } from "../testing";
import type { Capabilities, ChatRequest } from "../types";
import { AnthropicProvider, fromReply } from "./anthropic";

const caps: Capabilities = { caching: true, webSearch: false, effort: true, fallbacks: true };
const req = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  system: "sys",
  messages: [{ role: "user", text: "hi" }],
  tools: [{ name: "t", description: "d", parameters: { type: "object", properties: {} } }],
  allowTools: true,
  maxTokens: 500,
  effort: "medium",
  ...over,
});
const answer = anthropicReply("end_turn", [{ type: "text", text: "ok" }]);

describe("Anthropic adapter", () => {
  it("sends the system prompt with caching, the tools, effort and the fallbacks beta when the model has them", async () => {
    const client = fakeAnthropic([answer]);
    await new AnthropicProvider({ client, model: "claude-x", capabilities: caps }).chat(req());
    expect(client.requests[0]).toMatchObject({
      model: "claude-x",
      max_tokens: 500,
      system: [{ type: "text", text: "sys", cache_control: { type: "ephemeral" } }],
      tools: [{ name: "t", description: "d", input_schema: { type: "object", properties: {} } }],
      tool_choice: { type: "auto" },
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content: "hi" }],
    });
  });

  it("leaves out what the model lacks, and turns tools off when asked", async () => {
    const client = fakeAnthropic([answer]);
    await new AnthropicProvider({ client, model: "m", capabilities: { caching: false, webSearch: false, effort: false, fallbacks: false } }).chat(req({ allowTools: false }));
    const sent = client.requests[0]!;
    expect(sent.system).toEqual([{ type: "text", text: "sys" }]);
    expect(sent.tool_choice).toEqual({ type: "none" });
    for (const key of ["output_config", "betas", "fallbacks"]) expect(sent).not.toHaveProperty(key);
  });

  it("forces one tool for a side call", async () => {
    const client = fakeAnthropic([answer]);
    await new AnthropicProvider({ client, model: "m", capabilities: { caching: false, webSearch: false, effort: false, fallbacks: false } }).chat(req({ forceTool: "remember" }));
    expect(client.requests[0]!.tool_choice).toEqual({ type: "tool", name: "remember" });
    // Even for a model that takes effort and fallbacks, a forced call carries neither.
    const full = fakeAnthropic([answer]);
    await new AnthropicProvider({ client: full, model: "m", capabilities: { caching: false, webSearch: false, effort: true, fallbacks: true } }).chat(req({ forceTool: "remember", effort: "medium" }));
    for (const key of ["output_config", "betas", "fallbacks", "thinking"]) expect(full.requests[0]).not.toHaveProperty(key);
  });

  it("converts tool results, and sends the provider's own blocks back unchanged", async () => {
    const client = fakeAnthropic([answer]);
    const blocks = [{ type: "thinking", thinking: "...", signature: "sig" }, { type: "tool_use", id: "t1", name: "t", input: { a: 1 } }];
    await new AnthropicProvider({ client, model: "m", capabilities: caps }).chat(
      req({
        messages: [
          { role: "user", text: "q" },
          { role: "assistant", text: "", toolCalls: [{ id: "t1", name: "t", input: { a: 1 } }], state: { provider: "anthropic", data: blocks } },
          { role: "tool", results: [{ id: "t1", content: "boom", isError: true }] },
        ],
      }),
    );
    expect(client.requests[0]!.messages).toEqual([
      { role: "user", content: "q" },
      { role: "assistant", content: blocks },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "boom", is_error: true }] },
    ]);
  });

  it("builds assistant blocks from text and calls when there is no state (another provider's turn)", async () => {
    const client = fakeAnthropic([answer]);
    await new AnthropicProvider({ client, model: "m", capabilities: caps }).chat(
      req({ messages: [{ role: "assistant", text: "so far", toolCalls: [{ id: "x", name: "t", input: {} }], state: { provider: "openai", data: 1 } }] }),
    );
    expect(client.requests[0]!.messages).toEqual([{ role: "assistant", content: [{ type: "text", text: "so far" }, { type: "tool_use", id: "x", name: "t", input: {} }] }]);
  });

  it("reports usage by kind, searches and the stop reason", () => {
    const r = fromReply(anthropicReply("max_tokens", [{ type: "text", text: "x" }], { input_tokens: 5, output_tokens: 6, cache_read_input_tokens: 7, cache_creation_input_tokens: 8, server_tool_use: { web_search_requests: 2 } }));
    expect(r.usage).toEqual({ input: 5, output: 6, cacheRead: 7, cacheWrite: 8, searches: 2 });
    expect(r.stop).toBe("cut_off");
    expect(fromReply(anthropicReply("refusal", [])).stop).toBe("refused");
    expect(fromReply(anthropicReply("tool_use", [{ type: "tool_use", id: "a", name: "t", input: {} }])).stop).toBe("wants_tools");
  });

  it("drops tool calls made before a server-side fallback", () => {
    const r = fromReply(anthropicReply("tool_use", [{ type: "tool_use", id: "old", name: "search_wiki", input: { query: "old" } }, { type: "fallback" }, { type: "tool_use", id: "new", name: "search_wiki", input: { query: "new" } }]));
    expect(r.message.toolCalls.map((c) => c.id)).toEqual(["new"]);
    expect(JSON.stringify(r.message.state)).not.toContain('"old"');
  });

  it("counts a turn whose only tool calls were void as answered", () => {
    const r = fromReply(anthropicReply("tool_use", [{ type: "tool_use", id: "old", name: "t", input: {} }, { type: "fallback" }, { type: "text", text: "done" }]));
    expect(r).toMatchObject({ stop: "answered", message: { text: "done", toolCalls: [] } });
  });

  it("streams text as it arrives", async () => {
    const client = fakeAnthropic([anthropicReply("end_turn", [{ type: "text", text: "Hello" }])]);
    const got: string[] = [];
    await new AnthropicProvider({ client, model: "m", capabilities: caps }).chat(req({ onText: (d) => got.push(d) }));
    expect(got).toEqual(["Hello"]);
  });

  it("asks again without effort and fallbacks when the model rejects them, and remembers", async () => {
    const reject = Object.assign(new Error("400 output_config.effort is not supported for this model"), { status: 400 });
    const client = fakeAnthropic([reject, answer, answer]);
    const p = new AnthropicProvider({ client, model: "m", capabilities: caps });
    expect((await p.chat(req())).message.text).toBe("ok");
    expect(client.requests).toHaveLength(2);
    expect(client.requests[0]).toHaveProperty("output_config");
    expect(client.requests[1]).not.toHaveProperty("output_config");
    expect(client.requests[1]).not.toHaveProperty("fallbacks");
    await p.chat(req());
    expect(client.requests[2]).not.toHaveProperty("output_config");
  });

  it("doesn't hide other errors", async () => {
    const client = fakeAnthropic([Object.assign(new Error("401 invalid x-api-key"), { status: 401 })]);
    await expect(new AnthropicProvider({ client, model: "m", capabilities: caps }).chat(req())).rejects.toThrow(/401/);
    expect(client.requests).toHaveLength(1);
  });
});
