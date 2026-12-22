import { describe, expect, it } from "vitest";
import { attachedUrls, linkAllowed } from "../app/links";
import { normalizeThreads } from "../app/history";
import { runLoop } from "./loop";
import { currentPatch, patchOf } from "./patch";
import { finishAnswer } from "./pipeline";
import { buildMessages, freshnessText, SYSTEM_PROMPT } from "./prompt";
import { AnthropicProvider } from "./providers/anthropic";
import { ScriptedProvider } from "./providers/scripted";
import { anthropicReply, fakeAnthropic } from "./testing";
import { TOOLS } from "./tools";
import type { Capabilities, ChatRequest, WebSearchRequest } from "./types";
import { BLOCKED_SITES, webSearchRequest } from "./webSearchConfig";
import { linkWebSources } from "./webSources";

const caps: Capabilities = { caching: true, webSearch: true, effort: false, fallbacks: false };
const search: WebSearchRequest = { maxUses: 2, blockedDomains: ["maxroll.gg"] };
const req = (over: Partial<ChatRequest> = {}): ChatRequest => ({ system: "sys", messages: [{ role: "user", text: "best class?" }], tools: [], allowTools: true, maxTokens: 800, webSearch: search, ...over });

const results = [
  { type: "web_search_result", title: "PoE2 Tier List 1.0 - Mobalytics", url: "https://mobalytics.gg/poe-2/tierlist", page_age: "2 days ago", encrypted_content: "x" },
  { type: "web_search_result", title: "Best builds this week", url: "https://www.example-guides.com/builds", page_age: null, encrypted_content: "y" },
];
const searched = (text: string, stop = "end_turn") =>
  anthropicReply(stop, [
    { type: "text", text: "Let me look that up." },
    { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "poe2 best class 1.0" } },
    { type: "web_search_tool_result", tool_use_id: "s1", content: results },
    { type: "text", text },
  ], { server_tool_use: { web_search_requests: 1 }, input_tokens: 40_000 });

describe("Anthropic adapter: web search", () => {
  it("offers the hosted search with a use limit, blocked sites and direct calls only", async () => {
    const client = fakeAnthropic([searched("**Monk.**")]);
    await new AnthropicProvider({ client, model: "m", capabilities: caps }).chat(req());
    expect(client.requests[0]!.tools).toEqual([{ type: "web_search_20260318", name: "web_search", max_uses: 2, allowed_callers: ["direct"], blocked_domains: ["maxroll.gg"] }]);
  });

  it("leaves it out when not requested or when the model can't search", async () => {
    const a = fakeAnthropic([searched("x")]);
    await new AnthropicProvider({ client: a, model: "m", capabilities: caps }).chat(req({ webSearch: undefined }));
    const b = fakeAnthropic([searched("x")]);
    await new AnthropicProvider({ client: b, model: "m", capabilities: { ...caps, webSearch: false } }).chat(req());
    expect(a.requests[0]!.tools).toEqual([]);
    expect(b.requests[0]!.tools).toEqual([]);
  });

  it("reads the results, counts the searches, keeps only the text after the search and keeps the server blocks for the next turn", async () => {
    const client = fakeAnthropic([searched("**Monk.**\n\nSources: PoE2 Tier List 1.0 - Mobalytics")]);
    const seen: string[] = [];
    const r = await new AnthropicProvider({ client, model: "m", capabilities: caps }).chat(req({ onWebSearch: (q) => seen.push(q) }));
    expect(r.message.text).toBe("**Monk.**\n\nSources: PoE2 Tier List 1.0 - Mobalytics");
    expect(r.usage.searches).toBe(1);
    expect(r.webResults).toEqual([
      { title: "PoE2 Tier List 1.0 - Mobalytics", url: "https://mobalytics.gg/poe-2/tierlist", age: "2 days ago" },
      { title: "Best builds this week", url: "https://www.example-guides.com/builds" },
    ]);
    expect(seen).toEqual(["poe2 best class 1.0"]);
    expect((r.message.state!.data as Array<{ type: string }>).map((b) => b.type)).toEqual(["text", "server_tool_use", "web_search_tool_result", "text"]);
  });

  it("a paused turn comes back as 'paused', and a search error is reported without failing", async () => {
    const paused = fromPause();
    const client = fakeAnthropic([paused]);
    const r = await new AnthropicProvider({ client, model: "m", capabilities: caps }).chat(req());
    expect(r.stop).toBe("paused");
    const failed = anthropicReply("end_turn", [
      { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "q" } },
      { type: "web_search_tool_result", tool_use_id: "s1", content: { type: "web_search_tool_result_error", error_code: "too_many_requests" } },
      { type: "text", text: "I couldn't search." },
    ]);
    const r2 = await new AnthropicProvider({ client: fakeAnthropic([failed]), model: "m", capabilities: caps }).chat(req());
    expect(r2.message.text).toBe("I couldn't search.");
    expect(r2.warnings).toEqual(["web search error: too_many_requests"]);
    expect(r2.webResults).toEqual([]);
  });

  it("asks again without the search when the API refuses it, and tells the model and the log", async () => {
    for (const status of [400, 403]) {
      const client = fakeAnthropic([Object.assign(new Error("web_search tool is not enabled for this organization"), { status }), anthropicReply("end_turn", [{ type: "text", text: "No search today." }])]);
      const provider = new AnthropicProvider({ client, model: "m", capabilities: caps });
      const r = await provider.chat(req());
      expect(r.message.text).toBe("No search today.");
      expect(client.requests).toHaveLength(2);
      expect(client.requests[1]!.tools).toEqual([]);
      expect(JSON.stringify(client.requests[1]!.system)).toContain("Web search is unavailable");
      expect(r.warnings?.[0]).toMatch(/^web search dropped: \d+ web_search tool is not enabled/);
      // The rest of the question doesn't try again.
      await provider.chat(req());
      expect(client.requests[2]!.tools).toEqual([]);
    }
  });

  it("drops the search blocks from earlier turns when it has to ask again without the tool", async () => {
    const earlier = [{ type: "server_tool_use", id: "s1", name: "web_search", input: {} }, { type: "web_search_tool_result", tool_use_id: "s1", content: results }, { type: "text", text: "partial" }];
    const client = fakeAnthropic([Object.assign(new Error("invalid allowed_domains"), { status: 400 }), anthropicReply("end_turn", [{ type: "text", text: "ok" }])]);
    await new AnthropicProvider({ client, model: "m", capabilities: caps }).chat(
      req({ messages: [{ role: "user", text: "q" }, { role: "assistant", text: "partial", toolCalls: [], state: { provider: "anthropic", data: earlier } }] }),
    );
    expect(client.requests[0]!.messages).toHaveLength(2);
    expect(client.requests[1]!.messages).toEqual([{ role: "user", content: "q" }, { role: "assistant", content: [{ type: "text", text: "partial" }] }]);
  });

  it("does not hide other 400s as a search problem", async () => {
    const client = fakeAnthropic([Object.assign(new Error("messages: roles must alternate"), { status: 400 })]);
    await expect(new AnthropicProvider({ client, model: "m", capabilities: caps }).chat(req())).rejects.toThrow(/roles must alternate/);
    expect(client.requests).toHaveLength(1);
  });
});

