import { describe, expect, it } from "vitest";
import mini from "../testdata/mini-game-tables.json";
import type { PobTree } from "./pobTree";
import type { GameTablesFile } from "./tables";
import { buildAscendancyTables, buildEmotions, passiveAccess, withStunThresholdModifiers, type RawExport } from "./tablesBuild";
import { GameTables, supportSummary } from "./tablesQuery";

const stat = (id: string, value: number) => ({ [id]: value });
const passive = (id: string, name: string, stats: Record<string, number>, o: Record<string, unknown> = {}) => ({ id, name, is_keystone: false, is_notable: true, stats, ...o });

function raw(pob: PobTree | null, note?: string): RawExport {
  return {
    ascendancies: { Druid1: { name: "Oracle", character: ["m", "Druid"], disabled: false } } as unknown as RawExport["ascendancies"],
    characters: [{ name: "Druid", base_stats: { strength: 7, dexterity: 7, intelligence: 15, life: 16, mana: 30 } }],
    passives: {
      a: passive("oracle_duration_physical6", "Deadly Thorns", stat("physical_damage_+%", 35)),
      b: passive("physical37", "Battle Fever", { "physical_damage_+%": 25, "skill_speed_+%": 4 }),
      c: passive("DeliriumAnoint_GrowingPeril", "Growing Peril", stat("x", 1)),
      d: passive("nowording", "Wordless", stat("unknown_stat", 3)),
      e: passive("mismatch1", "Mismatch", stat("fire_damage_+%", 10)),
      f: passive("rebuild1", "Rebuildable", stat("shock_chance_+%", 15)),
      g: passive("tree_only_oracle", "Hidden By Tree Rule", stat("x", 1)),
    },
    mods: { ShockChance1: { text: "(51-60)% increased chance to [Shock]", stats: [{ id: "shock_chance_+%" }] } },
    pob,
    pobNote: note,
  } as unknown as RawExport;
}

const tree = (): PobTree => ({
  version: "1_0",
  nodes: {
    oracle_duration_physical6: { text: "35% increased Physical Damage", oracle: true },
    physical37: { text: "4% increased Skill Speed; 25% increased Physical Damage", oracle: false },
    DeliriumAnoint_GrowingPeril: { text: "Gain Peril as you take hits", oracle: false },
    mismatch1: { text: "99% increased Fire Damage", oracle: false },
    tree_only_oracle: { text: "Something", oracle: true },
  },
});

const drops = () => ({ ascendancies: {}, passives: {}, classes: {} });

describe("passive access", () => {
  it("is Oracle only by the tree's unlock rule or the id, off the tree by the id, else normal", () => {
    expect(passiveAccess("oracle_bleed1", false)).toBe("oracle only");
    expect(passiveAccess("anything", true)).toBe("oracle only");
    // Dimensional Weakspot's id has no underscore, and the tree has no Oracle rule for it.
    expect(passiveAccess("oracle12", false)).toBe("oracle only");
    expect(passiveAccess("oraclefoo", false)).toBe("normal");
    expect(passiveAccess("DeliriumAnoint_GrowingPeril", false)).toBe("off the tree");
    expect(passiveAccess("physical37", false)).toBe("normal");
    expect(passiveAccess(undefined, false)).toBe("normal");
  });
});

describe("passive text from Path of Building's tree", () => {
  const { passives, passiveText } = buildAscendancyTables(raw(tree()), drops());
  const by = Object.fromEntries(passives.map((p) => [p.name, p]));

  it("takes the effect text from the tree and marks how each passive can be taken", () => {
    expect(by["Battle Fever"]).toMatchObject({ access: "normal", text: "4% increased Skill Speed; 25% increased Physical Damage" });
    expect(by["Deadly Thorns"]).toMatchObject({ access: "oracle only", text: "35% increased Physical Damage" });
    expect(by["Growing Peril"]).toMatchObject({ access: "off the tree", text: "Gain Peril as you take hits" });
    expect(by["Hidden By Tree Rule"]!.access).toBe("oracle only");
  });

  it("falls back to the rebuilt wording where the tree has nothing, and to no text where neither has", () => {
    expect(by["Rebuildable"]!.text).toBe("15% increased chance to Shock");
    expect(by["Wordless"]!.text).toBeNull();
  });

  it("counts a tree text whose numbers disagree with the export, and doesn't use it", () => {
    expect(by["Mismatch"]!.text).toBeNull();
    expect(passiveText).toMatchObject({ total: 7, fromPob: 4, rebuilt: 1, none: 2, disagreements: 1, pobVersion: "1_0" });
  });

  it("still builds, with the old wording and a note, when no tree could be had", () => {
    const r = buildAscendancyTables(raw(null, "Path of Building has no tree 1_0 (404)"), drops());
    expect(r.passiveText).toMatchObject({ fromPob: 0, pobVersion: null, rebuilt: 1, note: "Path of Building has no tree 1_0 (404)" });
    const names = Object.fromEntries(r.passives.map((p) => [p.name, p]));
    expect(names["Battle Fever"]!.text).toBeNull();
    // The id prefixes still mark access without the tree.
    expect(names["Deadly Thorns"]!.access).toBe("oracle only");
    expect(names["Growing Peril"]!.access).toBe("off the tree");
  });
});

