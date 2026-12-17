import { describe, expect, it } from "vitest";
import { buildPassives, facetsFor, namedIn, resolvePlayer, ascendancyThemes } from "./passives";
import { fixtureTables } from "./fixture";
import { renderBuildPassives } from "./render";

const tables = fixtureTables();
const SWORD = { build: "fire strike with Cinder Slash, two-handed sword, rage, warcries, armour with Iron Reflexes", className: "Duelist", ascendancy: "Testmaster" };
const names = (r: ReturnType<typeof buildPassives>, section = 0): string[] => r.sections[section]!.clusters.flatMap((c) => c.picks.map((p) => p.name));

describe("finding names in text", () => {
  it("finds whole names, longest first, in any case", () => {
    expect(namedIn("my build uses cinder slash and raise husk", ["Cinder Slash", "Raise Husk", "Slash"])).toEqual(["Cinder Slash", "Raise Husk"]);
    expect(namedIn("nothing here", ["Cinder Slash"])).toEqual([]);
    expect(namedIn("cinder slashes", ["Cinder Slash"])).toEqual([]);
  });
});

describe("who the player is", () => {
  it("knows an ascendancy from the name the log gave, and a class from a class name", () => {
    expect(resolvePlayer(tables, "Testmaster")).toMatchObject({ class: "Duelist", ascendancy: "Testmaster" });
    expect(resolvePlayer(tables, "Duelist")).toMatchObject({ class: "Duelist" });
    expect(resolvePlayer(tables, "Duelist").ascendancy).toBeUndefined();
    expect(resolvePlayer(tables, "Duelist", "Testmaster").ascendancy).toBe("Testmaster");
    expect(resolvePlayer(tables, "Nobody")).toEqual({ oracle: false });
  });
  it("derives what an ascendancy is about from its passives", () => {
    const themes = ascendancyThemes(tables, "Testmaster");
    expect(themes).toEqual(expect.arrayContaining([{ facet: "strike", count: 1 }]));
  });
});

describe("the start of a class", () => {
  it("is found for a class that shares a start with another, and the cost counts from it", () => {
    expect(tables.treeRoutes()!.rootNamed("Mercenary")?.hash).toBe(1);
    const r = buildPassives(tables, { build: "fire strike with Cinder Slash, warcries", className: "Mercenary" });
    expect(r.classStart).toBe("Mercenary");
    expect(r.sections[0]!.clusters[0]!.points).toBeGreaterThan(0);
  });
});

describe("the facets of a build, from the tables", () => {
  it("finds the skills and keystones the build line names and takes their tags", () => {
    const f = facetsFor(tables, SWORD);
    expect(f.sources("strike")).toContain("skill Cinder Slash (Strike)");
    expect(f.has("keystone:iron_reflexes")).toBe(true);
    expect(f.has("minion")).toBe(false);
  });
  it("counts a skill the question names, and a weapon in the question only when the build names none", () => {
    expect(facetsFor(tables, { build: "a fire build", question: "should I use Raise Husk?" }).has("minion")).toBe(true);
    const weapon = [{ name: "Test Axe", itemClass: "Two Hand Axes", damage: ["physical" as const] }];
    expect(facetsFor(tables, { build: "a fire build", weapons: weapon }).has("axe")).toBe(true);
    expect(facetsFor(tables, { build: "a fire build", weapons: weapon }).sources("axe")[0]).toContain("not necessarily worn");
    expect(facetsFor(tables, { build: "a fire build, sword", weapons: weapon }).has("axe")).toBe(false);
  });
});