function fromPause() {
  return anthropicReply("pause_turn", [{ type: "server_tool_use", id: "s1", name: "web_search", input: { query: "q" } }]);
}

describe("the loop and web search", () => {
  it("sends a paused turn back as it was and carries on, collecting results once", async () => {
    const client = fakeAnthropic([fromPause(), searched("**Monk.**")]);
    const provider = new AnthropicProvider({ client, model: "m", capabilities: caps });
    const r = await runLoop({ provider, system: "s", messages: [{ role: "user", text: "q" }], tools: TOOLS, run: async () => "", maxTokens: 800, webSearch: search });
    expect(r.text).toBe("**Monk.**");
    expect(r.rounds).toBe(2);
    expect(r.lookups).toEqual([]);
    expect(r.webResults.map((w) => w.url)).toHaveLength(2);
    const second = client.requests[1]!.messages as Array<{ role: string; content: unknown }>;
    expect(second.at(-1)).toEqual({ role: "assistant", content: [{ type: "server_tool_use", id: "s1", name: "web_search", input: { query: "q" } }] });
  });

  it("stops carrying on after a few pauses", async () => {
    const provider = new ScriptedProvider([{ text: "", stop: "paused" }]);
    const r = await runLoop({ provider, system: "s", messages: [{ role: "user", text: "q" }], tools: [], run: async () => "", maxTokens: 10 });
    expect(provider.requests.length).toBe(6);
    expect(r.stop).toBe("paused");
  });
});