describe("passives that share a name", () => {
  const pair = { ...raw(null).passives, x: passive("bleed53__", "Strike True", { a: 1 }), y: passive("accuracy48", "Strike True", { b: 2 }), z: passive("accuracy48b", "Strike True", { b: 2 }) };
  const r = buildAscendancyTables({ ...raw(null), passives: pair } as RawExport, drops());

  it("keeps both when their effects differ and drops a true duplicate", () => {
    expect(r.passives.filter((p) => p.name === "Strike True")).toHaveLength(2);
  });

  it("returns both for a lookup by name", () => {
    const out = new GameTables({ ...(mini as unknown as GameTablesFile), tables: { ...(mini as unknown as GameTablesFile).tables, passives: r.passives } }).query({ table: "passives", name: "Strike True" });
    expect(out).toContain("2 passives are named");
    expect(out.match(/Strike True \(passives\)/g)).toHaveLength(2);
  });
});

describe("liquid emotions", () => {
  const base = (name: string, drop: number, release = "released") => ({ name, drop_level: drop, release_state: release, properties: { description: "Augments a [Rarity|Rare] Jewel", directions: "Use at The Withered Willow.\r\nRight click." } });
  const bases = {
    "Metadata/Items/Currency/DistilledEmotion1": base("Diluted Liquid Ire", 1),
    "Metadata/Items/Currency/DistilledEmotion4": base("Liquid Paranoia", 1),
    "Metadata/Items/Currency/DistilledEmotion8": base("Concentrated Liquid Fear", 69),
    "Metadata/Items/Currency/DistilledEmotion9": base("Concentrated Liquid Test", 73, "unreleased"),
    "Metadata/Items/Currency/EndgameDistilledEmotion1": base("Potent Liquid Melancholy", 65),
    "Metadata/Items/Currency/DistilledEmotionTimeLost1": base("Ancient Diluted Liquid Ire", 1),
    "Metadata/Items/Currency/DistilledEmotionTimeLost4": base("Ancient Liquid Paranoia", 1),
    "Metadata/Items/Currency/EndgameDistilledEmotionTimeLost1": base("Ancient Potent Liquid Melancholy", 65),
    "Metadata/Items/Currency/Orb": base("Chaos Orb", 1),
  } as unknown as RawExport["baseNames"];

  it("has one row per emotion with its tier, the Time-Lost version attached and unreleased ones dropped", () => {
    const d: Record<string, number> = {};
    const rows = buildEmotions(bases, d);
    expect(rows.map((r) => r.name)).toEqual(["Concentrated Liquid Fear", "Diluted Liquid Ire", "Liquid Paranoia", "Potent Liquid Melancholy"]);
    expect(rows.find((r) => r.name === "Diluted Liquid Ire")).toMatchObject({ emotion: "Ire", tier: "Diluted", dropLevel: 1, ancientName: "Ancient Diluted Liquid Ire" });
    expect(rows.find((r) => r.name === "Liquid Paranoia")).toMatchObject({ emotion: "Paranoia", tier: "Standard" });
    expect(rows.find((r) => r.name === "Concentrated Liquid Fear")!.ancientName).toBeNull();
    expect(rows[0]!.effect).toBe("Augments a Rare Jewel. Use at The Withered Willow.");
    expect(d).toEqual({ "unreleased emotion": 1 });
  });
});

