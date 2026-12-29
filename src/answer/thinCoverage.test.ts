import { describe, expect, it } from "vitest";
import { runLoop } from "./loop";
import { answer } from "./pipeline";
import { isCurrentContentQuestion, isMetaQuestion, isQuestItemFacts, offersToSearch, WEB_META_NUDGE, statesHowItWorks, THIN_PAGE_CHARS, UNSOURCED_NUDGE, WEB_THIN_NUDGE, wikiCovers } from "./lookupKind";
import { ScriptedProvider } from "./providers/scripted";
import { TOOLS } from "./tools";
import { analyzeItem } from "../engine/analyze";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameData } from "../engine/data/types";
import { RARE_SWORD_SIMPLE } from "../engine/item/fixtures";
import { parseItem } from "../engine/item/parse";
import { QUEST_ITEM_NOTE, summarizeReport } from "../engine/summary";
import mini from "../engine/testdata/mini-game-data.json";
import type { ToolCall } from "./types";

const web = { maxUses: 2, blockedDomains: [] };
const STUB = "Sevira's First Signet\n\nSevira's First Signet is a quest item.".padEnd(264, " ");
const GENERIC = `Quest item\n\n${"Quest items cannot be traded or placed in a stash. ".repeat(30)}`;
const search = { toolCalls: [{ name: "search_wiki", input: { query: "signets" } }] };
const read = { toolCalls: [{ name: "read_wiki_page", input: { title: "Sevira's First Signet" } }] };
const outputs: Record<string, string> = { search_wiki: GENERIC, read_wiki_page: STUB };
const run = async (call: ToolCall): Promise<string> => outputs[call.name] ?? "";
const base = { system: "s", messages: [{ role: "user" as const, text: "q" }], tools: TOOLS, run, maxTokens: 100 };
const thin = { current: true, names: ["Sevira's First Signet"] };

describe("what makes a question about current content", () => {
  it("the league by name (apostrophes vary) or the word league, or a quest item's facts", () => {
    expect(isCurrentContentQuestion("they're for the current conqueror's of wraeclast league endgame quests")).toBe(true);
    expect(isCurrentContentQuestion("Conquerors of Wraeclast bosses")).toBe(true);
    expect(isCurrentContentQuestion("what is the league mechanic")).toBe(true);
    expect(isCurrentContentQuestion("what do I do with these", ["Item: Sevira's First Signet (Quest Quest Items)\nFacts: x"])).toBe(true);
    expect(isCurrentContentQuestion("what does efficiency do", ["Item: Doom Crown, Iron Circlet (Rare Helmets)"])).toBe(false);
    expect(isCurrentContentQuestion("how many waypoints are in act 1")).toBe(false);
  });
  it("reads a quest item from the item facts", () => {
    expect(isQuestItemFacts("Item: Sun Fragment (Quest Quest Items)")).toBe(true);
    expect(isQuestItemFacts("Item: Doom Crown, Iron Circlet (Rare Helmets)")).toBe(false);
  });
});

describe("coverage by what the model read", () => {
  const l = (name: string, output: string) => ({ name, output });
  it("a stub page, the generic Quest item page and a miss don't cover a particular quest item; a real page does", () => {
    const names = ["Sevira's First Signet"];
    expect(wikiCovers([l("read_wiki_page", STUB)], names)).toBe(false);
    expect(wikiCovers([l("search_wiki", GENERIC), l("read_wiki_page", GENERIC)], names)).toBe(false);
    // A long list of search snippets that names the item is still not coverage.
    expect(wikiCovers([l("search_wiki", `[Sevira's First Signet]\n${"Sevira's First Signet, a quest item. ".repeat(60)}`)], names)).toBe(false);
    expect(wikiCovers([l("search_wiki", "Nothing found.")], names)).toBe(false);
    expect(wikiCovers([l("read_wiki_page", `Sevira's First Signet\n${"Used at the altar. ".repeat(80)}`)], names)).toBe(true);
  });
  it("without names, a long page or game data result covers, a search alone doesn't", () => {
    expect(wikiCovers([l("read_wiki_page", "x".repeat(THIN_PAGE_CHARS))])).toBe(true);
    expect(wikiCovers([l("query_game_data", "x".repeat(THIN_PAGE_CHARS))])).toBe(true);
    expect(wikiCovers([l("search_wiki", "x".repeat(THIN_PAGE_CHARS))])).toBe(false);
    expect(wikiCovers([{ ...l("read_wiki_page", "x".repeat(THIN_PAGE_CHARS)), error: "boom" }])).toBe(false);
  });
});

