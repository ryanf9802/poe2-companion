import { describe, expect, it } from "vitest";
import fixture from "../testdata/patch-notes-pages.json";
import { WikiClient } from "../wiki/fetch";
import { buildPatchNotes } from "./build";
import { PatchNotes } from "./notes";
import { parsePatchNotesPage } from "./parse";
import type { PatchNotesFile } from "./types";
import { checkForNotes, exactVersion, lacksNotesFor } from "./update";

// Real excerpts of the official notes on poe2wiki.net (see the fixture's _note for attribution).
const pages = fixture.pages as Record<string, { timestamp: string; wikitext: string }>;

function file(only?: string[]): PatchNotesFile {
  const versions = Object.entries(pages)
    .filter(([t]) => !only || only.includes(t))
    .map(([t, p]) => parsePatchNotesPage(t, p.timestamp, p.wikitext)!)
    .filter(Boolean);
  return { schema: 1, builtAt: "2026-12-15T00:00:00Z", source: "test", license: { name: "CC BY-NC-SA 3.0", url: "" }, versions };
}
const notes = new PatchNotes(file());
const v100 = notes.version("1.0.0")!;
const entriesOf = (path: string) => v100.sections.find((s) => s.path === path)?.entries ?? [];

describe("splitting a version page", () => {
  it("reads the version box, the publication date and the neighbours", () => {
    expect(v100).toMatchObject({ version: "1.0.0", date: "2026-12-11", published: "2026-12-08", before: "0.5.5h", after: "1.0.0b", url: "https://www.poe2wiki.net/wiki/Version_1.0.0" });
    expect(notes.version("0.2.0")?.before).toBe("0.1.1g");
    expect(notes.version("0.5.5h")?.published).toBeUndefined();
  });

  it("makes one entry per change and keeps the section path", () => {
    const bow = entriesOf("Skill Changes > Bow Skill Changes");
    expect(bow).toHaveLength(5);
    expect(bow[1]).toMatch(/^Gas Arrow: Gas Cloud now applies a Necrotic Poison\. The Explosion now deals 307-876%/);
    expect(bow.every((e) => !e.includes("[["))).toBe(true);
  });

  it("keeps sub-bullets with their parent change and bold lines as headings", () => {
    const unique = entriesOf("Updated Patch Notes > Updates for 10th December > Unique Items");
    const redblade = unique.find((e) => e.includes("Redblade Banner"))!;
    expect(redblade).toContain("\n- Now grants Redblade Ferocity");
    expect(redblade).toContain("\n- Now has 20-30% increased block chance (previously 10-15%).");
    expect(unique.some((e) => e.startsWith("New Unique item: Echo of Kalandra"))).toBe(true);
  });

  it("dates hotfix sections from their citations and drops the boilerplate", () => {
    const hotfixes = v100.sections.filter((s) => s.path.startsWith("Hotfixes"));
    expect(hotfixes.map((s) => [s.path, s.date])).toEqual([
      ["Hotfixes > Hotfix 7", "2026-12-12"],
      ["Hotfixes > Hotfix 8", "2026-12-13"],
    ]);
    const all = v100.sections.flatMap((s) => s.entries).join("\n");
    expect(all).not.toMatch(/These are the (official )?patch notes|The following hotfixes were deployed/);
    expect(notes.version("0.5.5h")!.sections.map((s) => s.path)).toEqual(["", "Hotfixes > Restart"]);
  });

  it("splits a very long change at its sub-bullets", () => {
    const long = `{{version\n| patch = 9.9.9\n| patchdate = December 1, 2026\n}}\n==Patch notes==\n===Skills===\n*Big rework\n${Array.from({ length: 12 }, (_, i) => `**Part ${i} now deals ${"lots of extra damage ".repeat(8)}`).join("\n")}\n`;
    const v = parsePatchNotesPage("Version 9.9.9", "2026-12-01T00:00:00Z", long)!;
    const entries = v.sections[0]!.entries;
    expect(entries.length).toBe(12);
    expect(entries.every((e) => e.startsWith("Big rework: Part") && e.length < 400)).toBe(true);
  });

  it("ignores other pages", () => {
    expect(parsePatchNotesPage("Version history", "x", "text")).toBeUndefined();
    expect(parsePatchNotesPage("Version 1.0.0", "x", "#REDIRECT [[Elsewhere]]")).toBeUndefined();
  });
});

