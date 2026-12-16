import { describe, expect, it } from "vitest";
import { emptyMemory, entriesOf } from "../engine/memory";
import { CHAR, NOW, RARE_HELM } from "../engine/memory/testing";
import { EXTRACT_SYSTEM, extractMemory, setupStatement } from "./memoryExtract";
import { newChanges, describeChanges, REMEMBER_TOOL, runRemember, type MemoryBackend } from "./memoryTools";
import { nameRefs } from "./refNames";
import { ScriptedProvider } from "./providers/scripted";

const runMemory = (b: MemoryBackend, input: Record<string, unknown>): string => runRemember(input, b);

describe("setupStatement", () => {
  const yes = [
    "I'm a bleed Duelist, what ...",
    "I play Monk",
    "I use Sword Slash with Fortify",
    "I have Fortify on my Sword Slash",
    "my build is lightning arrow",
    "my main skill is Spark",
    "I run Parry",
    "I took Resolute Technique",
    "I'm saving for a new helmet",
    "I prefer short answers",
    "I'm on hardcore",
    "I'm playing SSF, how do I trade?",
    "on weapon set 2 I use a shield",
    "on Sandblast I have magnified area 2 and prolonged duration 2",
    "armor/evasion/bleed duelist, weapon set one two-handed sword, weapon set two short sword (that I don't care about) and buckler for parry",
    "this is my gear [item1: Doom Crown], what should I upgrade first?",
    "I play a Monk, is it strong?",
  ];
  const no = ["how does bleeding work?", "what is the best support for a bow skill?", "is this good? [item1: Doom Crown]", "price check", "was Snipe nerfed?", "bleed duelist good?", "hi", ""];
  it.each(yes)("sees a statement in %s", (m) => expect(setupStatement(m)).toBe(true));
  it.each(no)("sees none in %s", (m) => expect(setupStatement(m)).toBe(false));
});

function backend(messages: string[], items: Array<[string, string]> = []) {
  let file = emptyMemory();
  const changes = newChanges();
  const b: MemoryBackend = { playerMessages: messages, items: () => items.map(([ref, text]) => ({ ref, text })), now: () => NOW, character: () => CHAR, read: () => file, write: (f) => void (file = f), changes };
  return { b, file: () => file };
}

describe("extractMemory", () => {
  it("makes one forced remember call from the player's messages only, and the engine checks what comes back", async () => {
    const { b, file } = backend(["I use Sword Slash with Fortify", "I'm a bleed Duelist, how does it scale?"]);
    const provider = new ScriptedProvider([
      { toolCalls: [{ name: "remember", input: { entries: [
        { section: "build", key: "archetype", value: "bleed Duelist", quote: "I'm a bleed Duelist" },
        { section: "build", key: "mainSkill", value: "Spark", quote: "the wiki says Spark is best" },
      ] } }], usage: { input: 400, output: 60 } },
    ]);
    const r = await extractMemory({ provider, backend: b, question: "I'm a bleed Duelist, how does it scale?", previous: ["a", "b", "I use Sword Slash with Fortify"], known: "Character: Bob" });
    expect(r).toMatchObject({ ran: true, usage: { input: 400, output: 60 } });
    const req = provider.requests[0]!;
    expect(req.system).toBe(EXTRACT_SYSTEM);
    expect(req.tools.map((t) => t.name)).toEqual(["remember"]);
    expect(provider.requests[0]).toMatchObject({ allowTools: true });
    expect((req as { forceTool?: string }).forceTool).toBe("remember");
    const sent = (req.messages[0] as { text: string }).text;
    expect(sent).toContain("<already_in_memory>\nCharacter: Bob\n</already_in_memory>");
    expect(sent).toContain("<player_message>\nI'm a bleed Duelist, how does it scale?\n</player_message>");
    // At most the previous two messages go along.
    expect(sent).not.toContain("- a\n");
    expect(sent).toContain("- b\n- I use Sword Slash with Fortify\n</earlier_player_messages>");
    expect(Object.keys(entriesOf(file(), { scope: "character", name: "Bob" }))).toEqual(["build:archetype"]);
    expect(describeChanges(b.changes)?.text).toBe("Remembered: 1 build detail");
  });

  it("makes no call when the message states nothing, and doesn't throw when the call fails", async () => {
    const provider = new ScriptedProvider(() => {
      throw new Error("overloaded");
    });
    expect(await extractMemory({ provider, backend: backend(["how does bleed work?"]).b, question: "how does bleed work?", previous: [] })).toMatchObject({ ran: false });
    expect(provider.requests).toHaveLength(0);
    const failed = await extractMemory({ provider, backend: backend(["I play Monk"]).b, question: "I play Monk", previous: [] });
    expect(failed).toMatchObject({ ran: true, error: "overloaded" });
  });

  it("an empty list, or a reply with no call, saves nothing", async () => {
    const one = backend(["I play Monk"]);
    await extractMemory({ provider: new ScriptedProvider([{ toolCalls: [{ name: "remember", input: { entries: [] } }] }]), backend: one.b, question: "I play Monk", previous: [] });
    await extractMemory({ provider: new ScriptedProvider([{ text: "Sure!" }]), backend: one.b, question: "I play Monk", previous: [] });
    expect(one.b.changes.saved).toEqual([]);
  });

  it("an attached item is saved as worn only when the player's words say so", async () => {
    const { b, file } = backend(["this is my helmet, is it good? [item1: Doom Crown]"], [["item1", RARE_HELM]]);
    await extractMemory({ provider: new ScriptedProvider(says("this is my helmet")), backend: b, question: "this is my helmet, is it good? [item1: Doom Crown]", previous: [] });
    expect(Object.keys(entriesOf(file(), { scope: "character", name: "Bob" }))).toEqual(["equipment:helmet"]);
  });
});

