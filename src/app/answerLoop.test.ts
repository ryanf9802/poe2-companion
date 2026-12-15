import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import type { ExchangeRates } from "../engine/exchange";
import type { WikiLookup } from "../engine/wiki/lookup";
import { MAX_LOOKUP_ROUNDS, runAnswer } from "./answerLoop";

const reply = (stop_reason: string, ...content: unknown[]) => ({ stop_reason, content }) as unknown as Anthropic.Beta.BetaMessage;
const text = (t: string) => ({ type: "text", text: t });
const tool = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });

function setup(replies: Anthropic.Beta.BetaMessage[], wiki: Partial<WikiLookup> = {}, rates: Partial<ExchangeRates> = {}) {
  const calls: { messages: Anthropic.Beta.BetaMessageParam[]; lookups: boolean }[] = [];
  const onLookup = vi.fn<(label: string) => void>();
  const run = () =>
    runAnswer({
      messages: [{ role: "user", content: "q" }],
      wiki: wiki as WikiLookup,
      rates: rates as ExchangeRates,
      call: async (messages, lookups) => {
        calls.push({ messages: [...messages], lookups });
        return replies[Math.min(calls.length, replies.length) - 1]!;
      },
      onText: () => undefined,
      onLookup,
    });
  return { run, calls, onLookup };
}

describe("runAnswer", () => {
  it("runs the lookup, feeds the result back and returns only the final text", async () => {
    const table = vi.fn(async () => "104 rows");
    const { run, calls, onLookup } = setup(
      [reply("tool_use", text("Let me check."), tool("t1", "query_wiki_table", { table: "areas", fields: "name", where: "has_waypoint=1" })), reply("end_turn", text("About 100."))],
      { table },
    );
    expect(await run()).toBe("About 100.");
    expect(table).toHaveBeenCalledWith(expect.objectContaining({ table: "areas", where: "has_waypoint=1" }));
    expect(onLookup).toHaveBeenCalledWith("Checking the wiki's areas data");
    expect(calls[1]!.messages.at(-1)).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "104 rows" }] });
  });

  it("reports a failed lookup to the model instead of failing the answer", async () => {
    const { run, calls } = setup([reply("tool_use", tool("t1", "read_wiki_page", { title: "X" })), reply("end_turn", text("ok"))], {
      page: async () => Promise.reject(new Error("429")),
    });
    expect(await run()).toBe("ok");
    expect(calls[1]!.messages.at(-1)!.content).toEqual([{ type: "tool_result", tool_use_id: "t1", content: "429", is_error: true }]);
  });

  it("answers a currency question from the exchange", async () => {
    const orb = (name: string) => ({ id: name, name });
    const rate = vi.fn(async () => ({ have: orb("Divine Orb"), want: orb("Exalted Orb"), league: "L", rate: 142.8, volume: 13749, hour: Math.floor(Date.now() / 3.6e6) * 3600 - 3600 }));
    const { run, calls, onLookup } = setup([reply("tool_use", tool("t1", "currency_rate", { have: "Divine Orb", want: "Exalted Orb", amount: 2 })), reply("end_turn", text("286"))], {}, { rate });
    await run();
    expect(rate).toHaveBeenCalledWith("Divine Orb", "Exalted Orb", undefined);
    expect(onLookup).toHaveBeenCalledWith("Checking the currency exchange");
    expect(JSON.stringify(calls[1]!.messages.at(-1))).toContain("2 Divine Orb = 286 Exalted Orb");
  });

  it("stops offering lookups after the limit", async () => {
    const { run, calls } = setup([reply("tool_use", text("partial"), tool("t", "search_wiki", { query: "x" }))], { search: async () => "" });
    expect(await run()).toBe("partial");
    expect(calls).toHaveLength(MAX_LOOKUP_ROUNDS + 1);
    expect(calls.at(-1)!.lookups).toBe(false);
  });

  it("drops tool calls made before a fallback", async () => {
    const search = vi.fn(async () => "");
    const { run } = setup([reply("tool_use", tool("old", "search_wiki", { query: "old" }), { type: "fallback" }, tool("new", "search_wiki", { query: "new" })), reply("end_turn", text("ok"))], { search });
    await run();
    expect(search.mock.calls).toEqual([["new"]]);
  });
});