describe("searching", () => {
  it("finds a change by keywords, newest first", () => {
    const hits = notes.search("was gas arrow nerfed");
    expect(hits[0]).toMatchObject({ version: "1.0.0", section: "Skill Changes > Bow Skill Changes" });
    expect(hits[0]!.text).toContain("307-876%");
    expect(hits.map((h) => h.version)).toEqual([...hits.map((h) => h.version)].sort().reverse());
    expect(hits.some((h) => h.version === "0.1.0b" && h.text.includes("reduced to 100%-312%"))).toBe(true);
  });

  it("limits by version", () => {
    expect(notes.search("gas arrow", { to: "0.2.0" }).every((h) => h.version <= "0.2.0")).toBe(true);
    expect(notes.search("gas arrow", { version: "0.3.0" }).map((h) => h.version)).toEqual(["0.3.0"]);
    expect(notes.search("interludes", { from: "1.0.0" }).map((h) => h.version)).toEqual(["1.0.0"]);
  });

  it("matches a tier exactly: Efficiency I is not Efficiency II", () => {
    expect(notes.history("Efficiency I").map((e) => e.version)).toEqual(["0.2.0"]);
    expect(notes.history("Efficiency II")).toEqual([]);
    expect(notes.history("Efficiency 1").map((e) => e.version)).toEqual(["0.2.0"]);
    expect(notes.history("Dismember I")).toHaveLength(1);
    expect(notes.search("Dismember II")[0]?.phrase ?? false).toBe(false);
  });

  it("matches apostrophes and plurals", () => {
    expect(notes.history("Ngamahus Fire")).toHaveLength(1);
    expect(notes.history("Ngamahu’s Fire")).toHaveLength(1);
    expect(notes.history("Interlude").map((e) => e.version)).toEqual(["0.3.0", "1.0.0"]);
    expect(notes.history("Banner").map((e) => e.version)).toContain("0.3.0");
    expect(notes.history("Ice Shots")).toHaveLength(1);
    expect(notes.history("Ice Shotgun")).toEqual([]);
  });

  it("gives a name's history oldest to newest, with the dates", () => {
    const h = notes.history("Gas Arrow");
    expect(h.map((e) => e.version)).toEqual(["0.1.0b", "0.2.0", "0.2.0", "0.3.0", "1.0.0"]);
    expect(h[0]).toMatchObject({ date: "2024-12-09" });
  });

  it("ranks bug fixes lower unless the question is about bugs", () => {
    const fixes = new PatchNotes({ ...file(), versions: [parsePatchNotesPage("Version 2.0.0", "t", `{{version\n| patch = 2.0.0\n| patchdate = January 2, 2027\n}}\n==Patch notes==\n===Skill Changes===\n*Frost Wall: now deals more damage.\n===Bug Fixes===\n*Fixed a bug where Frost Wall could not be placed.\n`)!] });
    expect(fixes.search("frost wall")[0]!.fix).toBe(false);
    expect(fixes.search("frost wall bug")[0]!.fix).toBe(true);
  });

  it("summarises a version by section with counts", () => {
    const [s] = notes.summary("1.0.0");
    expect(s!.groups.map((g) => [g.section, g.count])).toEqual([
      ["The Complete Six-Act Campaign", 1],
      ["Skill Changes", 5],
      ["Support Gem Changes", 3],
      ["Updated Patch Notes", 8],
      ["Hotfixes > Hotfix 7", 4],
      ["Hotfixes > Hotfix 8", 2],
    ]);
    expect(notes.summary("0.5").map((x) => x.version.version)).toEqual(["0.5.3", "0.5.5h"]);
    expect(notes.section("1.0.0", "bow skill")).toHaveLength(5);
  });
});

