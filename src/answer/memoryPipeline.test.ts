import { describe, expect, it } from "vitest";
import { normalizeThreads } from "../app/history";
import { emptyMemory, entriesOf } from "../engine/memory";
import { CHAR, NOW, RARE_HELM } from "../engine/memory/testing";
import { answer } from "./pipeline";
import { GAME_DATA_NUDGE, LOOKUP_NUDGE, ORDINARY_NOTABLES_NUDGE, STAND_ALONE, UNSOURCED_NUDGE, WEB_NUDGE, WEB_THIN_NUDGE } from "./lookupKind";
import { newChanges, runMemoryTool, type MemoryBackend } from "./memoryTools";
import { ScriptedProvider } from "./providers/scripted";
import { systemPromptFor, buildMessages } from "./prompt";
import { makeToolRunner, toolsFor } from "./tools";
import type { WikiLookup } from "../engine/wiki/lookup";
import type { ExchangeRates } from "../engine/exchange";

const wiki = {} as WikiLookup;
const rates = {} as ExchangeRates;

function setup(messages: string[]) {
  let file = emptyMemory();
  const changes = newChanges();
  const memory: MemoryBackend = {
    playerMessages: messages,
    items: () => [{ ref: "item1", text: RARE_HELM }],
    now: () => NOW,
    character: () => CHAR,
    read: () => file,
    write: (f) => void (file = f),
    changes,
  };
  return { memory, changes, file: () => file, run: makeToolRunner({ wiki, rates, memory }) };
}

describe("the answer's memory line", () => {
  it("comes from what the side call saved (awaited before the line is made)", async () => {
    const s = setup(["this is my helmet [item1: Doom Crown]"]);
    const pending = new Promise<void>((resolve) =>
      setTimeout(() => {
        runMemoryTool("remember", { entries: [{ section: "equipment", item: "item1", quote: "this is my helmet" }] }, s.memory);
        resolve();
      }, 20),
    );
    const provider = new ScriptedProvider([{ text: "**Nice.**\n\nI've also saved your boots to memory." }]);
    const r = await answer({ provider, tools: toolsFor(false, false, true), run: s.run, history: [], question: "this is my helmet [item1: Doom Crown]", memoryChanges: s.changes, memoryPending: pending });
    expect(r.memory).toEqual({ text: "Remembered: helmet", undoable: true });
    expect(Object.keys(entriesOf(s.file(), { scope: "character", name: "Bob" }))).toEqual(["equipment:helmet"]);
    expect(provider.requests[0]!.system).toContain("Memory. The <character> block");
    // The answering model can only forget.
    expect(provider.requests[0]!.tools.map((t) => t.name)).toEqual(expect.arrayContaining(["forget"]));
    expect(provider.requests[0]!.tools.map((t) => t.name)).not.toContain("remember");
  });

  it("is not there when nothing happened, and a made-up claim is taken out", async () => {
    const s = setup(["is this good?"]);
    const provider = new ScriptedProvider([{ text: "**Good.**\n\nI've saved it to memory." }]);
    const r = await answer({ provider, tools: toolsFor(false, false, true), run: s.run, history: [], question: "is this good?", memoryChanges: s.changes });
    expect(r.text).toBe("**Good.**");
    expect(r.memory).toEqual({ text: "Nothing was saved", undoable: false });
    const quiet = setup(["what is armour"]);
    const q = await answer({ provider: new ScriptedProvider([{ text: "**Mitigation.**" }]), tools: toolsFor(false, false, true), run: quiet.run, history: [], question: "what is armour", memoryChanges: quiet.changes });
    expect(q.memory).toBeUndefined();
  });

  it("a memory call alone doesn't count as the lookup a screen question needs", async () => {
    const s = setup(["where do I see my quests?"]);
    const provider = new ScriptedProvider([
      { toolCalls: [{ name: "remember", input: { entries: [] } }] },
      { text: "**It's in the menu.**" },
      { text: "**Could not confirm.**" },
    ]);
    const r = await answer({ provider, tools: toolsFor(false, false, true), run: s.run, history: [], question: "where do I see my quests?", lookup: "screen", memoryChanges: s.changes });
    expect(r.warnings.join()).toMatch(/without a lookup/);
  });
});

describe("prompts", () => {
  it("only offer memory when its tools are there", () => {
    expect(systemPromptFor(true)).not.toMatch(/Memory\. The <character> block/);
    expect(systemPromptFor(true, false, false, true)).toMatch(/never ask "shall I remember this\?"/);
    expect(toolsFor(true).map((t) => t.name)).not.toContain("remember");
  });

  it("tell the model what the app already saved", () => {
    const text = buildMessages({ history: [], question: "q", memoryNote: "Saved: helmet." }).at(-1)!;
    expect("text" in text && text.text).toContain("<memory_saved>\nSaved: helmet.\n</memory_saved>");
  });

  it("every nudge says the earlier draft was never shown and the reply must stand alone", () => {
    for (const nudge of [LOOKUP_NUDGE, WEB_NUDGE, ORDINARY_NOTABLES_NUDGE, GAME_DATA_NUDGE, WEB_THIN_NUDGE, UNSOURCED_NUDGE]) {
      expect(nudge.endsWith(STAND_ALONE)).toBe(true);
    }
    expect(STAND_ALONE).toMatch(/never saw your earlier draft/);
    expect(STAND_ALONE).toMatch(/stands alone/);
  });
});

describe("history", () => {
  it("keeps the memory line of a turn as text, and older files load without one", () => {
    const threads = normalizeThreads({ threads: [{ id: "t", turns: [{ q: "a", a: "b", at: 1, memory: "Remembered: helmet" }, { q: "c", a: "d", at: 2 }] }] });
    expect(threads[0]!.turns[0]!.memory).toBe("Remembered: helmet");
    expect(threads[0]!.turns[1]).not.toHaveProperty("memory");
  });
});
