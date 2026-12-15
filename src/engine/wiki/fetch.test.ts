import { describe, expect, it } from "vitest";
import { buildWikiIndex } from "./build";
import { compareVersions, WikiClient, wikiUserAgent } from "./fetch";
import type { WikiIndexFile } from "./types";

interface Call {
  url: URL;
  ua: string;
  at: number;
}

/** A fake wiki: serves category members and page content from a table, recording each call. */
function fakeWiki(pages: Record<string, { ts: string; text: string }>) {
  const calls: Call[] = [];
  let clock = 0;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, ua: (init?.headers as Record<string, string>)["User-Agent"]!, at: clock });
    const q = url.searchParams;
    let body: object = {};
    if (q.get("list") === "categorymembers") {
      body = { query: { categorymembers: Object.keys(pages).map((title) => ({ title, ns: 0 })) } };
    } else if (q.get("list") === "allpages") {
      body = { query: { allpages: [{ title: "Version 0.9.0" }, { title: "Version 1.0.0" }, { title: "Version 1.0.0b" }, { title: "Version history" }] } };
    } else if (q.get("prop") === "revisions") {
      const wantContent = q.get("rvprop")!.includes("content");
      body = {
        query: {
          pages: q
            .get("titles")!
            .split("|")
            .map((title) => ({
              title,
              revisions: [{ timestamp: pages[title]!.ts, slots: { main: { content: pages[title]!.text } } }].map((r) => (wantContent ? r : { timestamp: r.timestamp })),
            })),
        },
      };
    }
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  const client = new WikiClient({
    userAgent: wikiUserAgent("1.2.3"),
    fetchImpl,
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
  });
  return { client, calls };
}

describe("WikiClient", () => {
  it("identifies itself and never exceeds one request per second", async () => {
    const { client, calls } = fakeWiki({ A: { ts: "2026-01-01T00:00:00Z", text: "a" } });
    await client.categoryMembers("Game mechanics");
    await client.revisionTimestamps(["A"]);
    await client.pageContents(["A"]);
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => c.ua === "poe2-companion/1.2.3 (+https://github.com/ryanf9802/poe2-companion)")).toBe(true);
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(1000);
    expect(calls[2]!.at - calls[1]!.at).toBeGreaterThanOrEqual(1000);
  });

  it("batches titles into one request per 50", async () => {
    const titles = Array.from({ length: 120 }, (_, i) => `Page ${i}`);
    const { client, calls } = fakeWiki(Object.fromEntries(titles.map((t) => [t, { ts: "2026-01-01T00:00:00Z", text: "x" }])));
    const pages = await client.pageContents(titles);
    expect(pages).toHaveLength(120);
    expect(calls).toHaveLength(3);
  });

  it("picks the newest version page", async () => {
    const { client } = fakeWiki({});
    expect(await client.latestVersion()).toBe("1.0.0b");
    expect(compareVersions("0.4.0c", "0.4.0")).toBeGreaterThan(0);
    expect(compareVersions("0.10.0", "0.9.0")).toBeGreaterThan(0);
  });
});

describe("buildWikiIndex", () => {
  const scope = [{ category: "Game mechanics", depth: 0 }];
  const wiki = {
    Glory: { ts: "2026-09-14T20:49:34Z", text: "'''Glory''' is a [[conditional]] resource." },
    Stun: { ts: "2026-10-01T00:00:00Z", text: "'''Stun''' interrupts [[skill]]s." },
  };

  it("builds pages with url, licence and attribution", async () => {
    const { client } = fakeWiki(wiki);
    const { index, stats } = await buildWikiIndex(client, undefined, { scope, extraTitles: [] });
    expect(stats.fetched).toBe(2);
    const glory = index.pages.find((p) => p.title === "Glory")!;
    expect(glory.url).toBe("https://www.poe2wiki.net/wiki/Glory");
    expect(glory.license).toBe("CC BY-NC-SA 3.0");
    expect(glory.attribution).toContain("poe2wiki.net");
    expect(glory.sections[0]!.text).toBe("Glory is a conditional resource.");
    expect(index.latestVersion).toBe("1.0.0b");
  });

  it("re-downloads only pages whose revision changed", async () => {
    const first = await buildWikiIndex(fakeWiki(wiki).client, undefined, { scope, extraTitles: [] });
    const edited = { ...wiki, Stun: { ts: "2026-12-01T00:00:00Z", text: "'''Stun''' now does something else." } };
    const { client, calls } = fakeWiki(edited);
    const { index, stats } = await buildWikiIndex(client, first.index as WikiIndexFile, { scope, extraTitles: [] });
    expect(stats).toMatchObject({ fetched: 1, reused: 1 });
    const contentCalls = calls.filter((c) => c.url.searchParams.get("rvprop")?.includes("content"));
    expect(contentCalls).toHaveLength(1);
    expect(contentCalls[0]!.url.searchParams.get("titles")).toBe("Stun");
    expect(index.pages.find((p) => p.title === "Stun")!.sections[0]!.text).toContain("something else");
  });
});
