import { describe, expect, it, vi } from "vitest";
import type { ExchangeRates } from "../engine/exchange";
import type { WikiLookup } from "../engine/wiki/lookup";
import { LOOKUP_NUDGE } from "./lookupKind";
import { runLoop } from "./loop";
import { answer } from "./pipeline";
import { ScriptedProvider } from "./providers/scripted";
import { makeToolRunner, TOOLS } from "./tools";

const wiki = { search: vi.fn(async () => "Stun Threshold: ...") } as unknown as WikiLookup;
const run = () => makeToolRunner({ wiki, rates: {} as ExchangeRates });
const base = { system: "s", messages: [{ role: "user" as const, text: "q" }], tools: TOOLS, run: run(), maxTokens: 100 };

describe("requiring a lookup before the answer", () => {
  it("asks again, once, when the model answers without looking anything up", async () => {
    const provider = new ScriptedProvider([{ text: "Open the Character panel." }, { toolCalls: [{ name: "search_wiki", input: { query: "stun threshold" } }] }, { text: "I couldn't confirm where it is shown." }]);
    const labels: string[] = [];
    const r = await runLoop({ ...base, provider, requireLookup: true, onLookup: (l) => labels.push(l) });
    expect(r.text).toBe("I couldn't confirm where it is shown.");
    expect(r.rounds).toBe(3);
    expect(r.lookups.map((l) => l.name)).toEqual(["search_wiki"]);
    expect(r.warnings).toContain("answered without a lookup; asked again");
    expect(provider.requests[1]!.messages.at(-1)).toEqual({ role: "user", text: LOOKUP_NUDGE });
    expect(labels[0]).toBe("Looking it up");
  });

  it("asks only once, and not at all when the model already looked something up or the question needs none", async () => {
    const stubborn = new ScriptedProvider([{ text: "from memory" }]);
    const once = await runLoop({ ...base, provider: stubborn, requireLookup: true });
    expect(once.rounds).toBe(2);
    expect(once.text).toBe("from memory");

    const looked = new ScriptedProvider([{ toolCalls: [{ name: "search_wiki", input: { query: "x" } }] }, { text: "done" }]);
    expect((await runLoop({ ...base, provider: looked, requireLookup: true })).rounds).toBe(2);

    const searched = new ScriptedProvider([{ text: "from the web", usage: { searches: 1 } }]);
    expect((await runLoop({ ...base, provider: searched, requireLookup: true })).rounds).toBe(1);

    const plain = new ScriptedProvider([{ text: "answer" }]);
    expect((await runLoop({ ...base, provider: plain })).rounds).toBe(1);
  });
});

describe("answer(): screen questions and pushbacks", () => {
  it("puts the lookup note in the message and requires a lookup for a screen-location question", async () => {
    const provider = new ScriptedProvider([{ text: "Character panel." }, { toolCalls: [{ name: "search_wiki", input: { query: "stun threshold" } }] }, { text: "**Couldn't confirm where it is shown.**" }]);
    const r = await answer({ provider, run: run(), history: [], question: "Where do I see my current stun threshold?" });
    const sent = (provider.requests[0]!.messages.at(-1) as { text: string }).text;
    expect(sent).toContain("<lookup_required>");
    expect(sent).toContain("couldn't confirm where the game shows it");
    expect(r.rounds).toBe(3);
    expect(r.text).toContain("Couldn't confirm");
  });

  it("does the same for a pushback with an earlier answer, and leaves ordinary questions and world questions alone", async () => {
    const history = [{ role: "user" as const, content: "where do I see my stun threshold" }, { role: "assistant" as const, content: "Open the Character panel." }];
    const p1 = new ScriptedProvider([{ text: "ok" }, { toolCalls: [{ name: "search_wiki", input: { query: "x" } }] }, { text: "after" }]);
    await answer({ provider: p1, run: run(), history, question: "I don't see it" });
    expect((p1.requests[0]!.messages.at(-1) as { text: string }).text).toContain("doubting or disputing your last answer");
    expect(p1.requests).toHaveLength(3);

    for (const question of ["Where do I find Liquid Despair?", "how many waypoints are in act 2"]) {
      const p = new ScriptedProvider([{ text: "plain answer" }]);
      await answer({ provider: p, run: run(), history: [], question });
      expect((p.requests[0]!.messages.at(-1) as { text: string }).text).not.toContain("lookup_required");
      expect(p.requests).toHaveLength(1);
    }
  });
});
