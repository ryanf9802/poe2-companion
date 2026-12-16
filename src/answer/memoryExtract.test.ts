import { describe, expect, it } from "vitest";
import { emptyMemory, entriesOf } from "../engine/memory";
import { CHAR, NOW, RARE_HELM } from "../engine/memory/testing";
import { EXTRACT_SYSTEM, extractMemory, setupStatement } from "./memoryExtract";
import { newChanges, describeChanges, type MemoryBackend } from "./memoryTools";
import { nameRefs } from "./refNames";
import { ScriptedProvider } from "./providers/scripted";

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

describe("the variants and the probe", () => {
  const flat = (facts: unknown[]) => [{ toolCalls: [{ name: "remember", input: { facts } }] }];
  it("offers four variants that share the reader: three lists, all required, a flat list, a flat list with examples", async () => {
    const { EXTRACT_VARIANTS } = await import("./memoryExtract");
    expect(Object.keys(EXTRACT_VARIANTS)).toEqual(["a", "b", "c", "d"]);
    expect(EXTRACT_VARIANTS.a!.tool.parameters.required).toBeUndefined();
    expect(EXTRACT_VARIANTS.b!.tool.parameters.required).toEqual(["facts", "skills", "equipment"]);
    expect(EXTRACT_VARIANTS.c!.tool.parameters.required).toEqual(["facts"]);
    expect(EXTRACT_VARIANTS.d!.system).toContain("Examples:");
    expect(EXTRACT_VARIANTS.c!.system).not.toContain("Examples:");
    const place = (EXTRACT_VARIANTS.c!.tool.parameters.properties.facts as { items: { properties: { place: { enum: string[] } }; required: string[] } }).items;
    expect(place.required).toEqual(["place", "value", "quote"]);
    expect(place.properties.place.enum).toEqual(expect.arrayContaining(["skill", "equipment.helmet", "build.archetype"]));
  });

  it("the flat variant's skill and equipment facts, and lists sent as one object or as text, are read", async () => {
    const m = "on Sandblast I have magnified area 2 and prolonged duration 2";
    const t = backend([m]);
    const r = await extractMemory({ variant: "c", provider: new ScriptedProvider(flat([{ place: "skill", value: "Sandblast", supports: ["Magnified Area 2"], quote: m }])), backend: t.b, question: m, previous: [] });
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

  it("the probe prints raw input, proposals, saved and refused for each message, and a score per variant", async () => {
    const { runExtractProbe, PROBE_CASES } = await import("../evals/extractProbe");
    const { resolveModel } = await import("./models");
    const lines: string[] = [];
    const cases = PROBE_CASES.filter((c) => ["monk", "no-hypothetical", "gear-helmet"].includes(c.id));
    const provider = new ScriptedProvider((req) => {
      const text = (req.messages[0] as { text: string }).text;
      if (text.includes("I play a Monk")) return { toolCalls: [{ name: "remember", input: { facts: [{ place: "build.archetype", value: "Monk", quote: "I play a Monk with a quarterstaff" }] } }], usage: { input: 300, output: 40 } };
      return { toolCalls: [{ name: "remember", input: {} }], usage: { input: 300, output: 5 } };
    });
    const scores = await runExtractProbe({ provider, model: resolveModel("claude-haiku-5-5"), variants: ["a", "c"], runs: 1, cases, print: (l) => lines.push(l) });
    const out = lines.join("\n");
    expect(out).toContain("[a] monk: PASS");
    expect(out).toContain("raw tool input: {\"facts\":[{\"place\":\"build.archetype\"");
    expect(out).toContain("[a] gear-helmet: FAIL");
    expect(out).toContain("[c] no-hypothetical: PASS");
    expect(out).toMatch(/variant a: 2\/3 passed/);
    expect(scores.map((s) => s.pass)).toEqual([2, 2]);
  });
});