describe("web sources", () => {
  const found = [
    { title: "PoE2 Tier List 1.0 - Mobalytics", url: "https://mobalytics.gg/poe-2/tierlist" },
    { title: "Best builds this week", url: "https://www.example-guides.com/builds" },
  ];
  it("links a source to the result it names, by title or by site, and nothing else", () => {
    const out = linkWebSources(
      [
        { title: "PoE2 Tier List 1.0 - Mobalytics", url: "https://www.poe2wiki.net/wiki/x" },
        { title: "Best builds (example-guides.com)", url: "https://www.poe2wiki.net/wiki/y" },
        { title: "Spirit", url: "https://www.poe2wiki.net/wiki/Spirit" },
      ],
      found,
    );
    expect(out).toEqual([
      { title: "PoE2 Tier List 1.0 - Mobalytics (mobalytics.gg)", url: "https://mobalytics.gg/poe-2/tierlist" },
      { title: "Best builds this week (example-guides.com)", url: "https://www.example-guides.com/builds" },
      { title: "Spirit", url: "https://www.poe2wiki.net/wiki/Spirit" },
    ]);
  });

  it("drops a web source that matches no result, so a URL the model made up is never offered", () => {
    const dropped: string[] = [];
    const out = linkWebSources([{ title: "Totally Real Guide (poe2-meta-secrets.com)", url: "x" }], found, (t) => dropped.push(t));
    expect(out).toEqual([]);
    expect(dropped).toEqual(["Totally Real Guide (poe2-meta-secrets.com)"]);
  });

  it("works end to end through finishAnswer, with one link per page", () => {
    const raw = "**Monk.**\n\n- a\n\nSources: PoE2 Tier List 1.0 - Mobalytics; Tier list (mobalytics.gg); Spirit; Fake (nowhere.example)";
    const dropped: string[] = [];
    const f = finishAnswer(raw, undefined, undefined, found, (t) => dropped.push(t));
    expect(f.sources.map((s) => s.url)).toEqual(["https://mobalytics.gg/poe-2/tierlist", "https://www.poe2wiki.net/wiki/Spirit"]);
    expect(dropped).toEqual(["Fake (nowhere.example)"]);
    expect(f.text).toBe("**Monk.**\n\n- a");
  });
});

describe("which links open", () => {
  const attached = attachedUrls([{ url: "https://mobalytics.gg/poe-2/tierlist" }], undefined, [{ url: "http://insecure.example/a" }, { url: "https://saved.example/old" }]);
  it("opens wiki pages, the exchange docs and exactly the attached https URLs", () => {
    expect(linkAllowed("https://www.poe2wiki.net/wiki/Spirit", attached)).toBe(true);
    expect(linkAllowed("https://www.pathofexile.com/developer/docs/reference#currencyexchange", attached)).toBe(true);
    expect(linkAllowed("https://mobalytics.gg/poe-2/tierlist", attached)).toBe(true);
    expect(linkAllowed("https://saved.example/old", attached)).toBe(true);
  });
  it("refuses everything else", () => {
    for (const url of ["https://mobalytics.gg/poe-2/tierlist/", "https://mobalytics.gg/poe-2", "http://insecure.example/a", "https://evil.example/", "file:///c:/windows/system32/calc.exe", "javascript:alert(1)", "https://www.poe2wiki.net.evil.example/wiki/x", "", 5, undefined, { url: "x" }]) {
      expect(linkAllowed(url, attached), String(url)).toBe(false);
    }
  });
  it("saved answers keep their sources, and only https ones", () => {
    const threads = normalizeThreads({ threads: [{ id: "t", turns: [{ q: "q", a: "a", at: 1, sources: [{ title: "T", url: "https://a.example/x" }, { title: "Bad", url: "javascript:1" }, { nope: 1 }] }] }] });
    expect(threads[0]!.turns[0]!.sources).toEqual([{ title: "T", url: "https://a.example/x" }]);
  });
});

describe("the blocked list and the limits", () => {
  it("blocks maxroll.gg, comments every entry and keeps the list short", () => {
    expect(BLOCKED_SITES.map((s) => s.domain)).toContain("maxroll.gg");
    for (const s of BLOCKED_SITES) {
      expect(s.why.length, s.domain).toBeGreaterThan(10);
      expect(s.domain).toMatch(/^[a-z0-9.-]+\.[a-z]+$/);
    }
    expect(BLOCKED_SITES.length).toBeLessThanOrEqual(30);
    expect(new Set(BLOCKED_SITES.map((s) => s.domain)).size).toBe(BLOCKED_SITES.length);
  });
  it("allows 2 searches unless a sensible setting says otherwise", () => {
    expect(webSearchRequest().maxUses).toBe(2);
    expect(webSearchRequest(4).maxUses).toBe(4);
    for (const bad of [0, -1, 1.5, 99, Number.NaN]) expect(webSearchRequest(bad).maxUses).toBe(2);
    expect(webSearchRequest().blockedDomains).toContain("maxroll.gg");
  });
});

