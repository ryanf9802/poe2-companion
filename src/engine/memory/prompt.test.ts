import { describe, expect, it } from "vitest";
import { baselineFor } from "./baseline";
import { buildEntryFromText, importBuildText } from "./build";
import { memoryPrompt } from "./prompt";
import { setCharacter } from "./store";
import { emptyMemory, type MemoryFile } from "./types";
import { memoryView } from "./view";
import { CHAR, DAY, GEM_BLOODIED_BLADE, HOUR, MAGIC_RING, NOW, QUOTE, RARE_HELM, UNIQUE_BOOTS, RARE_VEST, save } from "./testing";

/** One character with a helmet saved `ago` before NOW, at `level`. */
function withHelmet(ago: number, level = 42): MemoryFile {
  return save(emptyMemory(), [{ section: "equipment", slot: "helmet", raw: RARE_HELM, source: "told", quote: QUOTE }], {
    now: NOW - ago,
    character: { ...CHAR, level },
  });
}
const prompt = (file: MemoryFile, over = {}) => memoryPrompt(file, { now: NOW, characterName: "Bob", ...over });

describe("memoryPrompt", () => {
  it("is empty when nothing is remembered", () => {
    expect(memoryPrompt(emptyMemory(), { now: NOW })).toBe("");
    expect(prompt(setCharacter(emptyMemory(), CHAR))).toBe("");
  });

  it("gives a recent item in full with when and level", () => {
    const p = prompt(withHelmet(2 * HOUR));
    expect(p).toContain("Bob (Duelist, level 42)");
    expect(p).toContain("Helmet: Doom Crown Gallant Helm");
    expect(p).toContain("Armour: 169");
    expect(p).toContain("(told 2 hours ago at level 42)");
    expect(p).not.toMatch(/check before relying|something is on file/);
  });

  it("gives an aging item as last seen, to be checked", () => {
    const p = prompt(withHelmet(3 * DAY, 40), { level: 44 });
    expect(p).toContain("Doom Crown");
    expect(p).toMatch(/last seen: told 3 days ago at level 40, now level 44; check before relying on it/);
  });

  it("withholds an old item: only the place and age, nothing from it", () => {
    const file = withHelmet(12 * DAY);
    const p = prompt(file);
    expect(p).toContain("- Helmet: something is on file from 12 days ago, too old to use");
    const raw = file.characters.Bob!.entries["equipment:helmet"]!.value;
    for (const line of raw.split("\n").filter((l) => l.trim() && !/^-+$/.test(l))) expect(p).not.toContain(line.trim());
    for (const word of ["Doom", "Crown", "Gallant", "169", "153", "Armour", "Evasion", "Rare", "Quality", "told", "shown", "62", "61"]) {
      expect(p, word).not.toContain(word);
    }
    expect(p).not.toContain(QUOTE);
  });

  it("withholds an item that has become old through levels alone", () => {
    const p = prompt(withHelmet(HOUR, 30), { level: 50 });
    expect(p).toContain("too old to use");
    expect(p).not.toContain("Doom");
  });

  it("withholds an old skill's name, supports and gem text", () => {
    const f = save(
      emptyMemory(),
      [{ section: "skills", name: "Sword Slash", weaponSet: 2, supports: ["Added Fire Damage"], source: "told", quote: QUOTE }],
      { now: NOW - 20 * DAY },
    );
    const p = prompt(f);
    expect(p).toContain("- Skill (weapon set 2): something is on file from 20 days ago, too old to use");
    for (const w of ["Sword", "Slash", "Added", "Fire"]) expect(p).not.toContain(w);
  });

  it("withholds an old copied gem completely", () => {
    const f = save(
      emptyMemory(),
      [{ section: "skills", raw: GEM_BLOODIED_BLADE, name: "Bloodied Blade", source: "shown", quote: QUOTE, supports: ["Efficiency II"] }],
      { now: NOW - 9 * DAY },
    );
    const p = prompt(f);
    expect(p).not.toMatch(/Bloodied|Blade|Efficiency|Sword|Bleed|Mana|Level/);
  });

  it("shows each tier side by side", () => {
    let f = withHelmet(HOUR);
    f = save(f, [{ section: "equipment", slot: "boots", raw: UNIQUE_BOOTS, source: "told", quote: QUOTE }], { now: NOW - 3 * DAY });
    f = save(f, [{ section: "equipment", slot: "bodyArmour", raw: RARE_VEST, source: "told", quote: QUOTE }], { now: NOW - 30 * DAY });
    const lines = prompt(f).split("\n");
    expect(lines.find((l) => l.startsWith("- Helmet"))).toContain("Doom Crown");
    expect(lines.find((l) => l.startsWith("- Boots"))).toContain("check before relying on it");
    expect(lines.find((l) => l.startsWith("- Body armour"))).toBe("- Body armour: something is on file from 30 days ago, too old to use");
  });

  it("always uses build, passives and goals, with their date, and says after 30 days they may have changed", () => {
    const told = (key: string, section: string, value: string, now: number) =>
      save(emptyMemory(), [{ section, key, value, source: "told", quote: QUOTE } as never], { now });
    const fresh = prompt(told("archetype", "build", "armour evasion duelist", NOW - 5 * DAY));
    expect(fresh).toContain("Archetype: armour evasion duelist (told 5 days ago at level 42)");
    expect(fresh).not.toContain("may have changed");
    const stale = prompt(told("keystones", "passives", "Iron Reflexes", NOW - 40 * DAY));
    expect(stale).toContain("Keystones: Iron Reflexes (told 40 days ago at level 42; may have changed)");
    expect(prompt(told("budget", "goals", "5 divines", NOW - HOUR))).toContain("Budget: 5 divines");
  });

  it("lists companion preferences without dates", () => {
    const f = save(emptyMemory(), [{ section: "preferences", key: "playMode", value: "solo self-found", source: "told", quote: QUOTE }]);
    expect(memoryPrompt(f, { now: NOW })).toContain("Companion:\n- Trade or solo: solo self-found");
  });

  it("uses the unassigned bucket when no character is known, and never other characters", () => {
    const f = save(emptyMemory(), [{ section: "build", key: "archetype", value: "Witch", source: "told", quote: QUOTE }], { character: undefined });
    expect(memoryPrompt(f, { now: NOW })).toContain("Character: not known yet");
    expect(memoryPrompt(withHelmet(HOUR), { now: NOW })).toBe("");
    expect(memoryPrompt(withHelmet(HOUR), { now: NOW, characterName: "Amy" })).toBe("");
  });

  it("never includes the quote", () => {
    expect(prompt(withHelmet(HOUR))).not.toContain(QUOTE);
  });

  it("stays compact for a full set of gear", () => {
    expect(prompt(withHelmet(HOUR)).length).toBeLessThan(900);
  });
});