describe("passives for a fire strike build", () => {
  const r = buildPassives(tables, SWORD);
  it("lists what fits, grouped by where it sits, with the cost counted over the tree", () => {
    const first = r.sections[0]!;
    expect(first.title).toBe("Damage and mechanics");
    // Blazing Test (fire, ignite) and Roar Test (warcry) are two passives apart: one cluster, paid once for the way they share
    const near = first.clusters.find((c) => c.picks.some((p) => p.name === "Blazing Test"))!;
    expect(near.picks.map((p) => p.name).sort()).toEqual(["Blazing Test", "Roar Test"]);
    expect(near.points).toBe(5);
    expect(near.onTheWay).toBe(3);
    expect(near.picks.find((p) => p.name === "Blazing Test")).toMatchObject({ cost: 3, kind: "notable" });
    const far = first.clusters.find((c) => c.picks.some((p) => p.name === "Far Fire"))!;
    expect(far.picks).toHaveLength(1);
    expect(far.points).toBe(5);
    expect(far.picks[0]!.reasons).toEqual(["Rage", "fire damage"]);
  });
  it("puts the best value first", () => {
    const values = r.sections[0]!.clusters.map((c) => c.value);
    expect(values).toEqual([...values].sort((a, b) => b - a));
  });
  it("gives each match its reasons", () => {
    const blazing = r.sections[0]!.clusters.flatMap((c) => c.picks).find((p) => p.name === "Blazing Test")!;
    expect(blazing.reasons).toEqual(["Ignite", "fire damage"]);
    expect(blazing.score).toBe(5);
  });
  it("leaves out what can't work and says how many, and why", () => {
    expect(names(r)).not.toContain("Axe Test");
    expect(names(r)).not.toContain("Spell Test");
    expect(r.counts.leftOut).toBe(2);
    expect(r.leftOut.map((l) => l.facet).sort()).toEqual(["axe", "spell"]);
  });
  it("keeps defence apart; with Iron Reflexes an evasion node is an armour node, not a conflict", () => {
    const wide = buildPassives(tables, SWORD, { limit: 6 });
    const defence = wide.sections[1]!;
    expect(defence.title).toBe("Defence");
    expect(defence.clusters.flatMap((c) => c.picks.map((p) => p.name)).sort()).toEqual(["Dodgy", "Hard Skin"]);
    expect(r.conflicts).toEqual([]);
    expect(defence.clusters.flatMap((c) => c.picks).find((p) => p.name === "Dodgy")!.reasons).toEqual(["armour"]);
    expect(renderBuildPassives(r)).toContain("all Evasion Rating from any source is converted to Armour");
    // a generic passive is neither a match nor left out
    expect(names(r)).not.toContain("Life Test");
    expect(r.counts.utility).toBe(1);
  });
  it("ranks the player's ascendancy on its own, with the cost from its start", () => {
    const asc = r.ascendancy!;
    expect(asc.name).toBe("Testmaster");
    expect(asc.picks.map((p) => [p.name, p.status])).toEqual([
      ["Bespoke", "fits"],
      ["Echo Strike", "fits"],
      ["Ice Test", "left out"],
    ]);
    expect(asc.picks.find((p) => p.name === "Bespoke")).toMatchObject({ cost: 1, reasons: expect.arrayContaining(["warcries"]) });
  });
  it("says that the allocated passives are unknown", () => {
    expect(r.notes.join(" ")).toContain("allocated passives are not known");
  });
});

describe("a different build gets a different list", () => {
  it("a minion spell build sees the minion and spell passives and not the sword ones", () => {
    const r = buildPassives(tables, { build: "minion build with Raise Husk, spells", className: "Duelist" });
    expect(names(r)).toEqual(["Spell Test"]);
    // it names no weapon and no kind of damage, so nothing is left out for those
    expect(r.counts.leftOut).toBe(0);
    const cold = buildPassives(tables, { build: "minion build with Raise Husk, chaos, spells", className: "Duelist" });
    expect(cold.leftOut.map((l) => l.facet)).toEqual(["fire"]);
    const sword = buildPassives(tables, SWORD);
    expect(names(sword)).not.toContain("Spell Test");
  });
  it("a build that says nothing gets no list and a note, not a guess", () => {
    const r = buildPassives(tables, { className: "Duelist" });
    expect(names(r)).toEqual([]);
    expect(r.facets.list()).toEqual([]);
  });
});

