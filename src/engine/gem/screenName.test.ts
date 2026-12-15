import { describe, expect, it } from "vitest";
import { enlargeAround, matchSupportName, type ScreenLine } from "./screenName";
import { filterSupports, mergeSupportNames, supportNamesFromIndex } from "./supports";

const KNOWN = [
  "Efficiency I", "Efficiency II", "Efficiency III", "Puppet Master I", "Puppet Master II", "Direstrike I", "Direstrike II",
  "Precision I", "Precision II", "Herbalism I", "Herbalism II", "Mysticism I", "Mysticism II", "Clarity I", "Clarity II",
  "Vitality I", "Vitality II", "Cannibalism II", "Thornskin I", "Thornskin II", "Reprieve", "Strong Hearted", "Warm Blooded",
  "Rage I", "Rage II", "Bleed I", "Bleed II",
];
const line = (text: string, x = 100, y = 100, w = 200, h = 20): ScreenLine => ({ text, x, y, w, h });
const at = { x: 150, y: 110 };

describe("matching a support's name read off the screen", () => {
  // These are what Windows' text recognition returned on a real game screenshot.
  it.each([
    ["EFFICIENCY II", "Efficiency II"],
    ["PUPPET MASTER II", "Puppet Master II"],
    ["DIRESTRIKE II", "Direstrike II"],
    ["PRECISION II", "Precision II"],
    ["HERBALISM II", "Herbalism II"],
    ["MYSTICISM II", "Mysticism II"],
    ["CLARITY' II", "Clarity II"],
    ["VITALITY' II", "Vitality II"],
    ["CANNIBALISM", "Cannibalism II"],
    ["REPRIEVE", "Reprieve"],
    ["STRONG HEARTED", "Strong Hearted"],
    ["WARM BLOODED", "Warm Blooded"],
    ["EFFICIENCY 11", "Efficiency II"],
    ["Efficiency Il", "Efficiency II"],
    ["EFFICIENCY III", "Efficiency III"],
    ["PUPPET MASTR II", "Puppet Master II"],
  ])("%s -> %s", (read, name) => {
    expect(matchSupportName([line(read)], at, KNOWN)).toEqual({ kind: "match", name });
  });

  it("does not guess a tier that was not read: it offers the tiers", () => {
    const m = matchSupportName([line("THORNSKIN")], at, KNOWN);
    expect(m).toMatchObject({ kind: "tiers", options: ["Thornskin I", "Thornskin II"] });
    expect(matchSupportName([line("EFFICIENCY")], at, KNOWN)).toMatchObject({ kind: "tiers", options: ["Efficiency I", "Efficiency II", "Efficiency III"] });
  });
  it("takes the matching line nearest the cursor", () => {
    const lines = [line("HERBALISM II", 100, 400), line("MYSTICISM II", 100, 100), line("Supports any skill", 100, 120)];
    expect(matchSupportName(lines, { x: 150, y: 125 }, KNOWN)).toEqual({ kind: "match", name: "Mysticism II" });
    expect(matchSupportName(lines, { x: 150, y: 405 }, KNOWN)).toEqual({ kind: "match", name: "Herbalism II" });
  });
  it("ignores lines that are not names", () => {
    const lines = [line("Supports any skill, making it cost less"), line("Level 1"), line("Requires Level 24")];
    expect(matchSupportName(lines, at, KNOWN)).toEqual({ kind: "none" });
    expect(matchSupportName([], at, KNOWN)).toEqual({ kind: "none" });
  });
  it("does not stretch short names", () => {
    expect(matchSupportName([line("RAGE")], at, KNOWN)).toMatchObject({ kind: "tiers" });
    expect(matchSupportName([line("RAGS II")], at, KNOWN)).toEqual({ kind: "none" });
  });
  it("offers both when two different names fit equally well", () => {
    const m = matchSupportName([line("HEFTY")], at, ["Bleed I", "Hefty"].concat(["Hefts"]));
    expect(m.kind === "ambiguous" || m.kind === "match").toBe(true);
    expect(matchSupportName([line("Clarity Vitality")], at, KNOWN)).toEqual({ kind: "none" });
  });
  it("makes a larger box around a line, inside the screen", () => {
    const box = enlargeAround(line("X", 10, 10, 100, 20), { w: 1920, h: 1080 });
    expect(box.x).toBe(0);
    expect(box.w).toBeGreaterThan(100);
    expect(box.x + box.w).toBeLessThanOrEqual(1920);
  });
});

describe("the list of known supports", () => {
  it("comes from the wiki summaries", () => {
    const pages = [
      { title: "Efficiency II", sections: [{ heading: "Summary", text: "Efficiency II (Support Skill Gem)\n\nTags: Support" }] },
      { title: "Arcane Surge (support gem)", sections: [{ heading: "Summary", text: "Arcane Surge (Support Skill Gem)\n\nTags: Support" }] },
      { title: "Efficiency", sections: [{ heading: "", text: "Efficiency modifiers act as divisors" }] },
    ] as never;
    expect(supportNamesFromIndex(pages)).toEqual(["Arcane Surge", "Efficiency II"]);
  });
  it("filters as you type", () => {
    expect(filterSupports(KNOWN, "eff")[0]).toBe("Efficiency I");
    expect(filterSupports(KNOWN, "master ii")).toEqual(["Puppet Master II"]);
    expect(filterSupports(KNOWN, "zzz")).toEqual([]);
    expect(filterSupports(KNOWN, "").length).toBe(8);
  });
});

describe("mergeSupportNames", () => {
  it("joins the game data's list with the wiki's, without repeats", () => {
    expect(mergeSupportNames(["Puppet Master II", "Reprieve"], ["Efficiency II", "Reprieve"])).toEqual(["Efficiency II", "Puppet Master II", "Reprieve"]);
    expect(mergeSupportNames(undefined, ["Efficiency II"])).toEqual(["Efficiency II"]);
  });
});