describe("baselineFor", () => {
  it("gives the recent item for a slot or class, with label and age", () => {
    const f = withHelmet(2 * HOUR);
    const b = baselineFor(f, { itemClass: "Helmets" }, { now: NOW, characterName: "Bob" });
    expect(b).toMatchObject([{ slot: "helmet", label: "Helmet", age: "told 2 hours ago at level 42" }]);
    expect(b[0]!.raw).toContain("Doom Crown");
    expect(baselineFor(f, { slot: "helmet" }, { now: NOW, characterName: "Bob" })).toHaveLength(1);
  });
  it("never gives aging or old items", () => {
    expect(baselineFor(withHelmet(3 * DAY), { slot: "helmet" }, { now: NOW, characterName: "Bob" })).toEqual([]);
    expect(baselineFor(withHelmet(12 * DAY), { slot: "helmet" }, { now: NOW, characterName: "Bob" })).toEqual([]);
    expect(baselineFor(withHelmet(HOUR, 30), { slot: "helmet" }, { now: NOW, characterName: "Bob", level: 40 })).toEqual([]);
  });
  it("gives every recent item of a class with several slots", () => {
    let f = save(emptyMemory(), [{ section: "equipment", slot: "ring1", raw: MAGIC_RING, source: "told", quote: QUOTE }]);
    f = save(f, [{ section: "equipment", slot: "ring2", raw: MAGIC_RING, source: "told", quote: QUOTE }], { now: NOW - 3 * DAY });
    expect(baselineFor(f, { itemClass: "Rings" }, { now: NOW, characterName: "Bob" }).map((b) => b.slot)).toEqual(["ring1"]);
  });
  it("gives nothing for an unknown class, character or slot", () => {
    const f = withHelmet(HOUR);
    expect(baselineFor(f, { itemClass: "Skill Gems" }, { now: NOW, characterName: "Bob" })).toEqual([]);
    expect(baselineFor(f, { slot: "helmet" }, { now: NOW, characterName: "Amy" })).toEqual([]);
    expect(baselineFor(f, {}, { now: NOW, characterName: "Bob" })).toEqual([]);
  });
});

