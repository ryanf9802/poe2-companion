import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PatchNotes } from "../engine/patchnotes/notes";
import type { PatchNotesFile } from "../engine/patchnotes/types";
import { exactVersion } from "../engine/patchnotes/update";
import { currentPatch, patchFromNotes, patchOf } from "./patch";

const version = (v: string, date?: string) => ({ version: v, title: `Version ${v}`, url: `https://www.poe2wiki.net/wiki/Version_${v}`, ...(date ? { date } : {}), revisionTimestamp: "2026-12-15T00:00:00Z", sections: [] });
const notes = (...versions: ReturnType<typeof version>[]) => new PatchNotes({ schema: 1, builtAt: "x", source: "x", license: { name: "x", url: "x" }, versions } as unknown as PatchNotesFile);
const noWiki = { query: async () => ({}) };

describe("the release date of the current patch", () => {
  it("is found for the game data's own version, 1.0.0.4.3 (five parts), as for 1.0.0.4 and 1.0.0b", () => {
    for (const v of ["1.0.0", "1.0.0b", "1.0.0.4", "1.0.0.4.3"]) expect(patchOf(v), v).toBe("1.0.0");
    expect(patchOf("nonsense")).toBeUndefined();
    expect(exactVersion("1.0.0.4.3")).toBe("1.0.0");
    expect(exactVersion("1.0.0b")).toBe("1.0.0b");
    expect(patchFromNotes(notes(version("1.0.0", "2026-12-11")), "1.0.0.4.3")).toMatchObject({ version: "1.0.0", date: "2026-12-11" });
  });

  it("comes from the patch notes' entry for the major patch, for any hotfix of it", () => {
    const n = notes(version("0.5.5h", "2026-11-17"), version("1.0.0", "2026-12-11"));
    expect(patchFromNotes(n, "1.0.0.4")).toEqual({ version: "1.0.0", date: "2026-12-11", source: "patch notes" });
    expect(patchFromNotes(n, "1.0.0b")).toMatchObject({ date: "2026-12-11" });
  });

  it("falls back to the earliest dated hotfix when the major entry has no date, and to nothing when none has", () => {
    expect(patchFromNotes(notes(version("1.0.0b", "2026-12-14"), version("1.0.0c", "2026-12-13"), version("1.0.0")), "1.0.0")).toMatchObject({ date: "2026-12-13" });
    expect(patchFromNotes(notes(version("1.0.0")), "1.0.0")).toBeUndefined();
    expect(patchFromNotes(notes(version("0.5.5h", "2026-11-17")), "1.0.0")).toBeUndefined();
    expect(patchFromNotes(undefined, "1.0.0")).toBeUndefined();
  });

  it("does not take another patch for it (1.0.1 is not 1.0.0b)", () => {
    expect(patchFromNotes(notes(version("1.0.10", "2027-01-01"), version("1.0.1", "2027-02-02")), "1.0.1")).toMatchObject({ date: "2027-02-02" });
  });

  it("is asked before the wiki: the wiki is not queried when the notes have it, and is the fallback when they don't", async () => {
    let asked = 0;
    const wiki = { query: async () => (asked++, { cargoquery: [{ title: { version: "1.0.0", "release date": "2026-12-12 00:00:00" } }] }) };
    expect(await currentPatch(wiki, "1.0.0.4", notes(version("1.0.0", "2026-12-11")))).toEqual({ version: "1.0.0", date: "2026-12-11", source: "patch notes" });
    expect(asked).toBe(0);
    expect(await currentPatch(wiki, "1.0.0.4", notes(version("0.5.5h", "2026-11-17")))).toEqual({ version: "1.0.0", date: "2026-12-12", source: "wiki" });
    expect(await currentPatch(noWiki, "1.0.0.4", notes(version("0.5.5h")))).toEqual({ version: "1.0.0" });
  });

  const real = "data/patch-notes.json";
  it.skipIf(!existsSync(real))("with the real data/patch-notes.json, patch 1.0.0 has its date (the wiki's versions table lacks it)", async () => {
    const file = JSON.parse(readFileSync(real, "utf8")) as PatchNotesFile;
    const n = new PatchNotes(file);
    const info = patchFromNotes(n, "1.0.0.4");
    expect(info).toMatchObject({ version: "1.0.0", source: "patch notes" });
    expect(info?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await currentPatch(noWiki, "1.0.0.4", n)).toEqual(info);
  });
});