describe("coverage of the player's version", () => {
  it("says what is unknown for a hotfix with no page, and nothing when covered", () => {
    expect(notes.statusFor("1.0.0b")).toMatch(/No patch notes for the player's version 1\.0\.0b are available yet.*list 2 hotfixes, the last on 2026-12-13.*not known/);
    expect(notes.statusFor("1.0.0")).toBeUndefined();
    expect(notes.statusFor("1.0.0.4")).toBeUndefined();
    expect(notes.statusFor("0.5.5h")).toBeUndefined();
    expect(notes.statusFor("1.1.0")).toMatch(/No patch notes for the player's version 1\.1\.0 are available yet.*newest notes are for 1\.0\.0/);
    expect(notes.statusFor(undefined)).toBeUndefined();
  });
});

describe("entries that correct an older wiki page", () => {
  it("returns entries made public after the page was edited, about that same thing", () => {
    expect(notes.about("Ricochet III", { since: "2025-12-05" }).map((e) => e.text)).toEqual(["Disabled the Ricochet III Support Gem."]);
    expect(notes.about("Toughness", { since: "2025-10-10" })).toHaveLength(1);
    expect(notes.about("Toughness", { since: "2026-06-18" })).toEqual([]);
  });

  it("goes by publication, not release: a page edited after the notes came out already has them", () => {
    expect(notes.about("Gas Arrow", { since: "2026-12-09" })).toEqual([]);
    expect(notes.about("Gas Arrow", { since: "2026-12-07" })).toHaveLength(1);
  });

  it("is careful with common words", () => {
    // A word that turns up all over the notes is only about the page when the entry opens with it; a stem cousin ("Unleashed") never counts.
    const many = Array.from({ length: 20 }, (_, i) => `*Pathfinder ${i} now has more Spirit while Unleashed.`).join("\n");
    const busy = new PatchNotes({ ...file(), versions: [parsePatchNotesPage("Version 2.0.0", "t", `{{version\n| patch = 2.0.0\n| patchdate = January 2, 2027\n}}\n==Patch notes==\n===Changes===\n*Spirit: Now has a new limit.\n${many}\n`)!] });
    expect(busy.about("Spirit", { since: "2020-01-01" }).map((e) => e.text)).toEqual(["Spirit: Now has a new limit."]);
    expect(busy.about("Unleash", { since: "2020-01-01" })).toEqual([]);
    expect(busy.about("Gem", { since: "2020-01-01" })).toEqual([]);
  });
});

describe("updating", () => {
  /** A fake wiki serving page titles, revisions and wikitext. */
  function fake(wiki: Record<string, { ts: string; text: string }>) {
    const urls: URL[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      urls.push(url);
      const q = url.searchParams;
      let body: object = {};
      if (q.get("list") === "allpages") body = { query: { allpages: [...Object.keys(wiki).map((title) => ({ title })), { title: "Version history" }] } };
      else if (q.get("prop") === "revisions") {
        const content = q.get("rvprop")!.includes("content");
        body = {
          query: {
            pages: q
              .get("titles")!
              .split("|")
              .map((title) => (wiki[title] ? { title, revisions: [{ timestamp: wiki[title]!.ts, ...(content ? { slots: { main: { content: wiki[title]!.text } } } : {}) }] } : { title, missing: true })),
          },
        };
      }
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const client = new WikiClient({ userAgent: "test/1", fetchImpl, sleep: async () => undefined, now: () => 0 });
    return { client, urls };
  }
  const wiki = Object.fromEntries(Object.entries(pages).map(([t, p]) => [t, { ts: p.timestamp, text: p.wikitext }]));

  it("builds everything, then downloads only what changed", async () => {
    const first = fake(wiki);
    const built = await buildPatchNotes(first.client, undefined, { now: () => new Date("2026-12-15T00:00:00Z") });
    expect(built.file.versions.map((v) => v.version)).toEqual(["0.1.0b", "0.2.0", "0.3.0", "0.4.0", "0.5.3", "0.5.5h", "1.0.0"]);
    expect(built.stats).toMatchObject({ listed: 7, fetched: 7, reused: 0 });
    expect(first.urls.every((u) => u.searchParams.get("list") === "allpages" || u.searchParams.get("prop") === "revisions")).toBe(true);

    const edited = { ...wiki, "Version 1.0.0": { ts: "2026-12-16T00:00:00Z", text: wiki["Version 1.0.0"]!.text } };
    const second = fake(edited);
    const again = await buildPatchNotes(second.client, built.file);
    expect(again.stats).toMatchObject({ fetched: 1, reused: 6 });
  });

  it("looks for the player's own page and its major patch's page, only when the notes lack the version", async () => {
    const held = file();
    expect(exactVersion("1.0.0b")).toBe("1.0.0b");
    expect(exactVersion("1.0.0.4")).toBe("1.0.0");
    expect(lacksNotesFor(held, "1.0.0b")).toBe(true);
    expect(lacksNotesFor(held, "1.0.0")).toBe(false);

    const missing = fake(wiki);
    expect(await checkForNotes(missing.client, held, "1.0.0b")).toBeUndefined();
    const titles = missing.urls.map((u) => u.searchParams.get("titles"));
    expect(titles).toEqual(["Version 1.0.0b|Version 1.0.0"]);

    const now = fake({ ...wiki, "Version 1.0.0b": { ts: "2026-12-16T00:00:00Z", text: `{{version\n| before = 1.0.0\n| patch = 1.0.0b\n| patchdate = December 16, 2026\n}}\n==Patch notes==\n* Fixed a bug where Cyclone could not be used while moving.\n` } });
    const found = await checkForNotes(now.client, held, "1.0.0b");
    expect(found?.added).toEqual(["1.0.0b"]);
    expect(new PatchNotes(found!.file).statusFor("1.0.0b")).toBeUndefined();

    const idle = fake(wiki);
    expect(await checkForNotes(idle.client, held, "1.0.0")).toBeUndefined();
    expect(idle.urls).toHaveLength(0);
  });

  it("fails loudly for the caller to ignore when the wiki is unreachable", async () => {
    const client = new WikiClient({ userAgent: "t", fetchImpl: (async () => { throw new Error("offline"); }) as typeof fetch, sleep: async () => undefined, now: () => 0 });
    await expect(checkForNotes(client, file(), "1.0.0b")).rejects.toThrow("offline");
  });
});
