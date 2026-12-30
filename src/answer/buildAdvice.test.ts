import { describe, expect, it } from "vitest";
import type { ItemReport, ModReport } from "../engine/analyze";
import { fixtureTables } from "../engine/build/fixture";
import { emptyMemory, rememberedSkills, type MemoryFile } from "../engine/memory";
import { createProfile } from "../engine/profile";
import { asksForPassiveAdvice, buildFactsFor, inputsFrom, runBuildTool, SHORTLIST_CHARS } from "./buildAdvice";
import { buildMessages } from "./prompt";
import { makeToolRunner, toolsFor } from "./tools";

const tables = fixtureTables();
const profile = createProfile("Test", "Testmaster", 60, 0);
// What the player said about their build, which the app reads from memory (decision 0030).
const build = "fire strike with Cinder Slash, two-handed sword, rage, warcries, armour with Iron Reflexes";

describe("which questions ask for passive advice", () => {
  it.each([
    ["what passives should I take?", true],
    ["which nodes help my build", true],
    ["what notables are best for my build", true],
    ["which keystone fits me", true],
    ["is there a good passive for my fire build", true],
    ["what ascendancy passives should I pick first", true],
    ["does Roar Test synergise with Cinder Slash", true],
    ["do warcry passives work well with my build", true],
    ["should I take Blazing Test next", true],
    ["what does Roar Test do", false],
    ["how many points to reach Blazing Test", false],
    ["what is the route to the keystone", false],
    ["what's the best atlas passive tree route", false],
    ["what passives should I take on the atlas tree", false],
    ["how much is a divine orb worth", false],
    ["is this ring any good", false],
    ["", false],
  ])("%s", (q, expected) => {
    expect(asksForPassiveAdvice(q, /Roar Test|Blazing Test/.test(q))).toBe(expected);
  });
  it("asks for advice when it asks what a passive does for the build", () => {
    expect(asksForPassiveAdvice("what does Roar Test do for my build", true)).toBe(true);
  });
});

describe("the facts for the first message", () => {
  it("gives a shortlist for a passive question, within the size limit, and nothing for an unrelated one", () => {
    const text = buildFactsFor({ tables, profile, build, question: "what passives should I take for my build?" })!;
    expect(text).toContain("Blazing Test");
    expect(text).toContain("Build facts: fire damage (build line)");
    expect(text.length).toBeLessThanOrEqual(SHORTLIST_CHARS);
    expect(buildFactsFor({ tables, profile, build, question: "how much does a divine orb cost" })).toBeUndefined();
  });
  it("answers a synergy question with the verdict on the passive named", () => {
    const text = buildFactsFor({ tables, profile, build, question: "does Axe Test work with my build?" })!;
    expect(text).toContain("Asked about:");
    expect(text).toContain("Axe Test (notable, 2 points): does not work for this build (needs axes, and the build has swords)");
  });
  it("does nothing without the tables, or with tables built before stat ids", () => {
    expect(buildFactsFor({ profile, build, question: "what passives should I take" })).toBeUndefined();
    const old = { ...tables, rows: () => [{ name: "x", kind: "notable" }] } as never;
    expect(buildFactsFor({ tables: old, profile, build, question: "what passives should I take" })).toBeUndefined();
  });
  it("names what to ask when the build is not known", () => {
    const text = buildFactsFor({ tables, question: "what passives should I take?" })!;
    expect(text).toContain("none known");
  });

  const mod = (text: string, id: string): ModReport => ({ mod: { text, values: [], ranges: [], kind: "explicit" }, match: { def: { stats: [{ id, min: 0, max: 0 }] } } as unknown as ModReport["match"] });
  const ring = { item: { name: "Glint Loop", rarity: "Rare", baseType: "Prismatic Ring", itemClass: "Rings" }, mods: [mod("+177 to Evasion Rating", "base_evasion_rating"), mod("+60 to maximum Life", "base_maximum_life")], prefixes: 0, suffixes: 0, upgrades: [], notes: [], gameVersion: "0" } as unknown as ItemReport;
  it("tells the model which modifiers of an attached item do nothing for the build, even for a question about the item", () => {
    const text = buildFactsFor({ tables, profile, build, question: "is this ring good for me?", items: [{ ref: "item1", name: "Glint Loop", report: ring }] })!;
    expect(text).toContain('item1 Glint Loop: "+177 to Evasion Rating": with Iron Reflexes (build line), all Evasion Rating from any source is converted to Armour');
    expect(text).not.toContain("Life");
    expect(text).not.toContain("Passives that fit");
  });
  it("is silent about an item when nothing in it is ruled out", () => {
    expect(buildFactsFor({ tables, profile, build: "evasion ranger with a bow", question: "is this ring good?", items: [{ ref: "item1", name: "Glint Loop", report: ring }] })).toBeUndefined();
  });
  it("never lets an attached weapon decide the build it is judged against", () => {
    const axe = { item: { name: "Test Axe", rarity: "Rare", baseType: "x", itemClass: "Two Hand Axes" }, mods: [mod("+177 to Evasion Rating", "base_evasion_rating")], prefixes: 0, suffixes: 0, upgrades: [], notes: [], gameVersion: "0" } as unknown as ItemReport;
    const inputs = inputsFrom({ profile, build: "fire build", question: "x", items: [{ ref: "item1", name: "Test Axe", report: axe }] });
    expect(inputs.weapons?.[0]).toMatchObject({ itemClass: "Two Hand Axes" });
    // for the gear check the weapon is dropped: a fire build with an attached axe is not an axe build
    const text = buildFactsFor({ tables, profile, build: "fire build, Iron Reflexes", question: "is this good?", items: [{ ref: "item1", name: "Test Axe", report: axe }] })!;
    expect(text).toContain("Evasion Rating");
  });
});