describe("an answer that says how things work", () => {
  it("finds steps and rules after the admission, and none in a bare admission", () => {
    expect(statesHowItWorks("**I couldn't find what these signets are for, but you can drop them.**\n\nQuest items can't be stashed or sold, but can be discarded. Drag each one off the screen.")).toBe(true);
    expect(statesHowItWorks("**I couldn't confirm where the game shows it.**\n\n- It is worked out from your life.\n- It is higher with more strength.")).toBe(false);
  });
});

describe("thin coverage with the web offered", () => {
  it("asks once to search the web when a quest item's wiki pages are generic or a stub (the reported case)", async () => {
    const provider = new ScriptedProvider([search, search, { text: "**I couldn't find what these signets are for, but you can drop them.**" }, { text: "**They open the Sevira fight.**\n\nSources: Signets (poe2db.com)", usage: { searches: 1 } }]);
    const labels: string[] = [];
    const r = await runLoop({ ...base, provider, webSearch: web, thin, onLookup: (x) => labels.push(x) });
    expect(r.rounds).toBe(4);
    expect(provider.requests[3]!.messages.at(-1)).toEqual({ role: "user", text: WEB_THIN_NUDGE });
    expect(r.warnings).toContain("wiki coverage thin without the web; asked again");
    expect(labels.at(-1)).toBe("Searching the web");
  });

  it("replays the live failure: a 2,000 character search naming the item, a 264 character page, three quest items, no web search", async () => {
    const names = ["Sevira's First Signet", "Sevira's Second Signet", "Sevira's Third Signet"];
    outputs.search_wiki = `[Sevira's First Signet]\n${"Sevira's First Signet. Sevira's Second Signet. ".repeat(45)}`.slice(0, 2000);
    try {
      const provider = new ScriptedProvider([
        { toolCalls: [{ name: "search_wiki", input: { query: "Sevira's Signet" } }] },
        read,
        { text: "To get rid of them anyway, drag them off the inventory screen to drop them." },
        { text: "**Not confirmed.**", usage: { searches: 1 } },
      ]);
      const r = await runLoop({ ...base, provider, webSearch: web, thin: { current: true, names } });
      expect(r.rounds).toBe(4);
      expect(provider.requests[3]!.messages.at(-1)).toEqual({ role: "user", text: WEB_THIN_NUDGE });
    } finally {
      outputs.search_wiki = GENERIC;
    }
  });

  it("asks for a league question that was answered with no lookup, and for a stub page that was read", async () => {
    const none = new ScriptedProvider([{ text: "They are for the league." }, { text: "From the web.", usage: { searches: 1 } }]);
    expect((await runLoop({ ...base, provider: none, webSearch: web, thin: { current: true, names: [] } })).rounds).toBe(2);
    const stub = new ScriptedProvider([read, { text: "I couldn't confirm where you do this." }, { text: "Searched.", usage: { searches: 1 } }]);
    expect((await runLoop({ ...base, provider: stub, webSearch: web, thin })).rounds).toBe(3);
  });

  it("asks only once", async () => {
    const provider = new ScriptedProvider([read, { text: "I couldn't confirm it." }, { text: "Still couldn't confirm it." }]);
    const r = await runLoop({ ...base, provider, webSearch: web, thin });
    expect(r.rounds).toBe(3);
  });

  it("an ordinary question the wiki covers costs no extra call, even if the answer is cautious", async () => {
    outputs.read_wiki_page = "Efficiency II\n".padEnd(1500, "x");
    try {
      const page = { toolCalls: [{ name: "read_wiki_page", input: { title: "Efficiency II" } }] };
      const plain = new ScriptedProvider([page, { text: "**No.**" }]);
      expect((await runLoop({ ...base, provider: plain, webSearch: web, thin: { current: false, names: [] } })).rounds).toBe(2);
      const covered = new ScriptedProvider([page, { text: "**League only.** I couldn't find a drop rate." }]);
      expect((await runLoop({ ...base, provider: covered, webSearch: web, thin: { current: true, names: [] } })).rounds).toBe(2);
    } finally {
      outputs.read_wiki_page = STUB;
    }
  });

  it("does nothing when the question isn't current and the model never looked anything up, or when a web search was made", async () => {
    const quiet = new ScriptedProvider([{ text: "I couldn't tell." }]);
    expect((await runLoop({ ...base, provider: quiet, webSearch: web, thin: { current: false, names: [] } })).rounds).toBe(1);
    const searched = new ScriptedProvider([{ text: "I couldn't confirm it.", usage: { searches: 1 } }]);
    expect((await runLoop({ ...base, provider: searched, webSearch: web, thin })).rounds).toBe(1);
  });

  it("does nothing after a price check", async () => {
    outputs.price_check = "Estimate: 1 Exalted";
    const provider = new ScriptedProvider([{ toolCalls: [{ name: "price_check", input: {} }] }, { text: "I couldn't find more." }]);
    expect((await runLoop({ ...base, provider, webSearch: web, thin: { current: true, names: [] } })).rounds).toBe(2);
  });
});