describe("querying passives", () => {
  const tables = new GameTables(mini as unknown as GameTablesFile);

  it("leaves Oracle-only passives out of a list unless asked, and says how many and why", () => {
    const r = tables.query({ table: "passives", where: [{ field: "kind", op: "equals", value: "notable" }], limit: 100 });
    expect(r).not.toContain("Deadly Thorns");
    expect(r).toContain("Battle Fever");
    expect(r).toMatch(/Left out: 1 Oracle-only passive.*only an Oracle with The Unseen Path/);
    expect(r).toContain("Growing Peril | notable | NOT ON THE TREE");
  });

  it("counts the same way, with the note", () => {
    const r = tables.query({ table: "passives", count: true });
    expect(r).toContain("Left out: 1 Oracle-only");
    expect(r).toMatch(/: 11 rows/);
  });

  it("shows them when asked by access, by exact name, or when the player is an Oracle", () => {
    expect(tables.query({ table: "passives", where: [{ field: "access", op: "equals", value: "oracle only" }] })).toMatch(/Deadly Thorns \| notable \| ORACLE ONLY \(hidden/);
    expect(tables.query({ table: "passives", name: "Deadly Thorns" })).toContain("access: ORACLE ONLY (a hidden passive: only an Oracle with The Unseen Path can take it; no other class can)");
    expect(tables.query({ table: "passives" }, { playerClasses: ["Oracle"] })).toContain("Deadly Thorns");
    // The log can give the ascendancy name alone, or the class with the ascendancy.
    expect(tables.query({ table: "passives" }, { playerClasses: ["Druid", "Oracle"] })).not.toContain("Left out");
    const other = tables.query({ table: "passives" }, { playerClasses: ["Mercenary"] });
    expect(other).not.toContain("Deadly Thorns");
    expect(other).toContain("this Mercenary");
  });

  it("says how many passives a text search can't see", () => {
    const r = tables.query({ table: "passives", where: [{ field: "text", op: "contains", value: "bleed" }] });
    expect(r).toMatch(/Incomplete: 5 of the 11 passives in scope have no effect text/);
    expect(r).toContain("may be missing passives");
    // No note when every passive in scope has text.
    expect(tables.query({ table: "passives", where: [{ field: "text", op: "contains", value: "bleed" }, { field: "name", op: "equals", value: "Battle Fever" }] })).not.toContain("Incomplete");
    // And none for a filter that isn't on text.
    expect(tables.query({ table: "passives", where: [{ field: "kind", op: "equals", value: "keystone" }] })).not.toContain("Incomplete");
  });

  it("takes an empty value for 'equals' as 'has no value', and has isEmpty and hasValue", () => {
    const none = tables.query({ table: "passives", where: [{ field: "ascendancy", op: "equals", value: "" }], count: true });
    expect(none).toContain("ascendancy is empty");
    // Ten have none, one of them Oracle-only and so left out of the count.
    expect(none).toMatch(/: 9 rows/);
    expect(tables.query({ table: "passives", where: [{ field: "ascendancy", op: "equals" }], count: true })).toMatch(/: 9 rows/);
    expect(tables.query({ table: "passives", where: [{ field: "ascendancy", op: "isEmpty" }], count: true })).toMatch(/: 9 rows/);
    expect(tables.query({ table: "passives", where: [{ field: "ascendancy", op: "hasValue" }], count: true })).toMatch(/: 2 rows/);
    expect(tables.query({ table: "passives", where: [{ field: "text", op: "isEmpty" }], count: true })).toMatch(/: 5 rows/);
  });

  it("says plainly that ordinary notables can be instilled when a query filters on the off-the-tree ones", () => {
    const r = tables.query({ table: "passives", where: [{ field: "access", op: "equals", value: "off the tree" }] });
    expect(r).toContain("Growing Peril");
    expect(r).toMatch(/Most ordinary passive-tree notables can be instilled onto an amulet as well/);
    expect(r).toContain("search the normal notables too");
    expect(tables.query({ table: "passives", name: "Growing Peril" })).toContain("Ordinary tree notables can be instilled too");
    expect(tables.query({ table: "passives", where: [{ field: "access", op: "equals", value: "normal" }] })).not.toContain("Most ordinary");
  });

  it("counts liquid emotions from the data: 13, with their tiers", () => {
    expect(tables.query({ table: "emotions", count: true })).toMatch(/: 13 rows/);
    const by = tables.query({ table: "emotions", group_by: "tier" });
    expect(by).toContain("Diluted: 3");
    expect(by).toContain("Standard: 4");
    expect(by).toContain("Concentrated: 3");
    expect(by).toContain("Potent: 3");
    expect(tables.query({ table: "emotions", name: "Liquid Despair" })).toContain("ancientName: Ancient Liquid Despair");
  });
});

describe("the player's Stun Threshold definition", () => {
  const keywords = [
    { name: "Player Stun Threshold", definition: "Your base Stun Threshold is equal to your maximum Life." },
    { name: "Freeze Threshold", definition: "Other." },
  ];
  const mods = (...texts: string[]) => Object.fromEntries(texts.map((text, i) => [`m${i}`, { text }]));

  it("says that flat and increased modifiers count too, when the modifier data has both", () => {
    const [stun, other] = withStunThresholdModifiers(keywords, mods("+(8-13) to [StunThreshold|Stun Threshold]", "(20-30)% increased [StunThreshold|Stun Threshold]"));
    expect(stun!.definition).toContain("Your base Stun Threshold is equal to your maximum Life. Maximum Life is only the base");
    expect(stun!.definition).toContain("X% increased Stun Threshold");
    expect(other).toEqual(keywords[1]);
  });

  it("leaves the definition alone when the data doesn't have both kinds", () => {
    expect(withStunThresholdModifiers(keywords, mods("+(8-13) to [StunThreshold|Stun Threshold]"))).toEqual(keywords);
    expect(withStunThresholdModifiers(keywords, mods())).toEqual(keywords);
  });
});

describe("the first search finds a keyword by its term without the qualifier", () => {
  const file = structuredClone(mini) as unknown as GameTablesFile;
  file.tables.keywords.push(
    { name: "Player Stun Threshold", definition: "Your base Stun Threshold is equal to your maximum Life." },
    { name: "Enemy Stun Threshold", definition: "The lower an enemy's Stun Threshold, the less Stun buildup is needed." },
    { name: "Player Heavy Stun", definition: "Players usually cannot be Heavily Stunned." },
  );
  const tables = new GameTables(file);
  const names = (q: string) => tables.contextFor(q)?.entries.map((e) => e.name) ?? [];

  it("prefers the player's for 'my' and 'I', the enemy's for enemies, and shows both otherwise", () => {
    expect(names("how is my stun threshold worked out?")).toEqual(["Player Stun Threshold"]);
    expect(names("what stun threshold do I have")).toEqual(["Player Stun Threshold"]);
    expect(names("how do I lower a boss's stun threshold")).toEqual(["Enemy Stun Threshold"]);
    expect(names("what is stun threshold").sort()).toEqual(["Enemy Stun Threshold", "Player Stun Threshold"]);
  });

  it("still finds a keyword by its full name, and doesn't trigger on a single everyday word", () => {
    expect(names("what is the player stun threshold")).toContain("Player Stun Threshold");
    expect(names("is my heavy attack good")).toEqual([]);
    expect(names("my stun is annoying")).toEqual([]);
  });
});

describe("looking a name up without a table, and a skill's recommended supports (#98)", () => {
  const tables = new GameTables(mini as unknown as GameTablesFile);

  it("searches every table and says which table each hit came from", () => {
    const r = tables.query({ name: "Brutality II" });
    expect(r).toContain('found in the skills table');
    expect(r).toContain("[table: skills]");
    const many = tables.query({ name: "Spark" });
    expect(many).toContain("[table: skills]");
    expect(() => tables.query({ name: "Zzzz Nothing" })).toThrow(/Nothing in any table/);
    expect(() => tables.query({})).toThrow(/Unknown table/);
  });

  it("describes each recommended support with what it does and costs, in the game's order, and says the order isn't a ranking", () => {
    const r = tables.query({ table: "skills", name: "Bloodied Blade" });
    expect(r).toContain("The order is not a ranking for this player's build");
    expect(r).toMatch(/- Rapid Attacks I: /);
    expect(r).toMatch(/10 of 15 shown/);
    expect(r.indexOf("- Rapid Attacks I")).toBeLessThan(r.indexOf("- Vampirism"));
    expect(r).not.toMatch(/\nrecommendedSupports:/);
  });

  it("marks a support the player named in the conversation as already in use", () => {
    const r = tables.query({ table: "skills", name: "Bloodied Blade" }, { playerText: "I have rapid attacks 1 and open wound on it.\nwhat else?" });
    expect(r).toMatch(/- Rapid Attacks I \[ALREADY IN USE/);
    expect(r).toMatch(/- Open Wound \[ALREADY IN USE/);
    expect(r).not.toMatch(/- Vampirism \[ALREADY/);
  });

  it("says the maximum and the orbs for a skill with no gem attached, and that the player's number isn't known", () => {
    const r = tables.query({ table: "skills", name: "Spark" });
    expect(r).toContain("the player's number for this gem isn't known");
    expect(r).toContain("Perfect Jeweller's Orb: 5");
  });

  it("summarises a support: effect, drawback, cost", () => {
    const row = { name: "Brutality II", stats: "Supported Skills Gain 30% of Damage as Extra Physical Damage; Supported Skills deal 50% less Elemental Damage", costMultiplier: 120 };
    expect(supportSummary(row)).toBe("Gain 30% of Damage as Extra Physical Damage. Drawback: 50% less Elemental Damage. cost multiplier 120%");
    expect(supportSummary({ name: "Efficiency", stats: "Supported Skills have 30% less Cost", costMultiplier: 100 })).toBe("30% less Cost");
  });
});