describe("the build_passives tool", () => {
  it("is offered with the game data and runs from the player's build", async () => {
    expect(toolsFor(true).map((t) => t.name)).toContain("build_passives");
    expect(toolsFor(false).map((t) => t.name)).not.toContain("build_passives");
    const run = makeToolRunner({ wiki: {} as never, rates: {} as never, tables, build: (input) => runBuildTool(tables, { tables, profile, build, question: "passives?" }, input) });
    const out = await run({ id: "1", name: "build_passives", input: {} });
    expect(out).toContain("Blazing Test");
    expect(out).toContain("Left out because they can't work for this build");
  });
  it("takes skills, a focus, a limit and passives to judge", () => {
    const out = runBuildTool(tables, { tables, profile, build, question: "" }, { skills: ["Cinder Slash", "Nonexistent Skill"], focus: "warcry", limit: 1, passives: ["Roar Test"] });
    expect(out).toContain("Roar Test (notable, 5 points): fits (warcries)");
    expect(out).toContain('No skill is named "Nonexistent Skill"');
  });
  it("refuses cleanly without the backend", async () => {
    const run = makeToolRunner({ wiki: {} as never, rates: {} as never, tables });
    await expect(run({ id: "1", name: "build_passives", input: {} })).rejects.toThrow(/isn't available/);
  });
});

describe("in the prompt", () => {
  it("puts the facts in their own block in the question's message, once", () => {
    const messages = buildMessages({ history: [], question: "which passives?", buildFacts: "Passives that fit this build: Blazing Test" });
    const last = (messages.at(-1) as { text: string }).text;
    expect(last).toContain("<build_facts>\nPassives that fit this build: Blazing Test\n</build_facts>");
    expect(last.indexOf("<build_facts>")).toBeLessThan(last.indexOf("Question: which passives?"));
    expect((buildMessages({ history: [], question: "hi" }).at(-1) as { text: string }).text).not.toContain("build_facts");
  });
});

describe("skills on file in memory", () => {
  const day = 86_400_000;
  const skill = (name: string, learnedAt: number) => ({ section: "skills", key: name.toLowerCase(), name, supports: [], supportsAt: { learnedAt }, value: name, learnedAt, source: "told", quote: name });
  const file = { ...emptyMemory(), characters: { Test: { name: "Test", className: "Testmaster", entries: { "skills:cinder slash": skill("Cinder Slash", 40 * day), "skills:old one": skill("Old One", 0) } } } } as unknown as MemoryFile;
  const skills = rememberedSkills(file, 40 * day, "Test");

  it("are used by the shortlist in the first message, like the ones the build line names, unless too old", () => {
    expect(skills).toEqual(["Cinder Slash"]);
    expect(rememberedSkills(file, 40 * day, "Someone else")).toEqual([]);
    expect(inputsFrom({ profile, skills, question: "what passives should I take?" }).skills).toEqual(["Cinder Slash"]);
    const ask = { tables, profile, build: "two-handed sword", question: "what passives should I take for my build?" };
    const without = buildFactsFor(ask)!;
    const withSkills = buildFactsFor({ ...ask, skills })!;
    expect(without).not.toContain("Cinder Slash");
    expect(withSkills).toContain("Cinder Slash");
  });
});
