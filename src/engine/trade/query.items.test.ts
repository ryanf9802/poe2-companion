import { describe, expect, it } from "vitest";
import type { MarketCardData } from "../market/types";
import { planSearches, StatIndex, type SearchStep } from "./query";

// Decision 0027, "every item a player can list": the searches for magic items, normal items, gems, waystones and stackables.
const stats = new StatIndex([
  { id: "explicit.amount", text: "#% increased Amount Recovered", type: "explicit" },
  { id: "explicit.charges", text: "#% increased Charges gained", type: "explicit" },
  { id: "explicit.life", text: "+# to maximum Life", type: "explicit" },
  { id: "explicit.packsize", text: "#% increased Monster Pack Size", type: "explicit" },
  { id: "pseudo.res", text: "+#% total Elemental Resistance", type: "pseudo" },
]);

const row = (text: string, min: number, lowerMin: number | undefined, need: "must" | "nice" = "must") => ({ text, min, need, basis: "item" as const, top: min, tier: 0, tierCount: 0, ...(lowerMin !== undefined ? { lowerMin } : {}) });
const card = (over: Partial<MarketCardData>): MarketCardData => ({ type: "market", slot: "x", category: "x", rows: [], loosen: [], notes: [], gameVersion: "1", corrupted: false, ...over });
const flask = (rows = [row("#% increased Amount Recovered", 32, 25), row("#% increased Charges gained", 21, 16)]): MarketCardData =>
  card({ category: "Life Flasks", rows, trade: { type: "Ultimate Life Flask", category: "flask.life", rarity: "magic", fromText: true } });

const steps = (c: MarketCardData, corrupted = false): SearchStep[] => {
  const s = planSearches(c, corrupted, stats);
  if (!Array.isArray(s)) throw new Error(s.reason);
  return s;
};
const q = (s: SearchStep) => (s.query as { query: { status: { option: string }; type?: string; stats: Array<{ filters: Array<{ id: string; value: { min: number } }> }>; filters: Record<string, { filters: Record<string, unknown> }> } }).query;
const mins = (s: SearchStep): Record<string, number> => Object.fromEntries(q(s).stats[0]!.filters.map((f) => [f.id, f.value.min]));

describe("a magic item", () => {
  it("asks for its base type, the magic rarity and both modifiers, then lowers and then drops the less important one", () => {
    const s = steps(flask());
    expect(s.map((x) => x.status)).toEqual(["securable", "available", "available"]);
    expect(q(s[0]!).type).toBe("Ultimate Life Flask");
    expect(q(s[0]!).filters.type_filters!.filters).toEqual({ rarity: { option: "magic" } });
    expect(mins(s[0]!)).toEqual({ "explicit.amount": 32, "explicit.charges": 21 });
    expect(mins(s[1]!)).toEqual({ "explicit.amount": 32, "explicit.charges": 16 });
    expect(mins(s[2]!)).toEqual({ "explicit.amount": 32 });
    expect(s.map((x) => x.loosened)).toEqual([false, true, true]);
  });

  it("with one modifier: the same twice, then lowered", () => {
    const s = steps(flask([row("#% increased Amount Recovered", 32, 25)]));
    expect(s.map((x) => mins(x)["explicit.amount"])).toEqual([32, 32, 25]);
    expect(s.map((x) => x.loosened)).toEqual([false, false, true]);
  });

  it("sends no category beside the type, and no request more than three searches", () => {
    const s = steps(flask());
    expect(JSON.stringify(s[0]!.query)).not.toContain("flask.life");
    expect(s.length).toBeLessThanOrEqual(3);
  });

  it("leaves out a modifier the site's list doesn't have, and fails when none matches", () => {
    const s = steps(flask([row("#% increased Amount Recovered", 32, 25), row("#% made up", 5, 4)]));
    expect(Object.keys(mins(s[0]!))).toEqual(["explicit.amount"]);
    expect(planSearches(flask([row("#% made up", 5, 4)]), false, stats)).toEqual({ reason: "the trade site has no matching stat for the item's modifiers" });
  });

  it("with a corrupted item, the last search ignores corruption", () => {
    const s = steps(flask(), true);
    expect(s.map((x) => x.ignoredCorruption)).toEqual([false, false, true]);
    expect(JSON.stringify(s[2]!.query)).not.toContain("corrupted");
    expect(JSON.stringify(s[0]!.query)).toContain('"corrupted":{"option":"true"}');
  });
});

describe("a normal item", () => {
  const normal = card({ category: "Body Armours", trade: { type: "Leather Vest", category: "armour.chest", rarity: "normal", ilvl: 82, quality: 20, runeSockets: 2, relax: ["ilvl", "quality", "runeSockets"] } });
  it("asks for the base type with item level, quality and sockets, then the base type alone", () => {
    const s = steps(normal);
    const f = (i: number) => q(s[i]!).filters;
    expect(f(0).type_filters!.filters).toEqual({ rarity: { option: "normal" }, ilvl: { min: 82 }, quality: { min: 20 } });
    expect(f(0).equipment_filters!.filters).toEqual({ rune_sockets: { min: 2 } });
    expect(f(1).type_filters!.filters).toEqual(f(0).type_filters!.filters);
    expect(f(2).type_filters!.filters).toEqual({ rarity: { option: "normal" } });
    expect(f(2).equipment_filters).toBeUndefined();
    expect(s.map((x) => x.loosened)).toEqual([false, false, true]);
  });
});