describe("freshness and the prompt", () => {
  it("tells the model the date, the version, the patch date and the search allowance", () => {
    const text = freshnessText({ today: "2026-12-15", gameVersion: "1.0.0.4", patch: { version: "1.0.0", date: "2026-12-11" }, search: 2 });
    expect(text).toContain("Today is 2026-12-15.");
    expect(text).toContain("game version is 1.0.0.4");
    expect(text).toContain("1.0.0, was released on 2026-12-11");
    expect(text).toContain("at most 2 searches");
  });
  it("says when it can't date the patch, and why there is no search", () => {
    expect(freshnessText({ today: "2026-12-15", patch: { version: "1.0.0" }, search: "setting" })).toMatch(/release date isn't known[\s\S]*turned off in Settings/);
    expect(freshnessText({ today: "2026-12-15", search: "model" })).toContain("not available with this model");
  });
  it("goes with the question, not the system prompt", () => {
    const m = buildMessages({ history: [], question: "best class?", freshness: { today: "2026-12-15", search: 2 } });
    expect(m.at(-1)).toMatchObject({ role: "user" });
    expect((m.at(-1) as { text: string }).text).toContain("<freshness>\nToday is 2026-12-15.");
    expect(SYSTEM_PROMPT).not.toContain("2026-12-15");
  });
  it("the system prompt says when to search, when not to, how to answer and what to link", () => {
    for (const phrase of ["Never use it for a mechanic", "currency_rate", "older than the current major patch", "usage numbers", "tier-list opinion", "launch-day predictions", "community opinion", "at least two independent sources", "only one usable source", "site in brackets", "Never fill the gap"]) {
      expect(SYSTEM_PROMPT.toLowerCase(), phrase).toContain(phrase.toLowerCase());
    }
  });
  it("finds the major patch's date in the wiki's versions table", async () => {
    const asked: Array<Record<string, string>> = [];
    const client = { query: async (p: Record<string, string>) => (asked.push(p), { cargoquery: [{ title: { version: "1.0.0", "release date": "2026-12-11 00:00:00" } }] }) };
    expect(await currentPatch(client, "1.0.0.4")).toEqual({ version: "1.0.0", date: "2026-12-11", source: "wiki" });
    expect(asked[0]).toMatchObject({ tables: "versions", where: "version LIKE '1.0.0%'" });
    expect(await currentPatch(client, "1.0.0b")).toMatchObject({ version: "1.0.0" });
    expect(patchOf("not a version")).toBeUndefined();
    expect(await currentPatch({ query: async () => { throw new Error("offline"); } }, "1.0.0.4")).toEqual({ version: "1.0.0" });
    expect(await currentPatch({ query: async () => ({ cargoquery: [] }) }, "1.2.0")).toEqual({ version: "1.2.0" });
  });
});

describe("web source titles with notes", () => {
  const results = [
    { title: "Early Access Feedback - Stun Threshold not showing - Forum - Path of Exile", url: "https://www.pathofexile.com/forum/view-thread/3717363" },
    { title: "Early Access Feedback - Player Stun Threshold - Forum - Path of Exile", url: "https://www.pathofexile.com/forum/view-thread/3652797" },
    { title: "PoE 2 Guide: Character Sheet Explained", url: "https://mobalytics.gg/poe-2/guides/character-sheet" },
  ];
  const link = (title: string) => linkWebSources([{ title, url: "" }], results);

  it("links a shortened title with the site, a date or a note added", () => {
    const url = "https://www.pathofexile.com/forum/view-thread/3717363";
    expect(link("Early Access Feedback - Stun Threshold not showing (pathofexile.com forum, Feb 2025)")[0]!.url).toBe(url);
    expect(link("Early Access Feedback - Stun Threshold not showing (pathofexile.com forum)")[0]!.url).toBe(url);
    expect(link("Early Access Feedback - Stun Threshold not showing")[0]!.url).toBe(url);
    expect(link("PoE 2 Guide: Character Sheet Explained (mobalytics.gg, updated 5 days ago)")[0]!.url).toBe("https://mobalytics.gg/poe-2/guides/character-sheet");
  });

  it("never links a page that wasn't returned: wrong site, little overlap, or no site and a short title", () => {
    const dropped: string[] = [];
    const out = linkWebSources(
      [
        { title: "Early Access Feedback - Stun Threshold not showing (reddit.com, Feb 2025)", url: "" },
        { title: "A completely different guide (pathofexile.com forum, Feb 2025)", url: "" },
        { title: "Stun", url: "https://www.poe2wiki.net/wiki/Stun" },
        { title: "Stun Threshold (game data)", url: "" },
        { title: "Early Access Feedback", url: "" },
      ],
      results,
      (t) => dropped.push(t),
    );
    expect(dropped).toEqual(["Early Access Feedback - Stun Threshold not showing (reddit.com, Feb 2025)", "A completely different guide (pathofexile.com forum, Feb 2025)"]);
    // The two unlinked ones share an empty URL, so they are kept as one; the point is that neither became a link.
    expect(out.map((o) => o.url)).toEqual(["https://www.poe2wiki.net/wiki/Stun", ""]);
  });
});