describe("thin coverage with the web search off", () => {
  it("asks once to take out steps nothing sourced, when the answer says it couldn't find it and then says what to do", async () => {
    const provider = new ScriptedProvider([read, { text: "**I couldn't find what these are for, but you can drop them.**\n\nDrag each one off the screen." }, { text: "**Not on the wiki.** Turn on the web search in Settings." }]);
    const r = await runLoop({ ...base, provider, thin });
    expect(r.rounds).toBe(3);
    expect(provider.requests[2]!.messages.at(-1)).toEqual({ role: "user", text: UNSOURCED_NUDGE });
  });

  it("also catches steps and drop rules for a quest item with no admission at all", async () => {
    for (const text of ["**Drag them off the inventory screen.**", "**Yes, dropping it is possible.** The general rule is that it can be discarded."]) {
      const provider = new ScriptedProvider([read, { text }, { text: "**Not known.**" }]);
      const r = await runLoop({ ...base, provider, thin });
      expect(r.rounds, text).toBe(3);
      expect(provider.requests[2]!.messages.at(-1)).toEqual({ role: "user", text: UNSOURCED_NUDGE });
    }
  });

  it("leaves an honest admission and a current question with no admission alone", async () => {
    const honest = new ScriptedProvider([read, { text: "**The wiki has nothing on these.**\n\n- I couldn't confirm what they are for." }]);
    expect((await runLoop({ ...base, provider: honest, thin })).rounds).toBe(2);
    const plain = new ScriptedProvider([read, { text: "**The wiki has nothing on them.**" }]);
    expect((await runLoop({ ...base, provider: plain, thin })).rounds).toBe(2);
    const noItem = new ScriptedProvider([read, { text: "**You can drop it.**" }]);
    expect((await runLoop({ ...base, provider: noItem, thin: { current: true, names: [] } })).rounds).toBe(2);
  });
});

describe("meta questions and offers to search (#152)", () => {
  const reported = "so for the meta titan earthshatter+sunder build, I just acquired earthshatter and wont be able to get sunder for a bit. earthshatter feels incredibly weak - I see most of the damage comes from the shockwaves triggered by warcries but this sucks - how are most people triggering the shockwaves without warcries?";
  const offer = "**Not confirmed: I haven't found how the meta build gets shockwaves without warcries.**\n\nI haven't read which warcries or setups the meta Titan build uses. I can search the web for that if you want.";
  const searched = { text: "**Most use Infernal Cry.**", usage: { searches: 1 } };

  it("classifies questions about what players and builds commonly do", () => {
    for (const q of [reported, "what's meta for titan right now?", "how do people level this", "what do people use for mana", "is everyone playing Sunder", "what's the most popular ascendancy", "what are most players doing about this", "Titan tier list?"]) expect(isMetaQuestion(q), q).toBe(true);
  });

  it("leaves mechanic questions alone", () => {
    for (const q of ["how does Earthshatter work", "what is a meta gem", "how do meta skills gain energy", "does the aura affect everyone in my party", "what triggers Earthshatter's shockwaves", "can two people use the same waypoint"]) expect(isMetaQuestion(q), q).toBe(false);
  });

  it("finds offers to search and admissions that nothing online was read, and not the web being off", () => {
    for (const t of [offer, "I can search the web for that if you want.", "Want me to search for it?", "If you'd like, I can look that up.", "I haven't checked any build guides."]) expect(offersToSearch(t), t).toBe(true);
    for (const t of ["I can't search the web for this. You can turn it on in Settings.", "You can search the Market for one.", "I haven't checked your build.", "**Yes.** Warcries trigger the shockwaves."]) expect(offersToSearch(t), t).toBe(false);
  });

  it("asks a meta question answered without the web to search, however much the wiki covered", async () => {
    outputs.read_wiki_page = "Earthshatter\n".padEnd(1500, "x");
    try {
      const provider = new ScriptedProvider([read, { text: "**Warcries.**" }, searched]);
      const r = await runLoop({ ...base, provider, webSearch: web, meta: true });
      expect(r.rounds).toBe(3);
      expect(provider.requests[2]!.messages.at(-1)).toEqual({ role: "user", text: WEB_META_NUDGE });
      expect(r.text).toBe(searched.text);
    } finally {
      outputs.read_wiki_page = STUB;
    }
  });

  it("asks an answer that offers to search to search, before the unsourced check", async () => {
    const provider = new ScriptedProvider([{ text: `${offer}\n\nYou can use a warcry.` }, searched]);
    const r = await runLoop({ ...base, provider, webSearch: web, thin: { current: false, names: [] } });
    expect(provider.requests[1]!.messages.at(-1)).toEqual({ role: "user", text: WEB_META_NUDGE });
    expect(r.warnings).toEqual(["offered to search instead of searching; asked again"]);
  });

  it("asks once, not with the web off, after a search, or after a price tool", async () => {
    const twice = new ScriptedProvider([{ text: offer }, { text: offer }]);
    expect((await runLoop({ ...base, provider: twice, webSearch: web, meta: true })).rounds).toBe(2);
    const off = new ScriptedProvider([{ text: offer }]);
    expect((await runLoop({ ...base, provider: off, meta: true })).rounds).toBe(1);
    const done = new ScriptedProvider([searched]);
    expect((await runLoop({ ...base, provider: done, webSearch: web, meta: true })).rounds).toBe(1);
    const priced = new ScriptedProvider([{ toolCalls: [{ name: "currency_rate", input: {} }] }, { text: "**1 Divine = 143 Exalted.**" }]);
    expect((await runLoop({ ...base, provider: priced, webSearch: web, meta: true })).rounds).toBe(2);
  });

  it("answer() flags the reported question", async () => {
    const p = new ScriptedProvider([{ text: "**Warcries.**" }, searched]);
    await answer({ provider: p, run, history: [], question: reported, webSearch: web });
    expect(p.requests[1]!.messages.at(-1)).toEqual({ role: "user", text: WEB_META_NUDGE });
  });
});

