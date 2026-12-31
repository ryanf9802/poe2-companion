import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { characterText } from "../../answer/context";
import { createProfile } from "../profile";
import { decodeCode, looksLikeLink } from "./code";
import { readBuild, readItem, type PobBuild } from "./build";
import { chooseBuild, fits, staleReason, type FoundBuild } from "./select";
import { buildSummary, withBuild, type PassiveName } from "./summary";
import { parseXml } from "./xml";

// Real Path of Building for PoE2 builds (see THIRD_PARTY_NOTICES.md).
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}.xml`, import.meta.url), "utf8");
const huntress = fixture("huntress-ritualist");
const warrior = fixture("warrior-warbringer");

/** How PoB makes a share code (ImportTab.lua): zlib, then base64 with - and _. */
const code = (xml: string): string => deflateSync(xml).toString("base64").replace(/\+/g, "-").replace(/\//g, "_");

const passives: Record<number, PassiveName> = {
  1: { name: "Chaos Inoculation", kind: "keystone", area: "" },
  2: { name: "Behemoth", kind: "notable", area: "" },
  3: { name: "Jade Heritage", kind: "notable", area: "Warbringer" },
  4: { name: "Strength", kind: "small", area: "" },
};

describe("reading a PoB build", () => {
  it("reads class, level, skills with their supports and gear", () => {
    const b = readBuild(huntress)!;
    expect(b).toMatchObject({ className: "Huntress", ascendancy: "Ritualist", level: 100 });
    const main = b.skills.find((s) => s.main)!;
    expect(main.gems.filter((g) => !g.support)).toEqual([{ name: "Poisonburst Arrow", level: 20, support: false }]);
    expect(main.gems.filter((g) => g.support).map((g) => g.name)).toEqual(["Bursting Plague", "Nova Projectiles I", "Escalating Poison", "Tacati's Ire", "Arakaali's Lust"]);
    expect(b.gear.find((g) => g.slot === "Belt")!.item).toMatchObject({ rarity: "UNIQUE", title: "Headhunter", base: "Heavy Belt" });
    expect(b.jewels).toHaveLength(5);
    expect(b.nodes.length).toBeGreaterThan(100);
  });

  it("reads Windows line endings the same", () => {
    expect(readBuild(warrior.replace(/\r?\n/g, "\r\n"))).toEqual(readBuild(warrior.replace(/\r\n/g, "\n")));
  });

  it("refuses a file cut short anywhere, and other XML", () => {
    for (const end of [0, 10, 500, 5000, Math.floor(huntress.length / 2), huntress.trimEnd().length - 3]) expect(readBuild(huntress.slice(0, end))).toBeUndefined();
    expect(readBuild(`<PathOfBuilding><Build level="1"/></PathOfBuilding>`)).toBeUndefined();
    expect(parseXml(`<a b="&lt;x&gt;">y &amp; z</a>`)).toEqual({ elem: "a", attrib: { b: "<x>" }, children: ["y & z"] });
  });

  it("strips PoB's tags from modifiers and leaves out disabled ones", () => {
    const item = readItem("Rarity: RARE\nDoom Bite\nWarmonger Bow\nItem Level: 80\nImplicits: 1\n{enchant}{rune}Bonded: 1% x\n{desecrated}{range:0.5}+(1-3) to Level\n{disabled}not this\nCorrupted");
    expect(item).toEqual({ rarity: "RARE", title: "Doom Bite", base: "Warmonger Bow", mods: ["Bonded: 1% x", "+(1-3) to Level"] });
  });
});

describe("a pasted code", () => {
  it("decodes to the build's XML, with or without line breaks", () => {
    const c = code(warrior);
    expect(decodeCode(c)).toBe(warrior);
    expect(decodeCode(` ${c.slice(0, 80)}\n${c.slice(80)} `)).toBe(warrior);
  });

  it("is refused when it isn't one", () => {
    for (const bad of ["", "hello world", "https://pobb.in/abc", code(warrior).slice(0, 100)]) expect(decodeCode(bad)).toBeUndefined();
    expect(looksLikeLink("https://pobb.in/abc")).toBe(true);
    expect(looksLikeLink(code(warrior))).toBe(false);
  });
});

describe("choosing the build", () => {
  const found = (build: Partial<PobBuild>, savedAt: number, name = "x"): FoundBuild => ({ name, pasted: false, savedAt, build: { className: "Huntress", ascendancy: "Ritualist", level: 40, skills: [], gear: [], jewels: [], nodes: [], ...build } });

  it("matches class or ascendancy, and a level near the character's", () => {
    const b = found({}, 0).build;
    expect(fits(b, { className: "Ritualist", level: 40 })).toBe(true);
    expect(fits(b, { className: "Huntress", level: 50 })).toBe(true);
    expect(fits(b, { className: "Amazon", level: 40 })).toBe(false);
    // A plan well above the character, or an import long outgrown.
    expect(fits(b, { className: "Ritualist", level: 20 })).toBe(false);
    expect(fits(b, { className: "Ritualist", level: 70 })).toBe(false);
  });

  it("takes the most recently saved one that fits", () => {
    const list = [found({}, 1, "old"), found({}, 2, "new"), found({ className: "Witch", ascendancy: "Lich" }, 3, "other class"), found({ level: 95 }, 4, "plan")];
    expect(chooseBuild(list, { className: "Ritualist", level: 41 })!.name).toBe("new");
    expect(chooseBuild(list, { className: "Monk", level: 41 })).toBeUndefined();
    expect(chooseBuild(list, undefined)!.name).toBe("plan");
  });
});

describe("an out of date build", () => {
  const day = 86_400_000;
  const found = (level: number, savedAt: number): FoundBuild => ({ name: "x", pasted: false, savedAt, build: { className: "Witch", ascendancy: "Lich", level, skills: [], gear: [], jewels: [], nodes: [] } });

  it("is one well below the character's level, or saved days ago", () => {
    expect(staleReason(found(40, 0), { className: "Lich", level: 44 }, day)).toBeUndefined();
    expect(staleReason(found(40, 0), { className: "Lich", level: 45 }, day)).toBe("your character is level 45, this build level 40");
    expect(staleReason(found(40, 0), undefined, 3 * day)).toBeUndefined();
    expect(staleReason(found(40, 0), undefined, 4 * day)).toBe("it was saved 4 days ago");
  });
});

describe("what the model is told", () => {
  const now = 1_000 * 60 * 60 * 24;
  const summary = buildSummary({ name: "League/Sunder", pasted: false, savedAt: now - 2 * 3_600_000, build: { ...readBuild(warrior)!, nodes: [1, 2, 3, 4, 99] } }, (id) => passives[id], now);

  it("names the build and its age, then skills, gear and key passives", () => {
    expect(summary).toContain('From the PoB build "League/Sunder", saved 2 h ago.');
    expect(summary).toContain("Build class: Warrior / Warbringer, level 100");
    expect(summary).toContain("- Sunder (level 19) [main] supported by Fist of War II, Rapid Attacks II, Magnified Area II, Stun II, Syzygy");
    expect(summary).toContain("- Weapon: Gale Ram, Anvil Maul (rare): 40% increased Physical Damage");
    expect(summary).toContain("- Body Armour: The Brass Dome, Champion Cuirass (unique)\n");
    expect(summary).toContain("Ascendancy passives: Jade Heritage\nKeystones: Chaos Inoculation\nNotable passives: Behemoth");
  });

  it("goes into the character block after the player's own line and the logged character", () => {
    const profile = { ...createProfile("Nadoros", "Warbringer", 90), build: "Sunder warrior" };
    expect(withBuild(characterText(profile), summary)).toBe(`Build: Sunder warrior\nCharacter: Nadoros, level 90 Warbringer\n${summary}`);
    expect(withBuild(undefined, summary)).toBe(summary);
    expect(withBuild(undefined, undefined)).toBeUndefined();
  });

  it("stays small", () => {
    expect(summary.length).toBeLessThan(8_000);
  });
});
