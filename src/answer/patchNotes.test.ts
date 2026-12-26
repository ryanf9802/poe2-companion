import { describe, expect, it } from "vitest";
import fixture from "../engine/testdata/patch-notes-pages.json";
import { PatchNotes } from "../engine/patchnotes/notes";
import { parsePatchNotesPage } from "../engine/patchnotes/parse";
import { buildWikiContext } from "../engine/wiki/context";
import { splitSources } from "../engine/wiki/lookup";
import type { WikiHit } from "../engine/wiki/search";
import { existsSync, readFileSync } from "node:fs";
import { isChangeQuestion, latestKind, latestNotesText, majorPatchDate, patchCorrections, patchNotesContext, runPatchNotesTool } from "./patchNotes";
import { buildMessages, freshnessText } from "./prompt";
import { makeToolRunner, TOOLS } from "./tools";

// Real excerpts of the official notes (see the fixture's _note for attribution).
const pages = fixture.pages as Record<string, { timestamp: string; wikitext: string }>;
const notes = new PatchNotes({
  schema: 1,
  builtAt: "2026-12-15T00:00:00Z",
  source: "test",
  license: { name: "CC BY-NC-SA 3.0", url: "" },
  versions: Object.entries(pages).map(([t, p]) => parsePatchNotesPage(t, p.timestamp, p.wikitext)!),
});