describe("memoryView", () => {
  it("lists sections in order with label, line, age, tier and id", () => {
    let f = withHelmet(HOUR);
    f = save(f, [{ section: "equipment", slot: "boots", raw: UNIQUE_BOOTS, source: "told", quote: QUOTE }], { now: NOW - 10 * DAY });
    f = save(f, [{ section: "build", key: "archetype", value: "Evader", source: "told", quote: QUOTE }, { section: "preferences", key: "league", value: "Standard", source: "told", quote: QUOTE }], { now: NOW - 40 * DAY });
    const view = memoryView(f, { now: NOW, characterName: "Bob" });
    expect(view.companion.map((s) => s.title)).toEqual(["Preferences"]);
    expect(view.character).toMatchObject({ name: "Bob", className: "Duelist", level: 42 });
    expect(view.character.sections.map((s) => s.title)).toEqual(["Build", "Equipment"]);
    const [equipment] = view.character.sections.slice(1);
    expect(equipment!.entries.map((e) => [e.id, e.label, e.tier])).toEqual([
      ["equipment:helmet", "Helmet", "recent"],
      ["equipment:boots", "Boots", "old"],
    ]);
    expect(equipment!.entries[0]).toMatchObject({ owner: { scope: "character", name: "Bob" }, age: "told 1 hour ago at level 42" });
    expect(equipment!.entries[0]!.summary).toContain("Doom Crown");
    expect(equipment!.entries[0]!.summary).not.toContain("\n");
    const build = view.character.sections[0]!.entries[0]!;
    expect(build).toMatchObject({ mayHaveChanged: true });
    expect(build.tier).toBeUndefined();
    expect(view.characters).toEqual([{ name: "Bob", className: "Duelist", level: 42, entries: 3 }]);
  });
  it("shows the unassigned bucket when no character is chosen", () => {
    const f = save(emptyMemory(), [{ section: "build", key: "playstyle", value: "melee", source: "told", quote: QUOTE }], { character: undefined });
    const view = memoryView(f, { now: NOW });
    expect(view.character.name).toBeUndefined();
    expect(view.character.sections[0]!.entries[0]!.owner).toEqual({ scope: "unassigned" });
  });
  it("orders skills by name and equipment by slot", () => {
    const f = save(emptyMemory(), [
      { section: "equipment", slot: "boots", raw: UNIQUE_BOOTS, source: "told", quote: QUOTE },
      { section: "equipment", slot: "helmet", raw: RARE_HELM, source: "told", quote: QUOTE },
      { section: "skills", name: "Parry", source: "told", quote: QUOTE },
      { section: "skills", name: "Ancestral", source: "told", quote: QUOTE },
    ]);
    const sections = memoryView(f, { now: NOW, characterName: "Bob" }).character.sections;
    expect(sections.find((s) => s.section === "equipment")!.entries.map((e) => e.label)).toEqual(["Helmet", "Boots"]);
    expect(sections.find((s) => s.section === "skills")!.entries.map((e) => e.label)).toEqual(["Ancestral", "Parry"]);
  });
});

describe("old build text", () => {
  it("becomes an archetype entry with the supplied date, as the player's own words", () => {
    expect(buildEntryFromText("  Armour/evasion\nDuelist ", 123, 40)).toEqual({
      section: "build", key: "archetype", value: "Armour/evasion Duelist", learnedAt: 123, level: 40, source: "told", quote: "Armour/evasion Duelist",
    });
    expect(buildEntryFromText("   ", 1)).toBeUndefined();
    expect(buildEntryFromText("x".repeat(500), 1)).toBeUndefined();
  });
  it("moves into a character or the unassigned bucket without replacing a newer archetype", () => {
    const f = importBuildText(setCharacter(emptyMemory(), CHAR), "Evader", NOW - DAY, "Bob");
    expect(f.characters.Bob!.entries["build:archetype"]!.value).toBe("Evader");
    expect(importBuildText(f, "Other", NOW, "Bob")).toBe(f);
    expect(importBuildText(emptyMemory(), "Evader", 5).unassigned["build:archetype"]).toBeDefined();
    expect(importBuildText(emptyMemory(), "Evader", 5, "Nobody")).toEqual(emptyMemory());
  });
  it("is used by the prompt like any other", () => {
    const f = importBuildText(setCharacter(emptyMemory(), CHAR), "Armour evasion Duelist", NOW - 2 * DAY, "Bob");
    expect(prompt(f)).toContain("Archetype: Armour evasion Duelist (told 2 days ago)");
  });
});

