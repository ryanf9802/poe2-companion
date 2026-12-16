import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WikiLookup } from "../wiki/lookup";
import { tokenize, WikiSearch } from "../wiki/search";
import { WIKI_LICENSE, type WikiIndexFile, type WikiPage } from "../wiki/types";
import type { PatchNotesFile } from "../patchnotes/types";
import { applyRemovals, compareVersions, findRemovals, namesIn } from "./removed";
import type { GameTablesFile, Row } from "./tables";
import { GameTables } from "./tablesQuery";

// Gems, uniques and runes the game files still hold but the player can't get (decision 0022). Synthetic notes and pages stand in for the
// real ones; the last block checks the real built data when it is there.

const gem = (name: string, o: Row = {}): Row => ({ name, kind: "support", source: "gem", color: "red", attribute: "Strength", description: `${name} does a thing.`, ...o });

function tablesWith(skills: Row[], extra: Partial<GameTablesFile["tables"]> = {}): GameTablesFile {
  const empty = { areas: [], skills, keywords: [], augments: [], uniques: [], ascendancies: [], passives: [], emotions: [], classes: [], ...extra };
  return { schema: 3, gameVersion: "1.0.0.4.3", source: "test", builtAt: "2026-12-15", tables: empty, dropped: {} } as unknown as GameTablesFile;
}

const notesOf = (versions: Array<{ version: string; sections: Array<{ path: string; entries: string[] }> }>): PatchNotesFile =>
  ({ schema: 1, builtAt: "x", source: "x", license: { name: "x", url: "x" }, versions: versions.map((v) => ({ title: `Version ${v.version}`, url: "x", revisionTimestamp: "x", ...v })) }) as unknown as PatchNotesFile;

const page = (title: string, summary: string, history = ""): WikiPage => ({
  title,
  url: `https://www.poe2wiki.net/wiki/${title.replace(/ /g, "_")}`,
  revisionTimestamp: "2026-12-14T00:00:00Z",
  license: WIKI_LICENSE.name,
  attribution: "test",
  sections: [{ heading: "Summary", text: summary }, ...(history ? [{ heading: "Version history", text: history }] : [])],
});
const wikiOf = (...pages: WikiPage[]): WikiIndexFile => ({ schema: 1, builtAt: "x", source: "x", license: WIKI_LICENSE, pages });

const names = (file: GameTablesFile, table: "skills" | "uniques" | "augments" = "skills"): string[] => file.tables[table].filter((r) => r.removed).map((r) => String(r.name));

