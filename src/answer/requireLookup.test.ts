import { describe, expect, it, vi } from "vitest";
import type { ExchangeRates } from "../engine/exchange";
import type { WikiLookup } from "../engine/wiki/lookup";
import { buildCard, NO_DATA, readBuild } from "../engine/pob";
import { BUILD_SEARCH_NUDGE, UNCHECKED_NUDGE, LOOKUP_NUDGE, ORDINARY_NOTABLES_NUDGE, WEB_NUDGE } from "./lookupKind";
import { runLoop } from "./loop";
import { answer } from "./pipeline";
import { ScriptedProvider } from "./providers/scripted";
import { makeToolRunner, TOOLS, toolsFor } from "./tools";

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

describe("asking for the web search when a screen location can't be confirmed", () => {
  const web = { maxUses: 2, blockedDomains: [] };
  const wiki1 = { toolCalls: [{ name: "search_wiki", input: { query: "stun threshold" } }] };

  it("asks once to search the web, when it is offered and wasn't used", async () => {
    const provider = new ScriptedProvider([wiki1, { text: "**I couldn't confirm where the game shows it.**" }, { text: "**Still couldn't confirm it (a 2023 forum post says otherwise for an old version).**", usage: { searches: 1 } }]);
    const r = await runLoop({ ...base, provider, requireLookup: true, webIfUnconfirmed: true, webSearch: web });
    expect(r.rounds).toBe(3);
    expect(provider.requests[2]!.messages.at(-1)).toEqual({ role: "user", text: WEB_NUDGE });
    expect(r.warnings.join()).toContain("asked again");
  });

  it("asks only once, and not when the web was used, isn't offered, or the answer states a source's location", async () => {
    const stubborn = new ScriptedProvider([wiki1, { text: "I couldn't confirm it." }]);
    expect((await runLoop({ ...base, provider: stubborn, requireLookup: true, webIfUnconfirmed: true, webSearch: web })).rounds).toBe(3);

    const searched = new ScriptedProvider([wiki1, { text: "I couldn't confirm it.", usage: { searches: 1 } }]);
    expect((await runLoop({ ...base, provider: searched, requireLookup: true, webIfUnconfirmed: true, webSearch: web })).rounds).toBe(2);

    const noWeb = new ScriptedProvider([wiki1, { text: "I couldn't confirm it." }]);
    expect((await runLoop({ ...base, provider: noWeb, requireLookup: true, webIfUnconfirmed: true })).rounds).toBe(2);

    const found = new ScriptedProvider([wiki1, { text: "**The Character panel shows it** (Stun, wiki)." }]);
    expect((await runLoop({ ...base, provider: found, requireLookup: true, webIfUnconfirmed: true, webSearch: web })).rounds).toBe(2);
  });

  it("is switched on by answer() for a screen question and for a pushback in a screen thread, not otherwise", async () => {
    const run1 = async (question: string, history: Array<{ role: "user" | "assistant"; content: string }>) => {
      const p = new ScriptedProvider([wiki1, { text: "I couldn't confirm it." }, { text: "ok", usage: { searches: 1 } }]);
      await answer({ provider: p, run: run(), history, question, webSearch: web });
      return p.requests.length;
    };
    expect(await run1("Where do I see my current stun threshold?", [])).toBe(3);
    const screenThread = [{ role: "user" as const, content: "where do I check my resistances" }, { role: "assistant" as const, content: "Open the panel." }];
    expect(await run1("I don't see it", screenThread)).toBe(3);
    const otherThread = [{ role: "user" as const, content: "how many waypoints are in act 2" }, { role: "assistant" as const, content: "22." }];
    expect(await run1("are you sure?", otherThread)).toBe(2);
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

describe("considering ordinary notables when recommending what to instil", () => {
  const offTree = { toolCalls: [{ name: "query_game_data", input: { table: "passives", where: [{ field: "access", op: "equals", value: "off the tree" }] } }] };
  const normal = { toolCalls: [{ name: "query_game_data", input: { table: "passives", where: [{ field: "access", op: "equals", value: "normal" }] } }] };
  const tables = { query: () => "rows" } as never;
  const withTables = { ...base, run: makeToolRunner({ wiki, rates: {} as ExchangeRates, tables }) };

  it("asks once to search the ordinary notables when only the off-the-tree ones were searched", async () => {
    const provider = new ScriptedProvider([offTree, { text: "I only compared the 17." }, normal, { text: "Battle Fever beats Growing Peril." }]);
    const r = await runLoop({ ...withTables, provider, considerOrdinaryNotables: true });
    expect(r.text).toBe("Battle Fever beats Growing Peril.");
    expect(provider.requests[2]!.messages.at(-1)).toEqual({ role: "user", text: ORDINARY_NOTABLES_NUDGE });
    expect(r.warnings.join()).toContain("instil-exclusive");
  });

  it("asks only once, and not when ordinary notables were searched or the question isn't a recommendation", async () => {
    const stubborn = new ScriptedProvider([offTree, { text: "only 17" }]);
    expect((await runLoop({ ...withTables, provider: stubborn, considerOrdinaryNotables: true })).rounds).toBe(3);
    const both = new ScriptedProvider([offTree, normal, { text: "both" }]);
    expect((await runLoop({ ...withTables, provider: both, considerOrdinaryNotables: true })).rounds).toBe(3);
    const off = new ScriptedProvider([offTree, { text: "17" }]);
    expect((await runLoop({ ...withTables, provider: off })).rounds).toBe(2);
  });

  it("is switched on by answer() for an instilling recommendation only", async () => {
    const run1 = async (question: string) => {
      const p = new ScriptedProvider([offTree, { text: "only 17" }, { text: "both" }]);
      await answer({ provider: p, run: withTables.run, history: [], question });
      return p.requests.length;
    };
    expect(await run1("what's the best notable to instil for my build?")).toBe(3);
    expect(await run1("how many notables exist only through instilling?")).toBe(2);
  });
});

describe("searching the build before saying it couldn't be found", () => {
  const search = { toolCalls: [{ name: "build", input: { section: "search", filter: "frenzy" } }] };
  const passives = { toolCalls: [{ name: "build", input: { section: "passives" } }] };
  const ask = (provider: ScriptedProvider) => runLoop({ ...base, provider, build: { personal: true } });

  it("asks once, when the answer disowns something and the build wasn't searched", async () => {
    for (const disowned of ["I couldn't confirm a source of frenzy charges.", "I can't see your items."]) {
      const provider = new ScriptedProvider([passives, { text: disowned }, search, { text: "Your sword gives them." }]);
      const r = await ask(provider);
      expect(r.text).toBe("Your sword gives them.");
      expect(provider.requests[2]!.messages.at(-1)).toEqual({ role: "user", text: BUILD_SEARCH_NUDGE });
      expect(r.warnings.join()).toContain("could look up");
    }
    const stubborn = new ScriptedProvider([{ text: "I couldn't confirm it." }]);
    expect((await ask(stubborn)).rounds).toBe(2);
  });

  it("leaves alone an answer that searched, one that disowns nothing, and every answer without the rule", async () => {
    expect((await ask(new ScriptedProvider([search, { text: "I couldn't confirm it." }]))).rounds).toBe(2);
    expect((await ask(new ScriptedProvider([{ text: "Your sword gives them." }]))).rounds).toBe(1);
    expect((await runLoop({ ...base, provider: new ScriptedProvider([{ text: "I couldn't confirm it." }]) })).rounds).toBe(1);
  });

  it("asks again when the answer admits it left something unread that no lookup covered", async () => {
    const jewel = { toolCalls: [{ name: "build", input: { section: "items", filter: "Spirit Shard" } }] };
    const slipped = [
      "I didn't check the other jewels or the rest of your tree, so this judgement rests on this one jewel.",
      "I haven't checked which crafting method protects the good mods.",
      "I only looked at your weapon.",
      "I did not review your skills.",
    ];
    for (const text of slipped) {
      const provider = new ScriptedProvider([jewel, { text }, search, { text: "Keep it." }]);
      const r = await runLoop({ ...base, provider, build: { personal: false } });
      if (text.startsWith("I only")) expect(r.text).toBe(text);
      else expect(provider.requests[2]!.messages.at(-1)).toEqual({ role: "user", text: UNCHECKED_NUDGE });
    }
    // Looked up in full: the remark stands.
    const covered = new ScriptedProvider([passives, { toolCalls: [{ name: "build", input: { section: "items" } }] }, { text: "I didn't check the jewels in your tree." }]);
    expect((await runLoop({ ...base, provider: covered, build: { personal: true } })).text).toBe("I didn't check the jewels in your tree.");
  });

  it("is switched on by answer() only with a build to search and a question about the player's own", async () => {
    const card = buildCard({ switched: false, found: { key: "k", name: "b", pasted: false, savedAt: 0, build: readBuild('<PathOfBuilding2><Build level="1"/></PathOfBuilding2>')! } }, NO_DATA, 0);
    const rounds = async (question: string, character: string | undefined): Promise<number> => (await answer({ provider: new ScriptedProvider([{ text: "I didn't check that." }]), run: run(), tools: toolsFor(false, false, true), question, history: [], character })).rounds;
    expect(await rounds("what are my passives", card)).toBe(2);
    expect(await rounds("is this jewel good", card)).toBe(2);
    expect(await rounds("what are my passives", "Character: X, level 1 Monk")).toBe(1);
  });
});
