import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import fixture from "../testdata/wiki-pages.json";
import { WIKI_EVALS } from "../testdata/wiki-evals";
import { makePage } from "./build";
import { buildWikiContext } from "./context";
import { stem, tokenize, WikiSearch } from "./search";
import { WIKI_LICENSE, type WikiIndexFile, type WikiPage } from "./types";

// Real poe2wiki.net pages (see the note in the fixture file).
const pages = Object.entries(fixture.pages as Record<string, { timestamp: string; wikitext: string }>)
  .map(([title, p]) => makePage(title, p.timestamp, p.wikitext))
  .filter((p): p is WikiPage => !!p);
const data: WikiIndexFile = { schema: 1, builtAt: "2026-12-14T00:00:00Z", source: "https://www.poe2wiki.net", license: WIKI_LICENSE, pages };
const search = new WikiSearch(data);
const TOP = 6;

describe("tokenizing", () => {
  it("matches inflections", () => {
    expect(stem("moving")).toBe(stem("moves"));
    expect(stem("desecration")).toBe(stem("desecrated"));
    expect(stem("reduced")).toBe(stem("reduces"));
    expect(stem("applies")).toBe(stem("apply"));
  });

  it("drops stopwords and punctuation", () => {
    expect(tokenize("What does the Parry skill do?")).toEqual(["parry", "skill"]);
    // "efficiency 2" and "Efficiency II" are the same gem.
    expect(tokenize("efficiency 2")).toEqual(tokenize("Efficiency II", false));
    expect(tokenize("efficiency 1")).toEqual(tokenize("Efficiency I", false));
  });
});

describe("fixture", () => {
  it("has real pages with real text", () => {
    expect(pages.length).toBeGreaterThan(40);
    expect(pages.find((p) => p.title === "Efficiency II")!.sections[0]!.text).toContain("40% less Cost");
  });
});

describe("search ranking", () => {
  it("returns hits with page title, url, snippet and attribution", () => {
    const [hit] = search.search("what does the Glory resource do");
    expect(hit!.title).toBe("Glory");
    expect(hit!.url).toBe("https://www.poe2wiki.net/wiki/Glory");
    expect(hit!.snippet.length).toBeGreaterThan(20);
    expect(hit!.attribution).toContain("CC BY-NC-SA 3.0");
    expect(hit!.revisionTimestamp).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it("puts the page named in the question first", () => {
    expect(search.search("how does Weapon set work")[0]!.title).toBe("Weapon set");
    expect(search.search("what is Momentum")[0]!.title).toBe("Momentum");
  });

  it("returns nothing for a question with no content words or no match", () => {
    expect(search.search("what is the")).toEqual([]);
    expect(search.search("zzzqqq")).toEqual([]);
  });

  it("uses item names as weaker hints", () => {
    const hits = search.search("is this any good", { extra: ["Walking Calamity"] });
    expect(hits[0]!.title).toBe("Walking Calamity");
  });

  it("doesn't let one page fill every slot", () => {
    const titles = search.search("Walking Calamity bear form", { limit: 5 }).map((h) => h.title);
    expect(new Set(titles).size).toBeGreaterThan(1);
  });

  describe("questions from evals/questions.md", () => {
    const md = readFileSync("evals/questions.md", "utf8");
    for (const e of WIKI_EVALS) {
      it(e.question, () => {
        if (e.seed) expect(md).toContain(e.question);
        const titles = search.search(e.question, { limit: TOP }).map((h) => h.title);
        if (e.any) expect(titles.filter((t) => e.any!.includes(t)), `got ${titles.join(", ")}`).not.toEqual([]);
        for (const t of e.all ?? []) expect(titles, `got ${titles.join(", ")}`).toContain(t);
      });
    }
  });
});

describe("buildWikiContext", () => {
  const hits = search.search("will the Efficiency II support gem's reduced cost apply to the Glory cost of the War Banner skill", { limit: 6 });

  it("labels every excerpt with its page and stays within the budget", () => {
    const ctx = buildWikiContext(hits, 3000);
    expect(ctx.text.length).toBeLessThanOrEqual(3000);
    expect(ctx.text).toContain("[War Banner");
    expect(ctx.text).toContain("https://www.poe2wiki.net/wiki/");
    expect(ctx.sources.map((s) => s.title)).toContain("Efficiency II");
    expect(new Set(ctx.sources.map((s) => s.title)).size).toBe(ctx.sources.length);
    expect(ctx.attribution).toContain("CC BY-NC-SA 3.0");
  });

  it("gives an excerpt for people without an AI key", () => {
    expect(buildWikiContext(hits).excerpt.length).toBeGreaterThan(50);
    expect(buildWikiContext([]).text).toBe("");
  });
});