describe("the facts of a quest item", () => {
  const index = new GameDataIndex(mini as GameData);
  const facts = (text: string) => summarizeReport(analyzeItem(parseItem(text), index));
  it("say what the wiki says (no trading, no stash) and promise nothing about dropping; other items get no such note", () => {
    const quest = facts("Item Class: Quest Items\nRarity: Quest\nSevira's First Signet\n--------\nA seal of the old warlords.");
    expect(quest).toContain(QUEST_ITEM_NOTE);
    expect(quest).toMatch(/can't be traded or put in a stash/);
    expect(quest).toMatch(/can be dropped isn't known/);
    expect(isQuestItemFacts(quest)).toBe(true);
    expect(facts(RARE_SWORD_SIMPLE)).not.toContain(QUEST_ITEM_NOTE);
  });
});

describe("answer() sets it up", () => {
  const item = { ref: "item1", name: "Sevira's First Signet", at: 0, facts: "Item: Sevira's First Signet (Quest Quest Items)", compact: "x" };
  const ask = async (question: string, o: { items?: (typeof item)[]; latest?: (typeof item)[]; history?: Array<{ role: "user" | "assistant"; content: string }>; webSearch?: typeof web }) => {
    const p = new ScriptedProvider([{ text: "**I couldn't confirm that.**" }, { text: "ok", usage: { searches: 1 } }]);
    await answer({ provider: p, run, history: o.history ?? [], question, items: o.items, latest: o.latest, webSearch: o.webSearch });
    return p.requests.length;
  };
  it("a quest item, in the question or the one before it, or the league by name, with the web offered", async () => {
    expect(await ask("what do I do with this [item1: Sevira's First Signet]", { items: [item], webSearch: web })).toBe(2);
    expect(await ask("can't drop them", { latest: [item], webSearch: web, history: [{ role: "user", content: "x" }, { role: "assistant", content: "y" }] })).toBe(2);
    expect(await ask("what is the conqueror's of wraeclast league about", { webSearch: web })).toBe(2);
  });
  it("not with the web off, and not for an ordinary question", async () => {
    expect(await ask("what do I do with this [item1: Sevira's First Signet]", { items: [item] })).toBe(1);
    expect(await ask("how many waypoints are in act 1", { webSearch: web })).toBe(1);
  });
});

describe("the wiki's drop line for quest items", () => {
  it("is replaced by a note in what the model reads", async () => {
    const { WikiSearch } = await import("../engine/wiki/search");
    const text = "Quest items cannot be traded or placed in a stash. They can be dropped on the ground; if they lose the item by changing instances the player may be required to return to the item's source, monster, or NPC to obtain it again.";
    const out = new WikiSearch({ pages: [] } as never).scrubSection("", text);
    expect(out).toContain("can't be traded or placed in a stash".replace("can't", "cannot"));
    expect(out).not.toMatch(/dropped on the ground/);
    expect(out).toMatch(/isn't known/);
  });
});