describe("focus, limit and named passives", () => {
  it("ranks by one mechanic when asked", () => {
    const r = buildPassives(tables, SWORD, { focus: "warcry" });
    expect(r.sections).toHaveLength(1);
    expect(r.sections[0]!.title).toBe("warcries");
    expect(names(r)).toEqual(["Roar Test"]);
  });
  it("ranks by defence when asked", () => {
    expect(names(buildPassives(tables, { ...SWORD, build: "fire strike with Cinder Slash, rage, armour" }, { focus: "defence" }))).toEqual(["Hard Skin", "Iron Reflexes"]);
  });
  it("limits the clusters", () => {
    expect(buildPassives(tables, SWORD, { limit: 1 }).sections[0]!.clusters).toHaveLength(1);
  });
  it("judges the passives it is asked about, with their cost", () => {
    const r = buildPassives(tables, SWORD, { check: ["Axe Test", "Roar Test", "Nothing Here", "Echo Strike"] });
    const by = Object.fromEntries(r.checked.map((c) => [c.name, c]));
    expect(by["Axe Test"]).toMatchObject({ found: true, score: 0, cost: 2 });
    expect(by["Axe Test"]!.excluded[0]).toContain("needs axes");
    expect(by["Roar Test"]).toMatchObject({ score: 3, cost: 5, reasons: ["warcries"] });
    expect(by["Nothing Here"]).toMatchObject({ found: false });
    expect(by["Echo Strike"]).toMatchObject({ cost: 1 });
  });
});

describe("the hook for the player's own passives", () => {
  it("costs from what is taken, leaves it out of the list, and counts its keystones as facts", () => {
    const base = buildPassives(tables, { build: "fire strike with Cinder Slash, sword, warcries", className: "Duelist" });
    expect(names(base)).toContain("Blazing Test");
    const r = buildPassives(tables, { build: "fire strike with Cinder Slash, sword, warcries", className: "Duelist", allocated: ["Blazing Test", "Iron Reflexes"] });
    expect(names(r)).not.toContain("Blazing Test");
    const roar = r.sections[0]!.clusters.flatMap((c) => c.picks).find((p) => p.name === "Roar Test")!;
    expect(roar.cost).toBe(2);
    expect(r.facets.has("keystone:iron_reflexes")).toBe(true);
    expect(r.notes.join(" ")).not.toContain("allocated passives are not known");
  });
});

describe("when the ascendancy isn't known", () => {
  it("ranks the class's ascendancies by how well they fit", () => {
    const r = buildPassives(tables, { build: "fire strike with Cinder Slash, warcries", className: "Duelist" });
    expect(r.ascendancy).toBeUndefined();
    expect(r.ascendancyFit?.map((a) => a.name)).toEqual(["Testmaster"]);
    expect(r.ascendancyFit![0]!.top).toEqual(expect.arrayContaining(["Echo Strike"]));
  });
});

describe("without a class", () => {
  it("lists the matches with no cost and says why", () => {
    const r = buildPassives(tables, { build: "fire strike with Cinder Slash" });
    expect(r.classStart).toBeUndefined();
    expect(r.sections[0]!.clusters[0]!.points).toBe(0);
    expect(r.notes.join(" ")).toContain("class isn't known");
    expect(renderBuildPassives(r)).toContain("no cost known");
  });
});

describe("the text for the model", () => {
  const r = buildPassives(tables, SWORD);
  const text = renderBuildPassives(r, { version: "9.9.9.9" });
  it("carries the facts, the clusters with their costs, the ascendancy and what was left out", () => {
    expect(text).toContain("game data 9.9.9.9");
    expect(text).toContain("Build facts: fire damage (build line)");
    expect(text).toContain("5 points for 2 notables (3 other passives on the way)");
    expect(text).toContain("- Blazing Test (notable, 3 from the start alone) [Ignite, fire damage]");
    expect(text).toContain("Testmaster ascendancy, ranked on its own");
    expect(text).toContain("Left out because they can't work for this build: 2 of 9");
    expect(text).toContain("allocated passives are not known");
  });
  it("shrinks to fit a limit instead of cutting", () => {
    const short = renderBuildPassives(r, { maxChars: 1200 });
    expect(short.length).toBeLessThanOrEqual(1200);
    expect(short).toContain("Blazing Test");
  });
});