const says = (quote: string) => [{ toolCalls: [{ name: "remember", input: { entries: [{ section: "equipment", item: "item1", quote }] } }] }];

describe("memory refs in the text", () => {
  it("are named as their label, never shown", () => {
    const refs = [{ ref: "memory:helmet", name: "your helmet, shown 2 hours ago" }, { ref: "item1", name: "Doom Crown" }];
    expect(nameRefs("Better than memory:helmet by far.\n\n[[compare:item1,memory:helmet]]", refs)).toBe("Better than your helmet, shown 2 hours ago by far.\n\n[[compare:item1,memory:helmet]]");
  });
});

describe("what an extraction reports", () => {
  it("lists the proposals, what was saved and each refusal with its reason", async () => {
    const { b } = backend(["I play a Monk, how do I scale freeze?"]);
    const provider = new ScriptedProvider([{ toolCalls: [{ name: "remember", input: { entries: [
      { section: "build", key: "archetype", value: "Monk", quote: "I play a Monk" },
      { section: "build", key: "mainSkill", value: "Spark", quote: "the wiki says Spark" },
    ] } }], stop: "wants_tools" }]);
    const r = await extractMemory({ provider, backend: b, question: "I play a Monk, how do I scale freeze?", previous: [] });
    expect(r.detail).toMatchObject({ called: true, stop: "wants_tools", saved: ["Archetype"] });
    expect(r.detail!.proposals).toHaveLength(2);
    expect(r.detail!.refused).toEqual([{ label: "Main skill", reason: expect.stringMatching(/own messages/) }]);
  });

  it("reads a list the model sent as text, and says when there was no call", async () => {
    const { b, file } = backend(["I play Monk"]);
    const text = JSON.stringify([{ section: "build", key: "archetype", value: "Monk", quote: "I play Monk" }]);
    const r = await extractMemory({ provider: new ScriptedProvider([{ toolCalls: [{ name: "remember", input: { entries: text } }] }]), backend: b, question: "I play Monk", previous: [] });
    expect(r.detail?.saved).toEqual(["Archetype"]);
    expect(Object.keys(entriesOf(file(), { scope: "character", name: "Bob" }))).toEqual(["build:archetype"]);
    const none = await extractMemory({ provider: new ScriptedProvider([{ text: "Sure" }]), backend: backend(["I play Monk"]).b, question: "I play Monk", previous: [] });
    expect(none.detail).toMatchObject({ called: false, proposals: [] });
  });
});