describe("reading the names in a notes line", () => {
  it("expands a list of tiers", () => {
    expect(namesIn("Bleed I, II, III, and IV")).toEqual(["Bleed I", "Bleed II", "Bleed III", "Bleed IV"]);
    expect(namesIn("Armour Break I, II, III")).toEqual(["Armour Break I", "Armour Break II", "Armour Break III"]);
    expect(namesIn("Upwelling I and II")).toEqual(["Upwelling I", "Upwelling II"]);
    expect(namesIn("Reinforced Totems I and II")).toEqual(["Reinforced Totems I", "Reinforced Totems II"]);
  });
  it("keeps a list of whole names as it is", () => {
    expect(namesIn("Blood in the Eyes, Discombobulate, Unsteady Tempo")).toEqual(["Blood in the Eyes", "Discombobulate", "Unsteady Tempo"]);
  });
  it("orders versions with their hotfix letters", () => {
    expect(compareVersions("0.5.5h", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("0.3.0b", "0.3.0")).toBeGreaterThan(0);
  });
});

describe("what the patch notes remove", () => {
  const notes = notesOf([
    {
      version: "1.0.0",
      sections: [
        {
          path: "Support Gem Changes",
          entries: [
            "Bleed I, II, III, and IV: Can no longer be obtained.",
            "Armour Break I, II, III: Can no longer be obtained. Existing gems now grant the same benefit as Break Endurance.",
            "Branching Fissures: Can no longer be obtained.",
            "Inexorable Critical I: Can no longer be obtained.",
            "Break Endurance: Has been re-enabled. It now grants a thing.",
            "Fire Penetration: Can no longer be obtained, existing items have been converted into the new Elemental Penetration Support.",
            "Fire Penetration II: Can no longer be obtained.",
            "Blind I: Has been renamed to Surprise Attack, and now grants a thing.",
          ],
        },
        { path: "Skill Changes > Spirit Skill Changes", entries: ["Convalescence: No longer available on the Witch page of the Spirit gemcutting menu."] },
        { path: "Item Changes", entries: ["Runes no longer drop past level 52."] },
      ],
    },
  ]);
  const file = tablesWith([
    gem("Bleed I"),
    gem("Bleed II"),
    gem("Bleed III"),
    gem("Bleed IV"),
    gem("Armour Break"),
    gem("Armour Break II"),
    gem("Armour Break III"),
    gem("Break Endurance"),
    gem("Branching Fissures I"),
    gem("Branching Fissures II"),
    gem("Inexorable Critical"),
    gem("Inexorable Critical II"),
    gem("Fire Penetration II"),
    gem("Elemental Penetration"),
    gem("Surprise Attack"),
    gem("Convalescence", { kind: "spirit" }),
    gem("Sandblast", { kind: "skill", recommendedSupports: ["Bleed III", "Brutality II"] }),
    gem("Brutality II"),
    gem("Incision", { source: "item" }),
  ]);
  const report = applyRemovals(file, notes);

  it("flags every tier of a list, with the version and the line", () => {
    const bleed = file.tables.skills.find((r) => r.name === "Bleed III")!;
    expect(bleed.removed).toBe("1.0.0");
    expect(bleed.removedNote).toContain("Bleed I, II, III, and IV: Can no longer be obtained");
    expect(["Bleed I", "Bleed II", "Bleed IV"].every((n) => names(file).includes(n))).toBe(true);
  });
  it("reads a first tier that has no numeral in its row name (Armour Break I is the row Armour Break)", () => {
    expect(names(file)).toEqual(expect.arrayContaining(["Armour Break", "Armour Break II", "Armour Break III"]));
    expect(names(file)).toContain("Inexorable Critical");
    expect(names(file)).not.toContain("Inexorable Critical II");
  });
  it("lets the latest event win: Break Endurance was re-enabled", () => {
    expect(names(file)).not.toContain("Break Endurance");
  });
  it("covers a grouped name with no numeral only where each tier's own wiki page confirms it", () => {
    expect(names(file)).not.toContain("Branching Fissures I");
    expect(report.ambiguous.map((a) => a.name)).toEqual(expect.arrayContaining(["Branching Fissures I", "Branching Fissures II"]));
    const wiki = wikiOf(
      page("Branching Fissures I", "Branching Fissures I (Support Skill Gem)", "- (1.0.0) Can no longer be obtained."),
      page("Branching Fissures II", "Branching Fissures II (Support Skill Gem)", "- (1.0.0) Can no longer be obtained."),
    );
    applyRemovals(file, notes, wiki);
    expect(names(file)).toEqual(expect.arrayContaining(["Branching Fissures I", "Branching Fissures II"]));
    expect(names(file)).toContain("Fire Penetration II");
    expect(names(file)).not.toContain("Elemental Penetration");
    applyRemovals(file, notes);
  });
  it("doesn't flag a gem that was only renamed", () => {
    expect(names(file)).not.toContain("Surprise Attack");
    expect(report.renames.find((r) => r.from === "Blind I")).toMatchObject({ to: "Surprise Attack", toInTables: true, fromInTables: false });
  });
  it("doesn't flag partial lines", () => {
    expect(names(file)).not.toContain("Convalescence");
    expect(names(file)).not.toContain("Brutality II");
    expect(names(file)).not.toContain("Sandblast");
  });
  it("flags only the gem rows: a same-named item or passive is not the gem", () => {
    expect(file.tables.skills.find((r) => r.name === "Incision")!.removed).toBeUndefined();
  });
  it("counts the flagged rows per table", () => {
    expect(report.flagged.skills?.length).toBe(names(file).length);
  });
  it("is idempotent", () => {
    const before = names(file);
    applyRemovals(file, notes);
    expect(names(file)).toEqual(before);
  });
});

describe("a gem that only left the gemcutting menu, or is still obtained another way", () => {
  const engraved = "Skeletal Warrior can no longer be engraved in the Gemcutting menu, as it was only provided as a stop-gap. The Skeletal Warrior skill granted by some sceptres now allows you to summon additional skeletons.";
  const notes = notesOf([
    {
      version: "0.2.0",
      sections: [
        { path: "Skill Changes", entries: [engraved] },
        { path: "Support Changes", entries: ["Shock Siphon can no longer be engraved in the Gemcutting menu. Existing copies of this support will still function."] },
      ],
    },
    {
      version: "1.0.0",
      sections: [{ path: "Support Gem Changes", entries: ["Lineage One: Can no longer be obtained.", "Dropped Gem: Can no longer be obtained, but it is still dropped by a boss.", "Plain Gem: Can no longer be obtained."] }],
    },
  ]);
  const file = tablesWith([gem("Skeletal Warrior", { kind: "skill" }), gem("Shock Siphon"), gem("Lineage One", { lineage: true }), gem("Dropped Gem"), gem("Plain Gem"), gem("Granted Gem")]);
  const report = applyRemovals(file, notes, wikiOf(page("Granted Gem", "Granted Gem (Support Skill Gem)\nGranted Gem is a support gem. It is granted by equipping a Rattling Sceptre.", "- (1.0.0) Can no longer be obtained.")));
  it("doesn't flag an active skill for leaving the gemcutting menu (Skeletal Warrior is granted by sceptres)", () => {
    expect(names(file)).not.toContain("Skeletal Warrior");
    expect(report.ambiguous.find((a) => a.name === "Skeletal Warrior")?.why).toContain("can no longer be engraved");
  });
  it("lets 'engraved' count for a support", () => {
    expect(names(file)).toContain("Shock Siphon");
  });
  it("doesn't flag a row whose line or wiki overview says it is still obtained another way, and lists it as unclear", () => {
    expect(names(file)).not.toContain("Dropped Gem");
    expect(names(file)).not.toContain("Granted Gem");
    expect(report.ambiguous.map((a) => a.name)).toEqual(expect.arrayContaining(["Dropped Gem", "Granted Gem"]));
    expect(names(file)).toEqual(expect.arrayContaining(["Lineage One", "Plain Gem"]));
  });
});

describe("the latest event wins across versions and sources", () => {
  it("keeps a gem live that came back", () => {
    const notes = notesOf([
      { version: "0.3.0", sections: [{ path: "Support Changes", entries: ["Grim Feast: Can no longer be obtained."] }] },
      { version: "0.4.0", sections: [{ path: "Support Changes", entries: ["Grim Feast: Can once again be obtained."] }] },
    ]);
    const file = tablesWith([gem("Grim Feast")]);
    applyRemovals(file, notes);
    expect(names(file)).toEqual([]);
  });
  it("flags a gem removed after it came back", () => {
    const notes = notesOf([
      { version: "0.3.0", sections: [{ path: "Support Changes", entries: ["Rime: Can once again be obtained."] }] },
      { version: "1.0.0", sections: [{ path: "Support Changes", entries: ["Rime: Can no longer be obtained."] }] },
    ]);
    const file = tablesWith([gem("Rime")]);
    applyRemovals(file, notes);
    expect(names(file)).toEqual(["Rime"]);
  });
  it("uses the wiki's own version history as the second source, and its latest line too", () => {
    const file = tablesWith([gem("Ruthless"), gem("Break Endurance")]);
    const wiki = wikiOf(
      page("Ruthless", "Ruthless (Support Skill Gem)\nTags: Support", "- (0.3.0) Removed from the game.\n\n- (0.1.0) Introduced to the game."),
      page("Break Endurance", "Break Endurance (Support Skill Gem)", "- (1.0.0) Has been re-enabled.\n\n- (0.3.0) Removed from the game."),
    );
    applyRemovals(file, undefined, wiki);
    expect(names(file)).toEqual(["Ruthless"]);
    expect(file.tables.skills[0]!.removedNote).toContain("Wiki, Ruthless, Version history 0.3.0");
  });
  it("ignores a wiki page that is about a mechanic, not the gem (Incision the debuff)", () => {
    const file = tablesWith([gem("Incision")]);
    applyRemovals(file, undefined, wikiOf(page("Incision", "Incision is a stacking debuff.", "- (1.0.0) Can no longer be obtained.")));
    expect(names(file)).toEqual([]);
  });
  it("leaves a name that a later entry opens with unflagged, and says so", () => {
    const notes = notesOf([
      { version: "0.3.0", sections: [{ path: "Support Changes", entries: ["Flow: Can no longer be obtained."] }] },
      { version: "0.4.0", sections: [{ path: "Support Changes", entries: ["Flow now has a new effect."] }] },
    ]);
    const file = tablesWith([gem("Flow")]);
    const report = applyRemovals(file, notes);
    expect(names(file)).toEqual([]);
    expect(report.ambiguous[0]).toMatchObject({ name: "Flow" });
  });
  it("doesn't take a monster's name for the gem coming back (Taua, the Ruthless)", () => {
    const notes = notesOf([
      { version: "0.3.0", sections: [{ path: "Support Changes", entries: ["Ruthless: Can no longer be obtained."] }] },
      { version: "0.3.0b", sections: [{ path: "Monster Changes", entries: ["Temporarily disabled the following Rogue Exiles: Taua, the Ruthless."] }] },
    ]);
    const file = tablesWith([gem("Ruthless")]);
    applyRemovals(file, notes);
    expect(names(file)).toEqual(["Ruthless"]);
  });
});

describe("uniques and runes", () => {
  const notes = notesOf([
    { version: "0.3.0", sections: [{ path: "Unique Item Changes", entries: ["The following Uniques can no longer drop, and will be reintroduced at a later date: Infernoclasp, Thunderstep, The Wailing Wall."] }] },
    { version: "0.5.0", sections: [{ path: "Updates > Patch Notes", entries: ["The Road Warrior Unique Body Armour can no longer be obtained."] }] },
    { version: "1.0.0", sections: [{ path: "Unique Items", entries: ["Reworked Unique item: Thunderstep.\n- Can once again be obtained.\n- Now grants a thing."] }, { path: "Item Changes", entries: ["Vision Runes can no longer be obtained."] }] },
  ]);
  const file = tablesWith([], {
    uniques: [{ name: "The Road Warrior", class: "Body Armour" }, { name: "Thunderstep", class: "Boots" }, { name: "The Wailing Wall", class: "Shield" }, { name: "Kaom's Heart", class: "Body Armour" }],
    augments: [{ name: "Vision Rune", type: "Rune" }, { name: "Greater Vision Rune", type: "Rune" }, { name: "Iron Rune", type: "Rune" }],
  });
  const report = applyRemovals(file, notes);
  it("flags a unique that can no longer be obtained, and the runes of a family named in the plural", () => {
    expect(names(file, "uniques")).toEqual(["The Road Warrior"]);
    expect(names(file, "augments").sort()).toEqual(["Greater Vision Rune", "Vision Rune"]);
  });
  it("leaves a unique that came back live, and a 'temporary' removal that never says it came back unmarked but listed", () => {
    expect(names(file, "uniques")).not.toContain("Thunderstep");
    expect(report.ambiguous.map((a) => a.name)).toEqual(["The Wailing Wall"]);
  });
});

describe("what the game tables do with removed rows", () => {
  const file = tablesWith(
    [
      gem("Bleed I", { removed: "1.0.0", removedNote: "Patch notes 1.0.0: Bleed I, II, III, and IV: Can no longer be obtained." }),
      gem("Bleed III", { removed: "1.0.0", removedNote: "Patch notes 1.0.0: Bleed I, II, III, and IV: Can no longer be obtained." }),
      gem("Brutality II"),
      gem("Deadly Poison I"),
      gem("Armour Break", { removed: "1.0.0", removedNote: "notes" }),
      gem("Sandblast", { kind: "skill", description: "Sand.", recommendedSupports: ["Bleed III", "Brutality II", "Coming Soon", "[DNT] Surprise Attack"] }),
      gem("Surprise Attack"),
    ],
    { keywords: [{ name: "Armour Break", definition: "Armour Break is a debuff." }] },
  );
  const tables = new GameTables(file);

  it("leaves removed gems out of every recommended list (and the placeholders the export mixes in)", () => {
    expect(tables.rows("skills").find((r) => r.name === "Sandblast")!.recommendedSupports).toEqual(["Brutality II", "Surprise Attack"]);
    const text = tables.query({ table: "skills", name: "Sandblast" });
    expect(text).toContain("Brutality II");
    expect(text).not.toContain("Bleed III");
  });
  it("says it plainly when a removed gem is looked up by name", () => {
    const text = tables.query({ table: "skills", name: "Bleed III" });
    expect(text).toContain("Removed from the game in 1.0.0, can't be obtained");
    expect(text.split("\n")[2]).toContain("Removed from the game");
    expect(tables.query({ name: "Bleed III" })).toContain("Removed from the game in 1.0.0");
  });
  it("leaves them out of lists, and says how many", () => {
    const text = tables.query({ table: "skills", where: [{ field: "kind", op: "equals", value: "support" }], fields: ["name"] });
    expect(text).toContain("Brutality II");
    expect(text).not.toMatch(/^Bleed I/m);
    expect(text).toContain("Left out: 3");
    expect(text).toContain("Don't suggest them");
  });
  it("answers 'only removed matches' as removed, not as no such thing and not as options", () => {
    const text = tables.query({ table: "skills", where: [{ field: "name", op: "contains", value: "Bleed" }] });
    expect(text).toContain("0 rows");
    expect(text).toContain("Nothing that can be obtained matches");
    expect(text).toContain("removed from the game");
    expect(text).not.toMatch(/^Bleed I \|/m);
  });
  it("answers a tierless name whose tiers are all removed", () => {
    const text = tables.query({ name: "Bleed" });
    expect(text).toContain("every one was removed from the game");
    expect(text).toContain("Bleed III");
    expect(() => tables.query({ table: "skills", name: "Bleed" })).not.toThrow();
  });
  it("shows them when the player filters on removal or gives the name in full", () => {
    expect(tables.query({ table: "skills", where: [{ field: "removed", op: "hasValue" }], fields: ["name"] })).toContain("Bleed III");
    const named = tables.query({ table: "skills", where: [{ field: "name", op: "equals", value: "Bleed III" }], fields: ["name"] });
    expect(named).toContain("Bleed III");
    expect(named).toContain("REMOVED in 1.0.0");
  });
  it("counts and groups without them, and says so", () => {
    expect(tables.query({ table: "skills", count: true })).toContain("Left out: 3");
  });
  it("doesn't suggest a removed gem as a close name", () => {
    expect(() => tables.query({ table: "skills", name: "Bleed Extra" })).toThrow(/^(?!.*Bleed I\b)/);
  });
  it("leaves them out of the first search unless the question names them", () => {
    expect(tables.contextFor("how does bleed on enemies work? how does magnitude affect it?")).toBeUndefined();
    const named = tables.contextFor("what is Bleed III? I can't find it");
    expect(named?.text).toContain("REMOVED FROM THE GAME in 1.0.0");
  });
  it("doesn't take a removed gem for the live thing it shares a name with", () => {
    const ctx = tables.contextFor("what is armour break");
    expect(ctx?.text).toContain("game keyword");
    expect(ctx?.text).not.toContain("REMOVED");
  });
  it("lists the removed rows for the wiki search to hide", () => {
    expect(tables.removedEntries().map((e) => e.name).sort()).toEqual(["Armour Break", "Bleed I", "Bleed III"]);
  });
  it("leaves no removed gem in any recommended list (sweep)", () => {
    const gone = new Set(tables.rows("skills").filter((r) => r.removed).map((r) => String(r.name)));
    for (const r of tables.rows("skills")) for (const n of (r.recommendedSupports as string[] | undefined) ?? []) expect(gone.has(n)).toBe(false);
  });
});

describe("mechanics whose every source is gone, and where Bleeding comes from today", () => {
  const skills = [
    gem("Incision", { removed: "1.0.0", removedNote: "n", stats: "Hits from Supported Skills inflict Incision; 3% more Magnitude of Bleeding" }),
    gem("Bleed III", { removed: "1.0.0", removedNote: "n", stats: "Supported Skills have 100% chance to inflict Bleeding" }),
    gem("Deep Cuts I", { stats: "75% more Magnitude of Bleeding inflicted with Supported Skills; Supported Skills deal 25% less Damage with Hits" }),
    gem("First Blood", { stats: "Supported Skills have 100% increased chance to inflict Bleeding against Enemies on full Life" }),
    gem("Gouge", { stats: "Supported Skills Trigger Flesh Chunks when they inflict Bleeding" }),
    gem("Bloodied Blade", { kind: "skill", stats: "Explosion: Inflicts Bleeding" }),
    gem("Sword Slash", { kind: "skill", source: "weapon", description: "Strike with your Sword. Fires a shockwave in Ready Stance or a blood wave from Blood Stance.", stats: "Strike: Causes a Shockwave | Blood Wave: Wave radius is 4.3 metres; Inflicts Bleeding" }),
  ];
  const file = tablesWith(skills, {
    keywords: [
      { name: "Bleeding", definition: `Bleeding is an Ailment that deals damage over time. ${"Filler about how it works. ".repeat(30)}The base Magnitude of Bleeding is 30% of the Hit. Bleeding deals an extra 100% damage while the target is moving.` },
      { name: "Incision", definition: "Incision is a Debuff: each stack applies 10% chance to be inflicted with Bleeding." },
      { name: "Accurate", definition: "Monster has 200% increased Accuracy Rating." },
    ],
    passives: [{ name: "Staggering Wounds", kind: "notable", text: "15% increased Magnitude of Bleeding you inflict", access: "normal" }],
  });
  file.tables.skills.push(gem("Overreach", { removed: "1.0.0", removedNote: "n", description: "An accurate thing.", stats: "Supported Skills are accurate" }));
  const tables = new GameTables(file, {
    implicits: [{ text: "(15-25)% chance to inflict Bleeding on Hit", classes: ["Two Hand Axe"], bases: ["Stone Axe"] }],
    bleedChanceMods: 0,
  });
  it("marks a keyword removed when only removed rows give it, and says so in a lookup", () => {
    const text = tables.query({ table: "keywords", name: "Incision" });
    expect(text).toContain("Removed from the game in 1.0.0, can't be obtained");
    expect(tables.rows("keywords").find((r) => r.name === "Accurate")!.removed).toBeUndefined();
    expect(tables.contextFor("what is incision?")?.text).toContain("REMOVED FROM THE GAME");
    expect(tables.removedEntries().map((e) => e.name)).toContain("Incision");
  });
  it("says where Bleeding can come from today, derived from the rows", () => {
    const text = tables.query({ table: "keywords", name: "Bleeding" });
    expect(text).toContain("Skill gems that inflict it: Bloodied Blade");
    expect(text).toContain("Sword Slash (Blood Wave, from Blood Stance), granted by the weapon");
    expect(text).toMatch(/these removed gems can't be obtained: .*Bleed III/);
    expect(text).toMatch(/Support gems: none that can still be obtained gives Bleeding/);
    expect(text).toContain("Deep Cuts I");
    expect(text).not.toMatch(/Support gems that give it/);
    expect(text).toContain("Two Hand Axe ((15-25)% chance to inflict Bleeding on Hit)");
    expect(text).toContain("Random item modifiers (prefixes, suffixes, desecrated): none gives a chance to inflict it");
  });
  it("lists a support that really gives it when one exists", () => {
    const more = tablesWith([...skills, gem("Wound Maker", { stats: "Supported Skills have 30% chance to inflict Bleeding" })], { keywords: file.tables.keywords });
    expect(new GameTables(more).query({ table: "keywords", name: "Bleeding" })).toContain("Support gems that give it: Wound Maker");
  });
  it("never cuts a keyword's definition, in the first search or in a query, and keeps it when the question names a gem too", () => {
    const ctx = tables.contextFor("does sandblast cause bleed?");
    expect(ctx?.text).toContain("moving");
    const sand = new GameTables(tablesWith([...skills, gem("Sandblast", { kind: "skill", description: "Sand ".repeat(60), stats: "Sand Disk: ".concat("x".repeat(300)) })], { keywords: file.tables.keywords }), { implicits: [], bleedChanceMods: 0 });
    const both = sand.contextFor("does sandblast cause bleed?");
    expect(both?.entries.map((e) => e.name)).toEqual(expect.arrayContaining(["Sandblast", "Bleeding"]));
    expect(both?.text).toContain("extra 100% damage while the target is moving");
    expect(tables.query({ table: "keywords", where: [{ field: "name", op: "equals", value: "Bleeding" }], fields: ["name", "definition"] })).toContain("moving");
  });
  it("finds the Bleeding keyword from 'bleed' in a question, with where it comes from", () => {
    const ctx = tables.contextFor("how does bleed on enemies work? how does magnitude affect it?");
    expect(ctx?.text).toContain("Bleeding (game keyword)");
    expect(ctx?.text).toContain("Support gems: none");
  });
});

describe("stemming", () => {
  it("makes 'bleed' and 'bleeding' meet (a word ending in -eed is not a past tense)", () => {
    expect(tokenize("bleed")).toEqual(tokenize("bleeding"));
    expect(tokenize("bleeds")).toEqual(tokenize("bleed"));
    expect(tokenize("speed")).toEqual(["speed"]);
  });
});

describe("the wiki search and lookups", () => {
  const data = wikiOf(
    page("Bleed III", "Bleed III (Support Skill Gem)\nTags: Support, Physical\nSupports any skill that Hits, causing it to inflict Bleeding."),
    page("Incision", "Incision is a stacking debuff which adds a chance to inflict bleeding."),
    page("Incision (support gem)", "Incision (Support Skill Gem)\nSupports skills to inflict Incision on Hit, bleeding."),
    page("Bone Cage", "Bone Cage (Skill Gem)\nRaises bones to cage enemies."),
  );
  data.pages[3]!.sections.push({ heading: "Recommended support gems", text: "Recommended support gems: Bleed I, Brutality I, Armour Break I, Heft." });
  const search = new WikiSearch(data);
  search.setRemoved([
    { table: "skills", name: "Bleed III", version: "1.0.0" },
    { table: "skills", name: "Bleed I", version: "1.0.0" },
    { table: "skills", name: "Armour Break", version: "1.0.0" },
    { table: "skills", name: "Incision", version: "1.0.0" },
  ]);

  it("leaves a removed gem's page out unless the question names it", () => {
    const hits = search.search("how does bleeding work, what supports inflict bleeding");
    expect(hits.map((h) => h.title)).not.toContain("Bleed III");
    expect(hits.leftOut).toContain("Bleed III");
  });
  it("says first that a named removed gem is removed", () => {
    const hits = search.search("what is Bleed III?");
    const hit = hits.find((h) => h.title === "Bleed III")!;
    expect(hit.removed).toBe("1.0.0");
    expect(hit.text.startsWith("REMOVED FROM THE GAME: Removed from the game in 1.0.0, can't be obtained")).toBe(true);
  });
  it("leaves the mechanic's page alone, and hides only the gem's (Incision)", () => {
    const hits = search.search("incision bleeding");
    expect(hits.map((h) => h.title)).toContain("Incision");
    expect(hits.map((h) => h.title)).not.toContain("Incision (support gem)");
  });
  it("takes removed gems out of a skill page's recommended list", () => {
    const hit = search.search("bone cage recommended support gems").find((h) => h.heading === "Recommended support gems")!;
    expect(hit.text).toBe("Recommended support gems: Brutality I, Heft.");
    expect(search.scrubSection("Overview", "Bleed I stays")).toBe("Bleed I stays");
  });
  it("tells the model through search_wiki, and in a page read", async () => {
    const client = { query: async () => ({ query: { search: [{ title: "Bleed III", snippet: "Support gem" }, { title: "Bone Cage", snippet: "cage" }] } }), pageContents: async () => [] };
    const lookup = new WikiLookup({
      client: client as never,
      search: (q) => search.search(q),
      page: (t) => search.page(t),
      removedIn: (t) => search.removedIn(t),
      namesTitle: (t, q) => search.namesTitle(t, q),
      scrub: (h, t) => search.scrubSection(h, t),
    });
    const text = await lookup.search("what supports give bleed");
    expect(text).not.toContain("- Bleed III");
    expect(text).toContain("removed from the game");
    const page = await lookup.page("Bleed III");
    expect(page).toContain("Removed from the game in 1.0.0, can't be obtained");
    expect(await lookup.page("Bone Cage")).toContain("Recommended support gems: Brutality I, Heft.");
  });
});

// The real built data, when it is there (npm run data, npm run wiki): the traps the task listed.
const dataDir = new URL("../../../data/", import.meta.url);
const real = ["game-tables.json", "patch-notes.json", "wiki-index.json"].every((f) => existsSync(new URL(f, dataDir)));
describe.skipIf(!real)("the real data", () => {
  const read = <T>(f: string): T => JSON.parse(readFileSync(new URL(f, dataDir), "utf8")) as T;
  const file = read<GameTablesFile>("game-tables.json");
  const report = applyRemovals(file, read<PatchNotesFile>("patch-notes.json"), read<WikiIndexFile>("wiki-index.json"));
  const flagged = new Set(file.tables.skills.filter((r) => r.removed).map((r) => String(r.name)));
  it("flags the gems the patch notes remove", () => {
    for (const n of ["Bleed I", "Bleed II", "Bleed III", "Bleed IV", "Poison I", "Poison III", "Incision", "Volatility", "Catharsis", "Armour Break", "Armour Break III", "Branching Fissures I", "Branching Fissures II", "Inexorable Critical", "Fire Penetration II", "Ruthless", "Rime", "Tremors", "Pin II", "Pin III"]) expect(flagged.has(n), n).toBe(true);
  });
  it("keeps live what is live", () => {
    for (const n of ["Break Endurance", "Convalescence", "Surprise Attack", "Elemental Penetration", "Grim Feast", "Pin", "Sandblast", "Skeletal Warrior"]) expect(flagged.has(n), n).toBe(false);
  });
  it("flags what it should in uniques and augments", () => {
    expect(file.tables.uniques.filter((r) => r.removed).map((r) => r.name)).toEqual(["The Road Warrior"]);
    expect(file.tables.augments.filter((r) => r.removed).map((r) => r.name).sort()).toEqual(["Greater Vision Rune", "Lesser Vision Rune", "Perfect Vision Rune", "Vision Rune"]);
  });
  it("finds the renames already in the tables", () => {
    for (const r of report.renames.filter((x) => x.version === "1.0.0" && ["Blind I", "Blind II", "Ambush"].includes(x.from))) expect(r.toInTables).toBe(true);
  });
  it("leaves no flagged gem in any recommended list, and none named by a renamed or placeholder entry", () => {
    const tables = new GameTables(file);
    for (const r of tables.rows("skills")) for (const n of (r.recommendedSupports as string[] | undefined) ?? []) {
      expect(flagged.has(n), `${r.name}: ${n}`).toBe(false);
      expect(n).not.toMatch(/DNT|Coming Soon/);
    }
  });
  it("marks Incision as a mechanic with no source left, and finds no support that gives Bleeding", () => {
    const tables = new GameTables(file);
    expect(tables.rows("keywords").filter((r) => r.removed).map((r) => r.name)).toContain("Incision");
    expect(tables.rows("keywords").find((r) => r.name === "Bleeding")!.removed).toBeUndefined();
    expect(tables.query({ table: "keywords", name: "Bleeding" })).toMatch(/Support gems: none that can still be obtained gives Bleeding/);
  });
  it("hands the model the whole Bleeding definition and the wiki's Bleeding page for both bleed questions, with where bleed comes from", () => {
    const tables = new GameTables(file, { implicits: [{ text: "(15-25)% chance to inflict Bleeding on Hit", classes: ["Two Hand Axe"], bases: ["x"] }], bleedChanceMods: 0 });
    const search = new WikiSearch(read<WikiIndexFile>("wiki-index.json"));
    search.setRemoved(tables.removedEntries());
    for (const q of ["how does bleed on enemies work? how does magnitude affect it?", "does sandblast cause bleed?"]) {
      const text = tables.contextFor(q)?.text ?? "";
      expect(text, q).toContain(String(file.tables.keywords.find((k) => k.name === "Bleeding")!.definition));
      expect(text, q).toContain("30% of the Pre-mitigation Physical damage");
      expect(text, q).toContain("extra 100% damage while the target is moving, or if the Bleeding is Aggravated");
      expect(text, q).toContain("Support gems: none that can still be obtained");
      expect(text, q).toContain("Sword Slash (Blood Wave, from Blood Stance), granted by the weapon");
      expect(text, q).not.toMatch(/Incision gives/);
      expect(search.search(q).map((h) => h.title), q).toContain("Bleeding");
    }
  });
  it.each(["bleed", "poison", "ignite", "shock", "freeze", "stun", "chill"])("'%s' brings its keyword whole and its wiki page into the first search", (word) => {
    const tables = new GameTables(file);
    const search = new WikiSearch(read<WikiIndexFile>("wiki-index.json"));
    const q = `how does ${word} work?`;
    const ctx = tables.contextFor(q);
    const kw = ctx?.entries.filter((e) => e.table === "keywords").map((e) => e.name) ?? [];
    expect(kw.length, word).toBeGreaterThan(0);
    for (const name of kw) expect(ctx!.text).toContain(String(file.tables.keywords.find((k) => k.name === name)!.definition));
    expect(search.search(q, { limit: 6 }).map((h) => h.title.toLowerCase())).toContain(kw[0]!.toLowerCase());
  });
  it("finds the removals again from the same input", () => {
    expect(findRemovals(file, read<PatchNotesFile>("patch-notes.json"), read<WikiIndexFile>("wiki-index.json")).removals.size).toBe(flagged.size + file.tables.uniques.filter((r) => r.removed).length + file.tables.augments.filter((r) => r.removed).length);
  });
});
