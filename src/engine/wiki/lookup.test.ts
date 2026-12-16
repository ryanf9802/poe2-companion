import { describe, expect, it } from "vitest";
import { WikiClient } from "./fetch";
import { splitSources, WikiLookup } from "./lookup";

function lookup(reply: (params: URLSearchParams) => unknown) {
  const urls: URLSearchParams[] = [];
  const client = new WikiClient({
    userAgent: "test",
    minIntervalMs: 0,
    fetchImpl: (async (url: string) => {
      const params = new URL(url).searchParams;
      urls.push(params);
      return new Response(JSON.stringify(reply(params)));
    }) as unknown as typeof fetch,
  });
  return { urls, wiki: new WikiLookup({ client, search: () => [], page: () => undefined }) };
}

describe("WikiLookup", () => {
  it("queries a table and caches the result", async () => {
    const { wiki, urls } = lookup(() => ({ cargoquery: [{ title: { name: "Traitor&#039;s Passage", act: "2" } }] }));
    const q = { table: "areas", fields: "name,act", where: "has_waypoint=1" };
    expect(await wiki.table(q)).toBe("1 rows\nname | act\nTraitor's Passage | 2");
    await wiki.table(q);
    expect(urls).toHaveLength(1);
    expect(urls[0]!.get("where")).toBe("has_waypoint=1");
  });

  it("says when the row limit was hit", async () => {
    const { wiki } = lookup(() => ({ cargoquery: [{ title: { name: "A" } }] }));
    expect(await wiki.table({ table: "areas", fields: "name", limit: 1 })).toContain("there may be more");
  });

  it("refuses tables it doesn't know, without a request", async () => {
    const { wiki, urls } = lookup(() => ({}));
    await expect(wiki.table({ table: "user", fields: "x" })).rejects.toThrow("Unknown table");
    expect(urls).toHaveLength(0);
  });

  it("reads a page that isn't in the index live", async () => {
    const { wiki } = lookup(() => ({
      query: { pages: [{ title: "Vaal Ruins", revisions: [{ timestamp: "2026-01-01T00:00:00Z", slots: { main: { content: "'''Vaal Ruins''' is an area that can be reached from a waypoint." } } }] }] },
    }));
    expect(await wiki.page("Vaal Ruins")).toContain("is an area that can be reached");
  });
});

describe("itemId", () => {
  it("finds the game's id, for plurals too, and can't be used to break out of the query", async () => {
    const { wiki, urls } = lookup(() => ({ cargoquery: [{ title: { name: "Orb of Annulment", id: "Metadata/X" } }] }));
    expect(await wiki.itemId('Orbs of "Annulment')).toEqual({ id: "Metadata/X", name: "Orb of Annulment" });
    expect(urls[0]!.get("where")).toContain('"Orb of Annulment"');
    expect(urls[0]!.get("where")!.split('"')).toHaveLength(5);
  });
});

describe("splitSources", () => {
  it("takes the sources line off the answer", () => {
    const { text, sources } = splitSources("**About 100.**\n\n- Act 1: 14\n\nSources: Waypoint; Data: areas");
    expect(text).toBe("**About 100.**\n\n- Act 1: 14");
    expect(sources).toEqual([
      { title: "Waypoint", url: "https://www.poe2wiki.net/wiki/Waypoint" },
      { title: "Data: areas", url: "https://www.poe2wiki.net/wiki/Special:CargoTables/areas" },
    ]);
  });

  it("copes with italics and with no sources", () => {
    expect(splitSources("No.\n\n*Sources: Glory*").sources.map((s) => s.title)).toEqual(["Glory"]);
    expect(splitSources("**98.**\n\nData: areas")).toMatchObject({ text: "**98.**", sources: [{ title: "Data: areas" }] });
    expect(splitSources("No.\n\nSources: none").sources).toEqual([]);
    expect(splitSources("No.\n\nData: engine facts for the hovered item")).toEqual({ text: "No.", sources: [] });
    expect(splitSources("**8.**\n\nSources: Combo\nGame data")).toMatchObject({ text: "**8.**", sources: [{ title: "Combo" }, { title: "Game data" }] });
    expect(splitSources("**8.**\n\nSources: Combo. Game data").sources.map((s) => s.title)).toEqual(["Combo", "Game data"]);
    expect(splitSources("**x**\n\nSources: Patch notes 0.1.0b, 0.2.0 and 1.0.0; Gas Arrow").sources.map((s) => s.title)).toEqual(["Patch notes 0.1.0b", "Patch notes 0.2.0", "Patch notes 1.0.0", "Gas Arrow"]);
    expect(splitSources("**8.**\n\nGame data").text).toBe("**8.**");
    expect(splitSources("No.")).toEqual({ text: "No.", sources: [] });
  });
});