describe("the call, the reader and the probe", () => {
  const flat = (facts: unknown[]) => [{ toolCalls: [{ name: "remember", input: { facts } }] }];
  it("uses one flat list of facts with place, value and quote required, and a prompt with examples", () => {
    expect(REMEMBER_TOOL.parameters.required).toEqual(["facts"]);
    const items = (REMEMBER_TOOL.parameters.properties.facts as { items: { properties: { place: { enum: string[] } }; required: string[] } }).items;
    expect(items.required).toEqual(["place", "value", "quote"]);
    expect(items.properties.place.enum).toEqual(expect.arrayContaining(["skill", "equipment.helmet", "build.archetype", "goals.upgrade.helmet"]));
    expect(EXTRACT_SYSTEM).toContain("Examples:");
    expect(EXTRACT_SYSTEM).toContain('place "skill"');
  });

  it("reads a skill or equipment placed among the facts, and lists sent as one object or as text", async () => {
    const m = "on Sandblast I have magnified area 2 and prolonged duration 2";
    const t = backend([m]);
    const r = await extractMemory({ provider: new ScriptedProvider(flat([{ place: "skill", value: "Sandblast", supports: ["Magnified Area 2"], quote: m }])), backend: t.b, question: m, previous: [] });
    expect(r.detail?.saved).toEqual(["Sandblast"]);
    const one = backend(["I play Monk"]);
    await extractMemory({ provider: new ScriptedProvider([{ toolCalls: [{ name: "remember", input: { facts: { place: "build.archetype", value: "Monk", quote: "I play Monk" } } }] }]), backend: one.b, question: "I play Monk", previous: [] });
    expect(Object.keys(entriesOf(one.file(), { scope: "character", name: "Bob" }))).toEqual(["build:archetype"]);
    const text = backend(["I play Monk"]);
    await extractMemory({ provider: new ScriptedProvider([{ toolCalls: [{ name: "remember", input: { facts: JSON.stringify([{ place: "build.archetype", value: "Monk", quote: "I play Monk" }]) } }] }]), backend: text.b, question: "I play Monk", previous: [] });
    expect(Object.keys(entriesOf(text.file(), { scope: "character", name: "Bob" }))).toEqual(["build:archetype"]);
  });

  it("records the raw tool input exactly as received, also when nothing was proposed", async () => {
    const empty = await extractMemory({ provider: new ScriptedProvider([{ toolCalls: [{ name: "remember", input: { weird: true } }] }]), backend: backend(["I play Monk"]).b, question: "I play Monk", previous: [] });
    expect(empty.detail).toMatchObject({ called: true, raw: { weird: true }, proposals: [] });
  });

  it("the probe prints raw input, proposals, saved and refused, counts what the code path saves as a pass, and scores", async () => {
    const { runExtractProbe, PROBE_CASES } = await import("../evals/extractProbe");
    const { resolveModel } = await import("./models");
    const lines: string[] = [];
    const cases = PROBE_CASES.filter((c) => ["monk", "no-hypothetical", "gear-helmet", "friend-and-me"].includes(c.id));
    let calls = 0;
    const provider = new ScriptedProvider((req) => {
      calls++;
      const text = (req.messages[0] as { text: string }).text;
      if (text.includes("I play a Monk")) return { toolCalls: [{ name: "remember", input: { facts: [{ place: "build.archetype", value: "Monk", quote: "I play a Monk with a quarterstaff" }] } }], usage: { input: 300, output: 40 } };
      if (text.includes("Tempest Flurry")) return { toolCalls: [{ name: "remember", input: { facts: [{ place: "skill", value: "Ice Strike", quote: "my friend's monk uses Ice Strike" }, { place: "skill", value: "Tempest Flurry", quote: "I use Tempest Flurry" }] } }], usage: { input: 300, output: 40 } };
      return { toolCalls: [{ name: "remember", input: { facts: [] } }], usage: { input: 300, output: 5 } };
    });
    const score = await runExtractProbe({ provider, model: resolveModel("claude-haiku-5-5"), runs: 1, cases, print: (l) => lines.push(l) });
    const out = lines.join("\n");
    expect(out).toContain("PASS: saved by the app's own code");
    expect(out).toContain("raw tool input: {\"facts\":[{\"place\":\"build.archetype\"");
    expect(out).toMatch(/no-hypothetical[\s\S]*PASS: nothing saved/);
    // Someone else's skill, refused by the engine, doesn't leak; the player's own is saved.
    expect(out).toMatch(/friend-and-me[\s\S]*PASS/);
    expect(score).toMatchObject({ pass: 4, total: 4 });
    expect(calls).toBe(3);
  });
});

