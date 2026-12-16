import { describe, expect, it, vi } from "vitest";
import type { ExchangeRates } from "../engine/exchange";
import type { WikiLookup } from "../engine/wiki/lookup";
import { LoopError, MAX_LOOKUP_ROUNDS, runLoop } from "./loop";
import { AnthropicProvider } from "./providers/anthropic";
import { OpenAIProvider } from "./providers/openai";
import { ScriptedProvider, type Step } from "./providers/scripted";
import { anthropicReply, chunk, fakeAnthropic, fakeOpenAI } from "./testing";
import { makeToolRunner, TOOLS } from "./tools";
import type { Capabilities, Provider } from "./types";

const caps: Capabilities = { caching: true, webSearch: false, effort: true, fallbacks: false };
const TABLE_ARGS = { table: "areas", fields: "name", where: "has_waypoint=1" };

function runner(wiki: Partial<WikiLookup> = {}, rates: Partial<ExchangeRates> = {}) {
  return makeToolRunner({ wiki: wiki as WikiLookup, rates: rates as ExchangeRates });
}
const loopWith = (provider: Provider, run = runner()) =>
  runLoop({ provider, system: "sys", messages: [{ role: "user", text: "q" }], tools: TOOLS, run, maxTokens: 1000 });

describe("the same conversation through each adapter", () => {
  // One scripted conversation: the model thinks aloud and looks up a table, then answers.
  const anthropic = () => {
    const client = fakeAnthropic([
      anthropicReply("tool_use", [{ type: "text", text: "Let me check." }, { type: "tool_use", id: "t1", name: "query_wiki_table", input: TABLE_ARGS }], { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 3000 }),
      anthropicReply("end_turn", [{ type: "text", text: "About 100." }], { input_tokens: 150, output_tokens: 10, cache_read_input_tokens: 3000 }),
    ]);
    return { client, provider: new AnthropicProvider({ client, model: "m", capabilities: caps }), sentBack: () => (client.requests[1]!.messages as Array<{ content: unknown }>).at(-1) };
  };
  const openai = () => {
    const client = fakeOpenAI([
      [
        chunk({ role: "assistant", content: "Let me " }),
        chunk({ content: "check." }),
        chunk({ tool_calls: [{ index: 0, id: "t1", type: "function", function: { name: "query_wiki_table", arguments: '{"table":"areas",' } }] }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: '"fields":"name","where":"has_waypoint=1"}' } }] }),
        chunk({}, "tool_calls"),
        chunk({}, null, { prompt_tokens: 3100, completion_tokens: 20, total_tokens: 3120, prompt_tokens_details: { cached_tokens: 3000 } }),
      ],
      [chunk({ content: "About 100." }), chunk({}, "stop"), chunk({}, null, { prompt_tokens: 3150, completion_tokens: 10, total_tokens: 3160, prompt_tokens_details: { cached_tokens: 3000 } })],
    ]);
    return { client, provider: new OpenAIProvider({ client, model: "m", capabilities: caps }), sentBack: () => (client.requests[1]!.messages as unknown[]).at(-1) };
  };

  for (const [name, make, expectedToolMessage, usage] of [
    ["anthropic", anthropic, { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "104 rows" }] }, { input: 250, output: 30, cacheRead: 3000, cacheWrite: 3000 }],
    ["openai", openai, { role: "tool", tool_call_id: "t1", content: "104 rows" }, { input: 250, output: 30, cacheRead: 6000, cacheWrite: 0 }],
  ] as const) {
    it(`${name}: runs the lookup, feeds the result back, returns the final text and totals usage`, async () => {
      const table = vi.fn(async () => "104 rows");
      const { provider, sentBack } = make();
      const streamed: string[] = [];
      const labels: string[] = [];
      const result = await runLoop({ provider, system: "sys", messages: [{ role: "user", text: "q" }], tools: TOOLS, run: runner({ table }), maxTokens: 1000, onText: (d) => streamed.push(d), onLookup: (l) => labels.push(l) });
      expect(result.text).toBe("About 100.");
      expect(result.stop).toBe("answered");
      expect(result.rounds).toBe(2);
      expect(table).toHaveBeenCalledWith(expect.objectContaining({ table: "areas", where: "has_waypoint=1" }));
      expect(labels).toEqual(["Checking the wiki's areas data"]);
      expect(streamed.join("")).toBe("Let me check.About 100.");
      expect(sentBack()).toEqual(expectedToolMessage);
      expect(result.lookups).toMatchObject([{ name: "query_wiki_table", chars: 8, output: "104 rows" }]);
      expect(result.usage).toMatchObject({ ...usage, searches: 0 });
    });
  }
});