describe("supports age on their own", () => {
  const skill = (supports: string[] | undefined) =>
    ({ section: "skills", name: "Sword Slash", source: "told", quote: QUOTE, ...(supports ? { supports } : {}) }) as const;
  const supportsLine = (f: MemoryFile, over = {}) => prompt(f, over).split("\n").find((l) => l.startsWith("- Sword Slash"))!;

  it("keeps the old stamp when the skill is saved again without supports", () => {
    let f = save(emptyMemory(), [skill(["Pierce"])], { now: NOW - 3 * DAY, character: { ...CHAR, level: 40 } });
    f = save(f, [skill(undefined)], { now: NOW - HOUR });
    const e = f.characters.Bob!.entries["skills:sword slash"]!;
    expect(e).toMatchObject({ learnedAt: NOW - HOUR, supports: ["Pierce"], supportsAt: { learnedAt: NOW - 3 * DAY, level: 40, source: "told" } });
    const line = supportsLine(f);
    expect(line).toContain("(told 1 hour ago at level 42)");
    expect(line).toMatch(/supports last seen: told 3 days ago at level 40.*check before relying on them: Pierce/);
  });
  it("gives a listed set the new stamp", () => {
    let f = save(emptyMemory(), [skill(["Pierce"])], { now: NOW - 3 * DAY });
    f = save(f, [skill(["Chain"])], { now: NOW - HOUR });
    expect(supportsLine(f)).toContain("; supports: Chain");
  });
  it("lists recent supports and withholds old ones without names", () => {
    let f = save(emptyMemory(), [skill(["Pierce"])], { now: NOW - 20 * DAY });
    f = save(f, [skill(undefined)], { now: NOW - HOUR });
    const line = supportsLine(f);
    expect(line).toContain("; supports on file are too old to use");
    expect(line).not.toContain("Pierce");
    expect(prompt(save(emptyMemory(), [skill(["Pierce"])], { now: NOW - HOUR }))).toContain("; supports: Pierce");
  });
  it("shows an old skill's supports not at all", () => {
    const p = prompt(save(emptyMemory(), [skill(["Pierce"])], { now: NOW - 20 * DAY }));
    expect(p).not.toMatch(/Pierce|supports/);
  });
  it("shows the supports age in the view only when it differs", () => {
    let f = save(emptyMemory(), [skill(["Pierce"])], { now: NOW - 3 * DAY });
    const entry = () => memoryView(f, { now: NOW, characterName: "Bob" }).character.sections[0]!.entries[0]!;
    expect(entry().supports).toBeUndefined();
    f = save(f, [skill(undefined)], { now: NOW - HOUR });
    expect(entry().supports).toEqual({ age: "told 3 days ago at level 42", tier: "aging" });
    expect(entry().summary).toContain("Pierce");
  });
});

describe("age is renewed only by a save", () => {
  it("building the prompt, view and baseline changes nothing", () => {
    let f = withHelmet(HOUR);
    f = save(f, [{ section: "skills", name: "Sword Slash", source: "told", quote: QUOTE, supports: ["Pierce"] }, { section: "build", key: "archetype", value: "Evader", source: "told", quote: QUOTE }], { now: NOW - 5 * DAY });
    const before = structuredClone(f);
    const later = NOW + 40 * DAY;
    memoryPrompt(f, { now: later, characterName: "Bob" });
    memoryView(f, { now: later, characterName: "Bob" });
    baselineFor(f, { slot: "helmet" }, { now: later, characterName: "Bob" });
    expect(f).toEqual(before);
    expect(prompt(f, { now: later })).toBe(memoryPrompt(f, { now: later, characterName: "Bob" }));
  });
  it("moving unassigned entries or updating a character keeps their dates", () => {
    const f = save(emptyMemory(), [{ section: "build", key: "archetype", value: "Evader", source: "told", quote: QUOTE }], { now: NOW - 9 * DAY, character: undefined });
    const g = setCharacter(setCharacter(f, CHAR), { ...CHAR, level: 60 });
    expect(g.characters.Bob!.entries["build:archetype"]!.learnedAt).toBe(NOW - 9 * DAY);
  });
});