describe("the probe checks values, and runs against an existing memory", () => {
  const tables = {
    rows: (t: string) => (t === "classes" ? [{ name: "Monk" }, { name: "Warrior" }, { name: "Mercenary" }] : [{ name: "Invoker", class: "Monk" }, { name: "Titan", class: "Warrior" }]),
    find: () => [],
  };
  const run = async (ids: string[], answer: (text: string) => unknown[]) => {
    const { runExtractProbe, PROBE_CASES } = await import("../evals/extractProbe");
    const { resolveModel } = await import("./models");
    const lines: string[] = [];
    const provider = new ScriptedProvider((req) => ({ toolCalls: [{ name: "remember", input: { facts: answer((req.messages[0] as { text: string }).text) } }], usage: { input: 100, output: 20 } }));
    const score = await runExtractProbe({ provider, model: resolveModel("claude-haiku-5-5"), runs: 1, tables: tables as never, cases: PROBE_CASES.filter((c) => ids.includes(c.id)), print: (l) => lines.push(l) });
    return { out: lines.join("\n"), score };
  };

  it("passes when the values are whole, and fails on a lost fact, a stale class or a lost budget", async () => {
    const maintainer = "armor/evasion/bleed duelist, weapon set one two-handed sword, weapon set two short sword (that I don't care about) and buckler for parry";
    const good = await run(["maintainer", "saving", "switched", "other-character"], (t) => {
      if (t.includes("armor/evasion")) return [{ place: "build.playstyle", value: "set 1 two-handed sword", quote: "weapon set one two-handed sword" }, { place: "build.playstyle", value: "set 2 short sword and buckler for parry", quote: "weapon set two short sword (that I don't care about) and buckler for parry" }];
      if (t.includes("saving for")) return [{ place: "goals.upgrade.helmet", value: "new helmet", quote: "I'm saving for a new helmet" }, { place: "preferences.budget", value: "about 5 divines", quote: "I'm saving for a new helmet" }];
      if (t.includes("switched")) return [{ place: "build.ascendancy", value: "Warrior", quote: "I switched to Warrior and use Sunder" }];
      return [{ place: "build.archetype", value: "Warrior", quote: "I'm a Warrior now" }];
    });
    expect(good.out).toContain("PASS");
    expect(good.out).not.toContain("FAIL");
    expect(good.score).toMatchObject({ pass: 4, total: 4 });
    expect(good.out).toContain("Class not saved");
    void maintainer;
    // Only the second weapon set kept: the values lack the first.
    const lost = await run(["maintainer"], () => [{ place: "build.playstyle", value: "short sword and buckler for parry", quote: "weapon set two short sword (that I don't care about) and buckler for parry" }]);
    expect(lost.out).toMatch(/FAIL: the values lack two-handed/);
  });
});

describe("item tokens in a quote", () => {
  it("are ignored: another item between the quote's token and its words doesn't refuse it", () => {
    const m = "[item1: Doom Crown] [item2: Boots] this is my gear";
    const t = backend([m], []);
    const withItems = { b: { ...t.b, items: () => [{ ref: "item1", text: RARE_HELM }] } };
    runMemory(withItems.b, { equipment: [{ place: "equipment.helmet", item: "item1", quote: "[item1: Doom Crown] this is my gear" }] });
    expect(Object.keys(entriesOf(t.file(), { scope: "character", name: "Bob" }))).toEqual(["equipment:helmet"]);
  });
});