describe("a gem", () => {
  const gem = card({ category: "Skill Gem", trade: { type: "Herald of Blood", category: "gem.activegem", gemLevel: 13, quality: 5, gemSockets: 3, relax: ["quality", "gemSockets"] } });
  it("asks for its name with level, quality and sockets, then the name and level", () => {
    const s = steps(gem);
    expect(q(s[0]!).type).toBe("Herald of Blood");
    expect(q(s[0]!).filters.misc_filters!.filters).toEqual({ corrupted: { option: "false" }, gem_level: { min: 13 }, gem_sockets: { min: 3 } });
    expect(q(s[0]!).filters.type_filters!.filters).toEqual({ quality: { min: 5 } });
    expect(q(s[2]!).filters.misc_filters!.filters).toEqual({ corrupted: { option: "false" }, gem_level: { min: 13 } });
    expect(q(s[2]!).filters.type_filters).toBeUndefined();
  });
  it("has no rarity filter", () => {
    expect(JSON.stringify(steps(gem)[0]!.query)).not.toContain("rarity");
  });
});

describe("a waystone", () => {
  const way = card({ category: "Waystones", rows: [row("#% increased Monster Pack Size", 22, 17)], trade: { category: "map.waystone", rarity: "nonunique", tier: 15, fromText: true, relax: ["mods"] } });
  it("asks for its tier or higher and its modifiers, then its tier alone", () => {
    const s = steps(way);
    expect(q(s[0]!).filters.map_filters!.filters).toEqual({ map_tier: { min: 15 } });
    expect(q(s[0]!).filters.type_filters!.filters).toEqual({ category: { option: "map.waystone" }, rarity: { option: "nonunique" } });
    expect(mins(s[0]!)).toEqual({ "explicit.packsize": 22 });
    expect(mins(s[1]!)).toEqual({ "explicit.packsize": 22 });
    expect(mins(s[2]!)).toEqual({});
    expect(q(s[2]!).filters.map_filters!.filters).toEqual({ map_tier: { min: 15 } });
  });
  it("is still searched by its tier when no modifier matches", () => {
    const s = steps({ ...way, rows: [row("#% made up", 5, 4)] });
    expect(mins(s[0]!)).toEqual({});
  });
});

describe("a stackable searched by name", () => {
  const rune = card({ category: "Runes", corrupted: undefined, trade: { type: "Greater Desert Rune", category: "currency.rune", amount: 2 } });
  it("asks for its name, with no rarity or corruption", () => {
    const s = steps(rune);
    expect(s).toHaveLength(2);
    expect(q(s[0]!).type).toBe("Greater Desert Rune");
    expect(JSON.stringify(s[0]!.query)).not.toMatch(/rarity|corrupted|category/);
  });
});

describe("a rare with nothing the site can match", () => {
  const ring = card({ category: "Ring", pseudo: { text: "total Elemental Resistance", min: 13 }, rows: [row("#% made up", 5, undefined)] });
  it("falls back to the total elemental resistance when the site's list has it", () => {
    const s = steps(ring);
    expect(mins(s[0]!)).toEqual({ "pseudo.res": 13 });
    expect(s[0]!.label).toMatch(/total elemental resistance/);
  });
  it("says so when it hasn't", () => {
    expect(planSearches(ring, false, new StatIndex([]))).toEqual({ reason: "the trade site has no matching stat for the item's modifiers" });
  });
});

describe("a reduced line and the flask and charm wording", () => {
  const real = new StatIndex([
    { id: "explicit.stat_388617051", text: "#% increased Charges per use", type: "explicit" },
    { id: "explicit.stat_2541588185", text: "#% increased Duration (Charm)", type: "explicit" },
    { id: "explicit.stat_1256719186", text: "#% increased Duration (Flask)", type: "explicit" },
  ]);
  const reduced = { ...row("#% increased Charges per use", -14, -11), negative: true, current: -16, copiedText: "#% reduced Charges per use" };
  const charm = card({ category: "Charms", rows: [row("#% increased Duration", 16, 12), reduced], trade: { type: "Ruby Charm", category: "flask.charm", rarity: "magic", fromText: true } });
  const plan = (c: MarketCardData, s: StatIndex) => {
    const r = planSearches(c, false, s);
    if (!Array.isArray(r)) throw new Error(r.reason);
    return r;
  };
  const filters = (s: SearchStep) => q(s).stats[0]!.filters;

  it("is a maximum of the flipped roll, loosened to a higher maximum, then dropped", () => {
    const s = plan(charm, real);
    expect(filters(s[0]!)).toEqual([{ id: "explicit.stat_2541588185", value: { min: 16 } }, { id: "explicit.stat_388617051", value: { max: -14 } }]);
    expect(filters(s[1]!)[1]).toEqual({ id: "explicit.stat_388617051", value: { max: -11 } });
    expect(filters(s[2]!)).toHaveLength(1);
  });

  it("finds the charm's duration under its (Charm) name and a flask's under (Flask)", () => {
    expect(real.idsFor("#% increased Duration", "flask.charm")).toEqual(["explicit.stat_2541588185"]);
    expect(real.idsFor("#% increased Duration", "flask.life")).toEqual(["explicit.stat_1256719186"]);
    expect(real.idsFor("#% increased Duration", "armour.helmet")).toEqual([]);
  });

  it("falls back to the copied wording, with the bounds flipped back, when the site only has that", () => {
    const only = new StatIndex([{ id: "explicit.red", text: "#% reduced Charges per use", type: "explicit" }, { id: "explicit.dur", text: "#% increased Duration (Charm)", type: "explicit" }]);
    const s = plan(charm, only);
    expect(filters(s[0]!)[1]).toEqual({ id: "explicit.red", value: { min: 14 } });
    expect(filters(s[1]!)[1]).toEqual({ id: "explicit.red", value: { min: 11 } });
  });
});