describe("runLoop", () => {
  it("reports a failed lookup to the model instead of failing the answer", async () => {
    const p = new ScriptedProvider([{ toolCalls: [{ id: "t1", name: "read_wiki_page", input: { title: "X" } }] }, { text: "ok" }]);
    const result = await loopWith(p, runner({ page: async () => Promise.reject(new Error("429")) }));
    expect(result.text).toBe("ok");
    expect(p.requests[1]!.messages.at(-1)).toEqual({ role: "tool", results: [{ id: "t1", content: "429", isError: true }] });
    expect(result.lookups[0]).toMatchObject({ error: "429" });
  });

  it("answers a currency question from the exchange", async () => {
    const orb = (name: string) => ({ id: name, name });
    const rate = vi.fn(async () => ({ have: orb("Divine Orb"), want: orb("Exalted Orb"), league: "L", rate: 142.8, volume: 13749, hour: Math.floor(Date.now() / 3.6e6) * 3600 - 3600 }));
    const p = new ScriptedProvider([{ toolCalls: [{ id: "t1", name: "currency_rate", input: { have: "Divine Orb", want: "Exalted Orb", amount: 2 } }] }, { text: "286" }]);
    const labels: string[] = [];
    await runLoop({ provider: p, system: "s", messages: [{ role: "user", text: "q" }], tools: TOOLS, run: runner({}, { rate }), maxTokens: 10, onLookup: (l) => labels.push(l) });
    expect(rate).toHaveBeenCalledWith("Divine Orb", "Exalted Orb", undefined);
    expect(labels).toEqual(["Checking the currency exchange"]);
    expect(JSON.stringify(p.requests[1]!.messages.at(-1))).toContain("2 Divine Orb = 286 Exalted Orb");
  });

  it("stops offering lookups after the limit and returns the last text", async () => {
    const p = new ScriptedProvider([{ text: "partial", toolCalls: [{ name: "search_wiki", input: { query: "x" } }] }]);
    const result = await loopWith(p, runner({ search: async () => "" }));
    expect(result.text).toBe("partial");
    expect(p.requests).toHaveLength(MAX_LOOKUP_ROUNDS + 1);
    expect(p.requests.map((r) => r.allowTools)).toEqual([...Array(MAX_LOOKUP_ROUNDS).fill(true), false]);
  });

  it("sends provider state back unchanged and never looks inside", async () => {
    const state = { provider: "anthropic" as const, data: [{ type: "thinking", signature: "abc" }] };
    const p = new ScriptedProvider((_req, n) => (n === 0 ? { toolCalls: [{ id: "t1", name: "search_wiki", input: { query: "x" } }] } : { text: "done" }));
    const original = p.chat.bind(p);
    p.chat = async (req) => {
      const r = await original(req);
      return r.stop === "wants_tools" ? { ...r, message: { ...r.message, state } } : r;
    };
    await loopWith(p, runner({ search: async () => "found" }));
    const sent = p.requests[1]!.messages.find((m) => m.role === "assistant");
    expect(sent && "state" in sent ? sent.state : undefined).toBe(state);
  });

  it("throws when the model refuses", async () => {
    await expect(loopWith(new ScriptedProvider([{ stop: "refused" }]))).rejects.toThrow(/declined/);
  });

  it("keeps what was spent when a call fails part-way", async () => {
    const p = new ScriptedProvider((_req, n) => {
      if (n === 0) return { toolCalls: [{ name: "search_wiki", input: { query: "x" } }], usage: { input: 10, output: 5 } };
      throw new Error("overloaded");
    });
    const err = await loopWith(p, runner({ search: async () => "" })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LoopError);
    expect((err as LoopError).message).toBe("overloaded");
    expect((err as LoopError).partial).toMatchObject({ usage: { input: 10, output: 5 }, rounds: 1 });
  });

  it("treats a cut-off answer as an answer, and says so", async () => {
    const step: Step = { text: "half an ans", stop: "cut_off" };
    expect(await loopWith(new ScriptedProvider([step]))).toMatchObject({ text: "half an ans", stop: "cut_off" });
  });
});

describe("stalls (providers/watchdog.ts)", () => {
  const ok = (stalls?: number): ReturnType<Provider["chat"]> =>
    Promise.resolve({ message: { role: "assistant" as const, text: "done", toolCalls: [] }, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, searches: 0 }, stop: "answered" as const, ...(stalls ? { stalls } : {}) });

  it("counts the calls that were asked again, and tells each call which round it is and when the question ends", async () => {
    const seen: Array<{ round?: number; deadline?: number }> = [];
    const provider: Provider = { id: "anthropic", chat: (r) => (seen.push({ round: r.round, deadline: r.deadline }), ok(2)) };
    const r = await loopWith(provider);
    expect(r.stalls).toBe(2);
    expect(seen[0]!.round).toBe(0);
    expect(seen[0]!.deadline! - Date.now()).toBeGreaterThan(55_000);
    expect(seen[0]!.deadline! - Date.now()).toBeLessThanOrEqual(60_000);
  });

  it("a question with the web search gets longer, and has none when nothing stalled", async () => {
    let deadline = 0;
    const provider: Provider = { id: "anthropic", chat: (r) => ((deadline = r.deadline ?? 0), ok()) };
    const r = await runLoop({ provider, system: "s", messages: [{ role: "user", text: "q" }], tools: TOOLS, run: runner(), maxTokens: 10, webSearch: { maxUses: 2, blockedDomains: [] } });
    expect(deadline - Date.now()).toBeGreaterThan(100_000);
    expect(r.stalls).toBe(0);
  });
});