describe("search_patch_notes", () => {
  it("is offered to the model with its modes", () => {
    const tool = TOOLS.find((t) => t.name === "search_patch_notes")!;
    expect(tool.description).toMatch(/authority on WHAT CHANGED AND WHEN/);
    expect(Object.keys(tool.parameters.properties as object)).toEqual(["query", "name", "version", "section", "from", "to", "limit"]);
  });

  it("searches by keywords, newest first, each result with version, date and section", () => {
    const out = runPatchNotesTool(notes, { query: "gas arrow poison" });
    expect(out).toMatch(/^Patch notes cover 0\.1\.0b to 1\.0\.0 \(7 pages; newest 1\.0\.0, 2026-12-11, hotfix notes to 2026-12-13\)\./);
    expect(out).toContain("[Patch notes 1.0.0, 2026-12-11 > Skill Changes > Bow Skill Changes]\nGas Arrow: Gas Cloud now applies a Necrotic Poison.");
    expect(out.indexOf("Patch notes 1.0.0")).toBeLessThan(out.indexOf("Patch notes 0.2.0"));
  });

  it("gives the history of a name, oldest to newest", () => {
    const out = runPatchNotesTool(notes, { name: "Gas Arrow" });
    expect(out).toMatch(/5 entries name "Gas Arrow", oldest first/);
    const order = ["0.1.0b", "0.2.0", "0.3.0", "1.0.0"].map((v) => out.indexOf(`[Patch notes ${v}`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((i) => i >= 0)).toBe(true);
  });

  it("matches a tier exactly and says an absent name isn't proof of no change", () => {
    expect(runPatchNotesTool(notes, { name: "Efficiency II" })).toMatch(/No entry contains "Efficiency II" as a name\. That doesn't show it was unchanged/);
    expect(runPatchNotesTool(notes, { query: "Efficiency II" })).toMatch(/No entry contains "Efficiency II" as a phrase; these are the nearest by words/);
    expect(runPatchNotesTool(notes, { name: "Efficiency I" })).toContain("Efficiency I now causes Supported Skills to have 30% less Cost (previously 40%).");
  });

  it("summarises a version by section, then reads one section", () => {
    const summary = runPatchNotesTool(notes, { version: "1.0.0" });
    expect(summary).toContain("Patch notes 1.0.0, released 2026-12-11, after 0.5.5h, before 1.0.0b: 23 entries.");
    expect(summary).toContain("- Skill Changes: 5 (Bow Skill Changes 5)");
    expect(summary).toContain("- Hotfixes > Hotfix 8: 2");
    const section = runPatchNotesTool(notes, { version: "1.0.0", section: "Bow Skill" });
    expect(section).toContain("5 entries in 1.0.0 under \"Bow Skill\"");
    expect(section).toContain("Lightning Arrow: Attack speed is now 100% of base (previously 90%).");
    expect(runPatchNotesTool(notes, { version: "9.9.9" })).toMatch(/There are no patch notes for "9\.9\.9"/);
  });

  it("gives a small patch whole, so reading it takes one lookup", () => {
    const out = runPatchNotesTool(notes, { version: "0.4.0" });
    expect(out).toContain("All of them:");
    expect(out).toContain("Disabled the Ricochet III Support Gem.");
    expect(out).not.toContain("Read one section");
  });

  it("limits by version and says when the notes aren't loaded", () => {
    const out = runPatchNotesTool(notes, { query: "gas arrow", to: "0.2.0" });
    expect(out).not.toContain("Patch notes 1.0.0");
    expect(runPatchNotesTool(undefined, { query: "x" })).toMatch(/aren't available on this PC/);
    expect(() => runPatchNotesTool(notes, {})).toThrow(/Give "query", "name" or "version"/);
  });

  it("runs through the tool runner with the notes as a getter", async () => {
    const run = makeToolRunner({ wiki: undefined as never, rates: undefined as never, notes: () => notes });
    expect(await run({ id: "1", name: "search_patch_notes", input: { name: "Interludes" } })).toContain("The Interludes have been removed.");
    const none = makeToolRunner({ wiki: undefined as never, rates: undefined as never });
    expect(await none({ id: "1", name: "search_patch_notes", input: { query: "x" } })).toMatch(/aren't available/);
  });
});

describe("the first search for questions about changes", () => {
  it("recognises them", () => {
    for (const q of ["was Gas Arrow nerfed", "did they buff Cyclone", "what changed in 1.0.0", "since they removed the Interludes, where do I go", "does Ricochet III still work", "is Spirit new in 1.0", "what's new", "the patch broke my build"]) {
      expect(isChangeQuestion(q), q).toBe(true);
    }
    for (const q of ["how much armour does this have", "is this upgrade worth it", "what is the best class", "how does stun work"]) expect(isChangeQuestion(q), q).toBe(false);
  });

  it("searches the notes, newest first, so a simple question needs no extra step", () => {
    const ctx = patchNotesContext(notes, "was gas arrow nerfed")!;
    expect(ctx).toContain("[Patch notes 1.0.0, 2026-12-11 > Skill Changes > Bow Skill Changes]");
    expect(ctx).toContain("Patch notes 0.1.0b, 2024-12-09");
    expect(patchNotesContext(notes, "how much armour does this have")).toBeUndefined();
    expect(patchNotesContext(undefined, "was gas arrow nerfed")).toBeUndefined();
  });

  it("summarises a patch named in the question, and says when nothing matched", () => {
    expect(patchNotesContext(notes, "what changed in 1.0.0")).toMatch(/^Patch notes 1\.0\.0, released 2026-12-11.*\n- The Complete Six-Act Campaign: 1/s);
    expect(patchNotesContext(notes, "was the wibble nerfed")).toBe("Searched the patch notes (0.1.0b to 1.0.0) with this question's words: no entry matched.");
  });

  it("puts the notes into the message after the wiki excerpts, and the status line into <freshness>", () => {
    const messages = buildMessages({ history: [], question: "was gas arrow nerfed", wiki: "WIKITEXT", patchNotes: patchNotesContext(notes, "was gas arrow nerfed"), freshness: { today: "2026-12-15", gameVersion: "1.0.0b", notes: notes.statusFor("1.0.0b") } });
    const text = (messages.at(-1) as { text: string }).text;
    expect(text).toMatch(/<freshness>[\s\S]*No patch notes for the player's version 1\.0\.0b are available yet[\s\S]*What 1\.0\.0b itself changed is not known\.[\s\S]*<\/freshness>/);
    expect(text.indexOf("<wiki>")).toBeLessThan(text.indexOf("<patch_notes>"));
    expect(text).toContain("Gas Arrow: Gas Cloud now applies a Necrotic Poison.");
    expect(freshnessText({ today: "2026-12-15" })).not.toMatch(/patch notes/i);
  });
});

describe("correcting wiki pages that predate the patch", () => {
  const page = (title: string, edited: string) => ({ title, revisionTimestamp: `${edited}T10:00:00Z` });

  it("uses the publication date of the player's patch", () => {
    expect(majorPatchDate(notes, "1.0.0b")).toBe("2026-12-08");
    expect(majorPatchDate(notes, undefined)).toBe("2026-12-08");
    expect(majorPatchDate(notes, "0.4.0")).toBe("2025-12-12");
  });

  it("adds the newer entries about the same thing, labelled with their version", () => {
    const fix = patchCorrections(notes, "1.0.0b")!;
    const ricochet = fix(page("Ricochet III", "2025-12-05"))!;
    expect(ricochet).toMatch(/^Patch notes about "Ricochet III" since this page was last edited \(2025-12-05\)\..*where they differ they win:\n- Patch notes 0\.4\.0 \(2025-12-12\): Disabled the Ricochet III Support Gem\.$/s);
    expect(fix(page("Toughness", "2025-10-10"))).toContain("- Patch notes 0.5.3 (2026-06-18): Further reduced the toughness scaling");
  });

  it("leaves a page alone when it was edited after the patch, has nothing to correct, or was already annotated", () => {
    const fix = patchCorrections(notes, "1.0.0")!;
    expect(fix(page("Gas Arrow", "2026-12-09"))).toBeUndefined();
    expect(fix(page("Wibble", "2026-01-01"))).toBeUndefined();
    expect(fix(page("Ricochet III", "2025-12-05"))).toBeDefined();
    expect(fix(page("Ricochet III", "2025-12-05"))).toBeUndefined();
    expect(patchCorrections(undefined, "1.0.0")).toBeUndefined();
  });

  it("prints the correction right after the excerpt it belongs to", () => {
    const hit = (title: string, edited: string, text: string): WikiHit => ({ title, url: `https://www.poe2wiki.net/wiki/${title}`, heading: "", text, snippet: text, score: 1, coverage: 1, titled: false, revisionTimestamp: `${edited}T10:00:00Z`, license: "x", attribution: "y" });
    const fix = patchCorrections(notes, "1.0.0b")!;
    const ctx = buildWikiContext([hit("Ricochet III", "2025-12-05", "Supports projectile skills."), hit("Armour", "2026-12-09", "Armour reduces damage.")], 5000, fix);
    expect(ctx.text).toMatch(/\[Ricochet III\].*\nSupports projectile skills\.\nPatch notes about "Ricochet III".*Disabled the Ricochet III Support Gem\.\n\n\[Armour\]/s);
    expect(buildWikiContext([hit("Armour", "2026-12-09", "x")], 5000, fix).text).not.toContain("Patch notes");
  });
});

describe("sources", () => {
  it("links 'Patch notes 1.0.0' to the wiki's version page", () => {
    expect(splitSources("**Yes.**\n\nSources: Patch notes 1.0.0; Gas Arrow").sources).toEqual([
      { title: "Patch notes 1.0.0", url: "https://www.poe2wiki.net/wiki/Version_1.0.0" },
      { title: "Gas Arrow", url: "https://www.poe2wiki.net/wiki/Gas_Arrow" },
    ]);
    expect(splitSources("x\n\nSources: Patch notes 0.5.5h").sources[0]!.url).toBe("https://www.poe2wiki.net/wiki/Version_0.5.5h");
  });
});

describe("the latest hotfix or patch is answered by recency, not keywords", () => {
  it("recognises the phrasing, and leaves topics and named versions to the search", () => {
    for (const q of ["what did the latest hotfix change?", "newest patch notes", "what changed in the last patch", "what's in the most recent update"]) expect(latestKind(q), q).toBeDefined();
    expect(latestKind("what did the latest hotfix change?")).toBe("hotfix");
    expect(latestKind("what changed in the last update")).toBe("patch");
    for (const q of ["was gas arrow nerfed in the latest patch", "what did hotfix 3 change", "latest hotfix in 1.0.0", "how does stun work"]) expect(latestKind(q), q).toBeUndefined();
  });

  it("gives the newest dated hotfix notes with version and date, and says how many the newest page has", () => {
    const text = patchNotesContext(notes, "what did the latest hotfix change?")!;
    expect(text).toMatch(/^Newest patch notes page: 1\.0\.0, 2026-12-11, \d+ hotfix sections?\./);
    expect(text).toMatch(/\[Patch notes 1\.0\.0, 2026-12-13 > Hotfixes > Hotfix \d+\]/);
    expect(text).not.toMatch(/Patch notes 0\./);
  });

  it("gives the newest version's summary for the latest patch", () => {
    expect(patchNotesContext(notes, "what changed in the latest patch")).toMatch(/^Newest patch notes page: 1\.0\.0, 2026-12-11\.\n\nPatch notes 1\.0\.0, released 2026-12-11/);
  });

  it("is the same through search_patch_notes", () => {
    expect(runPatchNotesTool(notes, { query: "latest hotfix" })).toContain("The newest hotfix notes are those of 1.0.0, 2026-12-13");
    expect(runPatchNotesTool(notes, { query: "latest hotfix", from: "0.2.0" })).not.toContain("The newest hotfix notes");
  });

  const real = "data/patch-notes.json";
  // The notes file grows (1.0.1 had no hotfixes on 2026-12-23 and two a day later), so this only checks that the newest hotfix is from 1.0.0c or later.
  it.skipIf(!existsSync(real))("on the real notes, finds a 1.0 hotfix, not 0.5.5 Hotfix 4", () => {
    const all = new PatchNotes(JSON.parse(readFileSync(real, "utf8")));
    if (!all.version("1.0.1")) return;
    const text = latestNotesText(all, "what did the latest hotfix change?")!;
    expect(text).toContain("Newest patch notes page: 1.0.1, 2026-12-23");
    expect(text).toMatch(/newest hotfix notes are those of 1\.0\.(0c|[1-9])/i);
    expect(text).not.toContain("Patch notes 0.5.5");
  });
});
