import { describe, expect, it } from "vitest";
import mini from "../testdata/mini-game-tables.json";
import { TABLE_DEFS, TABLE_NAMES, type GameTablesFile } from "./tables";
import { buildGameTables, passiveText, plain, plainDefinition, statTemplates, type RawExport } from "./tablesBuild";
import { GameTables, nameKey } from "./tablesQuery";

// A small export with one of each kind of thing the build has to leave out.

const league = (mechanic: string) => [{ file: `Metadata/Terrain/Gallows/Leagues/${mechanic}/graph.dgr` }];

const area = (id: string, name: string, o: Record<string, unknown> = {}) => ({
  id,
  name,
  act: 1,
  area_level: 5,
  has_waypoint: false,
  is_town: false,
  bosses: [],
  connections: [],
  tags: [],
  parent_town: null,
  ...o,
});

const gem = (id: string, name: string, o: Record<string, unknown> = {}) => ({
  base_item: { display_name: name, id, release_state: "released" },
  color: "r",
  crafting_level: 4,
  gem_type: "active",
  grants_skills: [`${name.replace(/\W/g, "")}Player`],
  recommended_supports: [],
  requirement_weights: { strength: 100, dexterity: 0, intelligence: 0 },
  support_text: null,
  tags: ["strength", "attack", "area"],
  ...o,
});

const skill = (o: Record<string, unknown> = {}) => ({
  active_skill: { description: "Hits [Critical|Critical Hits] hard." },
  cast_time: 1000,
  per_level: { "1": { costs: { Mana: 5 } }, "20": { costs: { Mana: 56 } } },
  stat_sets: [{ label: null, per_level: { "1": { stat_text: { a: "Deals 1 to 10 [Lightning] Damage" } }, "20": { stat_text: { a: "Deals 11 to 216 [Lightning] Damage" } } }, static: { crit_chance: 900, quality_stats: [{ stat: "{base_projectile_speed_+%}% increased Projectile Speed", stats: { "base_projectile_speed_+%": 1500 } }] } }],
  static: {},
  ...o,
});

function raw(): RawExport {
  return {
    areas: {
      a: area("G1_town", "Clearfell Encampment", { has_waypoint: true, is_town: true }),
      b: area("G1_2", "Clearfell", { has_waypoint: true, connections: ["G1_town", "G1_9", "G4_12", "HideoutCave"] }),
      c: area("G1_9", "The Grelwood"),
      d: area("G4_12", "[DNT-UNUSED] Precursor Forge", { act: 4, has_waypoint: true }),
      e: area("Programming", "Programming World", { act: 3, has_waypoint: true }),
      f: area("G_login", "Login Scene", { is_town: true }),
      g: area("HideoutCave", "Submerged Hideout", { act: 1 }),
      h: area("MapHideoutPrison_Claimable", "Prison Hideout", { act: 10, tags: ["map"] }),
      i: area("G2_3a", "The Halani Gates", { act: 2 }),
      j: area("G2_3", "The Halani Gates", { act: 2, has_waypoint: true }),
      k: area("G2_3s", "The Halani Gates", { act: 2 }),
      l: area("G1_WorldMap", "Act 1"),
      m: area("G_Endgame_Town", "The Ziggurat Refuge", { act: 10, has_waypoint: true, is_town: true }),
      n: area("MapBloomingField", "Blooming Field", { act: 10, tags: ["map"], area_level: 65 }),
      o: area("Abyss_Hub", "The Well of Souls", { act: 2, has_waypoint: true, parent_town: "G2_town", topologies: league("Abyss") }),
      p: area("G2_town", "The Ardura Caravan", { act: 2, has_waypoint: true, is_town: true, connections: ["Abyss_Intro"] }),
      r: area("Abyss_Intro", "Lightless Passage", { act: 2, connections: ["Abyss_Hub"], topologies: league("Abyss") }),
      s: area("Conquerors_FaridunQimah", "Arid Reservoir", { act: 2, parent_town: "G2_town", topologies: league("Conquerors") }),
      t: area("Sanctum_1", "Trial of the Sekhemas", { act: 2, topologies: league("Sanctum") }),
      u: area("IncursionHub", "Vaal Ruins", { act: 3, has_waypoint: true, topologies: league("Incursion") }),
      v: area("IncursionHubEndgame", "Vaal Ruins", { act: 10, has_waypoint: true, topologies: league("Incursion") }),
      q: area("", " ", {}),
    },
    gems: {
      "Metadata/Items/Gem/SkillGemSpark": gem("Metadata/Items/Gem/SkillGemSpark", "Spark", { recommended_supports: ["Metadata/Items/Gems/SupportGemBrutalityTwo"], color: "b", tags: ["intelligence", "spell", "projectile"] }),
      "Metadata/Items/Gem/SkillGemDnt": gem("Metadata/Items/Gem/SkillGemDnt", "[DNT] Corrupted Boil"),
      "Metadata/Items/Gems/ReservationSkillGemUnknown1": gem("Metadata/Items/Gems/ReservationSkillGemUnknown1", "Coming Soon"),
      "Metadata/Items/Gem/SkillGemPlaytestAttack": gem("Metadata/Items/Gem/SkillGemPlaytestAttack", "Playtest Attack"),
      "Metadata/Items/Gem/SkillGemOld": gem("Metadata/Items/Gem/SkillGemOld", "Old One", { base_item: { display_name: "Old One", id: "x", release_state: "unreleased" } }),
      "Metadata/Items/Gem/SkillGemParry": gem("Metadata/Items/Gem/SkillGemParry", "Parry", { crafting_level: 0 }),
      "Metadata/Items/Gem/SkillGemParryDagger": gem("Metadata/Items/Gem/SkillGemParryDagger", "Parry", { crafting_level: 0 }),
      "Metadata/Items/Gems/UniqueSkillGemHeraldOfIce": gem("Metadata/Items/Gems/UniqueSkillGemHeraldOfIce", "Herald of Ice", { crafting_level: 0, grants_skills: ["HeraldOfIcePlayer"] }),
      "Metadata/Items/Gems/SkillGemHeraldOfIce": gem("Metadata/Items/Gems/SkillGemHeraldOfIce", "Herald of Ice", { crafting_level: 4, gem_type: "spirit", grants_skills: ["HeraldOfIcePlayer"] }),
      "Metadata/Items/Gems/SupportGemBrutalityTwo": gem("Metadata/Items/Gems/SupportGemBrutalityTwo", "Brutality II", { gem_type: "support", support_text: "Supports any Skill that deals damage.", tags: ["support", "physical"], grants_skills: ["SupportBrutalityPlayerTwo"] }),
    } as unknown as RawExport["gems"],
    skills: {
      SparkPlayer: skill({ static: { cooldown: 6000 } }),
      ParryPlayer: skill(),
      HeraldOfIcePlayer: skill({ static: { reservations: { spirit: 30 } }, per_level: { "1": {}, "20": {} } }),
      SupportBrutalityPlayerTwo: {
        is_support: true,
        per_level: { "1": {} },
        stat_sets: [{ id: "x", label: null, per_level: { "1": {} }, static: { stat_text: { a: "Supported Skills [Gain] 30% of Damage as Extra [Physical] Damage" } } }],
        static: { cost_multiplier: 120 },
        support_gem: { allowed_types: ["Hit"], excluded_types: null },
      },
    } as unknown as RawExport["skills"],
    keywords: {
      A: { term: "Kalguuran Support Gem Limit", definition: "Limited by level:\r\nLevel 1+: 1\r\nLevel 17+: 2" },
      B: { term: "", definition: "" },
      C: { term: "Pin", definition: "A [Pin|Pinned] enemy can't move.\r\n\r\nSecond paragraph." },
      D: { term: "pin", definition: "again" },
      E: { term: "Spirit Of The Fox", definition: "DNT-UNUSED Players possessed" },
    },
    augments: {
      "Metadata/Items/SoulCores/AmanamusGaze": { type_name: "[AbyssalEye|Abyssal Eye]", required_level: 60, limit: "1", categories: { Boots: { stat_text: ["1% increased [Movement|Movement Speed]"], bonded_stat_text: ["Bonded text"] } } },
      "Metadata/Items/Runes/Empty": { type_name: "[Rune|Rune]", categories: {} },
    },
    baseNames: { "Metadata/Items/SoulCores/AmanamusGaze": { name: "Amanamu's Gaze", release_state: "released" }, "Metadata/Items/Runes/Empty": { name: "Empty Rune" } },
    uniques: {
      "0": { id: "Bramblejack", name: "Bramblejack", item_class: "Body Armour" },
      "1": { id: "BramblejackAlt", name: "Bramblejack", item_class: "Body Armour", is_alternate_art: true },
      "2": { id: "x", name: "Bramblejack", item_class: "Body Armour" },
    },
    ascendancies: {
      Witch1: { name: "Infernalist", character: ["m", "Witch"], disabled: false },
      Witch9: { name: "[DNT-UNUSED] Gone", character: ["m", "Witch"], disabled: false },
      Marauder1: { name: "[DNT-UNUSED] Bait Fisher", character: ["m", "Marauder"], disabled: false },
    } as unknown as RawExport["ascendancies"],
    characters: [
      { name: "Witch", base_stats: { strength: 7, dexterity: 7, intelligence: 15, life: 16, mana: 30 } },
      { name: "Marauder", base_stats: { strength: 15, dexterity: 7, intelligence: 7, life: 16, mana: 30 } },
    ],
    passives: {
      "1": { name: "Shock Chance", is_keystone: false, is_notable: true, stats: { "shock_chance_+%": 15 } },
      "2": { name: "Altered Flesh", ascendancy: "Witch1", is_keystone: false, is_notable: true, stats: { "shock_chance_+%": -10 } },
      "3": { name: "Mystery", is_keystone: false, is_notable: true, stats: { "shock_chance_+%": 5, no_such_stat: 1 } },
      "4": { name: "Ghost", ascendancy: "Witch9", is_keystone: false, is_notable: true, stats: {} },
      "5": { name: "Plain", is_keystone: false, is_notable: false, stats: {} },
      "6": { name: "Zealot's Oath", is_keystone: true, is_notable: false, stats: { keystone_zealots_oath: 1 } },
      "7": { name: "Start", ascendancy: "Witch1", is_keystone: false, is_notable: true, is_ascendancy_starting_node: true, stats: {} },
    },
    mods: { ShockChance1: { text: "(51-60)% increased chance to [Shock]", stats: [{ id: "shock_chance_+%" }] } },
  };
}

const build = (): GameTablesFile => buildGameTables(raw(), "1.0.0.4", "test");

describe("text cleaning", () => {
  it("turns the game's markup into plain words", () => {
    expect(plain("[Critical|Critical Hit] and [Cold]\r\nDamage")).toBe("Critical Hit and Cold Damage");
    expect(plainDefinition("Limited:\r\nLevel 1+: 1\r\nLevel 17+: 2\r\n\r\nNext para that\r\nwraps")).toBe("Limited: Level 1+: 1; Level 17+: 2 Next para that wraps");
  });
});

describe("areas", () => {
  const { tables, dropped } = build();
  const names = tables.areas.map((a) => a.name);

  it("leaves out developer, login, hideout, world-map and unnamed entries, each by a counted rule", () => {
    expect(names).not.toContain("[DNT-UNUSED] Precursor Forge");
    expect(names).not.toContain("Programming World");
    expect(names).not.toContain("Login Scene");
    expect(names).not.toContain("Submerged Hideout");
    expect(names).not.toContain("Prison Hideout");
    expect(names).not.toContain("Act 1");
    expect(dropped.areas).toMatchObject({ "hideout": 2, "developer name ([DNT...])": 1, "no name": 1 });
  });

  it("keeps one row for a place with several ids, the one with the waypoint", () => {
    const gates = tables.areas.filter((a) => a.name === "The Halani Gates");
    expect(gates).toHaveLength(1);
    expect(gates[0]).toMatchObject({ id: "G2_3", waypoint: true });
  });

  it("tells campaign, side, endgame and map areas apart and finds the towns", () => {
    const kind = (n: string) => tables.areas.find((a) => a.name === n)?.kind;
    expect(kind("Clearfell")).toBe("campaign");
    expect(kind("The Well of Souls")).toBe("side");
    expect(kind("The Ziggurat Refuge")).toBe("endgame");
    expect(kind("Blooming Field")).toBe("map");
    expect(tables.areas.filter((a) => a.town).map((a) => a.name).sort()).toEqual(["Clearfell Encampment", "The Ardura Caravan", "The Ziggurat Refuge"]);
    expect(tables.areas.find((a) => a.name === "Blooming Field")?.act).toBeNull();
  });

  it("sets league instances apart from the areas of an act, keeping the fixed ones the campaign leads to", () => {
    const row = (n: string) => tables.areas.find((a) => a.name === n);
    expect(row("Arid Reservoir")).toMatchObject({ kind: "league", mechanic: "Conquerors of Wraeclast (Varric missions)", act: 2, parentTown: "The Ardura Caravan" });
    // League terrain, but reached from the town, directly or through another side area.
    expect(row("Lightless Passage")).toMatchObject({ kind: "side", act: 2, mechanic: null });
    expect(row("The Well of Souls")).toMatchObject({ kind: "side", act: 2 });
    // A waypoint in a campaign act is a place travelled to; the endgame twin is not.
    expect(tables.areas.filter((a) => a.name === "Vaal Ruins").map((a) => [a.kind, a.act, a.mechanic])).toEqual([
      ["side", 3, null],
      ["league", null, "Incursion"],
    ]);
    expect(row("Trial of the Sekhemas")).toMatchObject({ kind: "trial", act: 2, mechanic: "Trial of the Sekhemas" });
  });

  it("leaves league areas out of an act's lists and counts unless they are asked for", () => {
    const game = new GameTables(build());
    const act2 = { field: "act", op: "equals" as const, value: 2 };
    const without = game.countWhere("areas", [act2]);
    expect(game.countWhere("areas", [act2, { field: "kind", op: "equals", value: "league" }])).toBe(1);
    expect(game.countWhere("areas", [act2, { field: "name", op: "contains", value: "Reservoir" }])).toBe(1);
    const listed = game.query({ table: "areas", where: [act2] });
    expect(listed).toContain(`: ${without} rows`);
    expect(listed).toContain("Left out: 1 league mechanic area (not campaign areas): Arid Reservoir.");
    expect(game.query({ table: "areas", name: "Arid Reservoir" })).toContain("Conquerors of Wraeclast (Varric missions)");
  });

  it("resolves connected ids to names", () => {
    expect(tables.areas.find((a) => a.name === "Clearfell")?.connections).toEqual(["Clearfell Encampment", "The Grelwood"]);
    // Exits never name an area we dropped.
    for (const a of tables.areas) for (const to of a.connections as string[]) expect(to).not.toMatch(/DNT|Hideout$/);
    expect(tables.areas.find((a) => a.name === "The Well of Souls")?.parentTown).toBe("The Ardura Caravan");
  });
});

describe("skills", () => {
  const { tables, dropped } = build();
  const find = (n: string) => tables.skills.find((s) => s.name === n);

  it("leaves out unused, placeholder, test and unreleased gems and merges gems of one name", () => {
    const names = tables.skills.map((s) => s.name);
    expect(names).not.toContain("[DNT] Corrupted Boil");
    expect(names).not.toContain("Coming Soon");
    expect(names).not.toContain("Playtest Attack");
    expect(names).not.toContain("Old One");
    expect(names.filter((n) => n === "Parry")).toHaveLength(1);
    expect(names.filter((n) => n === "Herald of Ice")).toHaveLength(1);
    expect(dropped.skills!["another gem with the same name"]).toBe(2);
  });

  it("keeps the ordinary gem over a unique item's copy", () => {
    expect(find("Herald of Ice")).toMatchObject({ kind: "spirit", // a fixture gem of type spirit
     source: "gem", spirit: 30, reservation: "30 Spirit" });
    expect(find("Parry")?.source).toBe("weapon");
  });

  it("reads costs, levels, quality and recommendations from the export, with ids turned into names", () => {
    expect(find("Spark")).toMatchObject({
      kind: "skill",
      color: "blue",
      attribute: "Strength",
      tags: ["Spell", "Projectile"],
      castTime: 1,
      critChance: 9,
      cooldown: 6,
      manaCost: 5,
      manaCost20: 56,
      cost: "5 Mana at level 1, 56 at level 20",
      level1: "Deals 1 to 10 Lightning Damage",
      level20: "Deals 11 to 216 Lightning Damage",
      quality: "At 20% quality: 30% increased Projectile Speed",
      recommendedSupports: ["Brutality II"],
    });
  });

  it("gives each gem its tier and the uncut gem that cuts it, or neither when no uncut gem does", () => {
    expect(find("Spark")).toMatchObject({ tier: 4, cutFrom: "Uncut Skill Gem of level 4 or higher" });
    expect(find("Brutality II")).toMatchObject({ tier: 4, cutFrom: "Uncut Support Gem of level 4 or higher" });
    // A meta gem that isn't a persistent buff takes an Uncut Skill Gem, whatever its kind says.
    expect(find("Herald of Ice")).toMatchObject({ kind: "spirit", cutFrom: "Uncut Skill Gem of level 4 or higher" });
    expect(find("Parry")).toMatchObject({ tier: null, cutFrom: null });
  });

  it("cuts a persistent buff from an Uncut Spirit Gem", () => {
    const data = raw();
    data.gems["Metadata/Items/Gem/SkillGemSpark"]!.tags = ["intelligence", "buff", "persistent"];
    expect(buildGameTables(data, "1.0", "test").tables.skills.find((s) => s.name === "Spark")?.cutFrom).toBe("Uncut Spirit Gem of level 4 or higher");
  });

  it("describes a support by what it supports and its effect, and says nothing about levels it doesn't have", () => {
    expect(find("Brutality II")).toMatchObject({ kind: "support", costMultiplier: 120, appliesTo: ["Hit"], stats: "Supported Skills Gain 30% of Damage as Extra Physical Damage", level1: null, level20: null });
  });
});

describe("the smaller tables", () => {
  const { tables, dropped } = build();

  it("keywords: no empty, developer or repeated entries, line breaks kept as separators", () => {
    expect(tables.keywords.map((k) => k.name)).toEqual(["Kalguuran Support Gem Limit", "Pin"]);
    expect(tables.keywords[0]!.definition).toBe("Limited by level: Level 1+: 1; Level 17+: 2");
    expect(tables.keywords[1]!.definition).toBe("A Pinned enemy can't move. Second paragraph.");
    expect(dropped.keywords).toMatchObject({ "no term or no definition": 1, "same term twice": 1, "developer name or text ([DNT...])": 1 });
  });

  it("augments: named from the base item, with the category effects and the bonded text", () => {
    expect(tables.augments).toEqual([{ name: "Amanamu's Gaze", type: "Abyssal Eye", requiredLevel: 60, limit: "1", appliesTo: ["Boots"], effects: "Boots: 1% increased Movement Speed (bonded: Bonded text)" }]);
    expect(dropped.augments).toMatchObject({ "no effects": 1 });
  });

  it("uniques: one row per name, no alternate art", () => {
    expect(tables.uniques).toEqual([{ name: "Bramblejack", class: "Body Armour", base: null, source: null, implicits: [], mods: [] }]);
  });

  it("ascendancies and classes: unused ones and classes without a released ascendancy are left out", () => {
    expect(tables.ascendancies.map((a) => a.name)).toEqual(["Infernalist"]);
    expect(tables.classes.map((c) => c.name)).toEqual(["Witch"]);
    expect(tables.classes[0]).toMatchObject({ primaryAttribute: "Intelligence", ascendancies: ["Infernalist"] });
    expect(dropped.classes).toMatchObject({ "no released ascendancy": 1 });
  });

  it("passives: keystones, notables and small ones, from used ascendancies, with wording from item modifiers", () => {
    const byName = Object.fromEntries(tables.passives.map((p) => [p.name, p]));
    expect(Object.keys(byName).sort()).toEqual(["Altered Flesh", "Mystery", "Plain", "Shock Chance", "Zealot's Oath"]);
    expect(byName["Plain"]).toMatchObject({ kind: "small" });
    expect(byName["Shock Chance"]).toMatchObject({ kind: "notable", ascendancy: null, text: "15% increased chance to Shock" });
    expect(byName["Altered Flesh"]).toMatchObject({ ascendancy: "Infernalist", class: "Witch", text: "10% reduced chance to Shock" });
    // One stat has no wording: say nothing rather than half the effect.
    expect(byName["Mystery"]!.text).toBeNull();
    expect(byName["Zealot's Oath"]).toMatchObject({ kind: "keystone", text: null });
    expect(tables.ascendancies[0]!.notables).toEqual(["Altered Flesh"]);
  });

  it("templates: one number per stat line, and a negative value flips the wording", () => {
    const t = statTemplates({
      a: { text: "(5-10)% increased Damage\n+(1-3) to Strength", stats: [{ id: "dmg" }, { id: "str" }] },
      b: { text: "Adds 1 to 5 Damage", stats: [{ id: "flat" }] },
      c: { text: "(5-10)% more Speed", stats: [{ id: "speed" }] },
    });
    expect(t.get("dmg")).toBe("{v}% increased Damage");
    expect(t.get("str")).toBe("+{v} to Strength");
    expect(t.has("flat")).toBe(false);
    expect(passiveText({ speed: -8 }, t)).toBe("8% less Speed");
  });
});

describe("the tables file", () => {
  it("stays small", () => {
    expect(JSON.stringify(mini).length).toBeLessThan(100_000);
  });
  it("has every table the definitions name, and every row has every field's name only", () => {
    for (const table of TABLE_NAMES) {
      const rows = (mini as unknown as GameTablesFile).tables[table];
      expect(rows.length, table).toBeGreaterThan(0);
      for (const row of rows) for (const key of Object.keys(row)) expect(Object.keys(TABLE_DEFS[table].fields), `${table}.${key}`).toContain(key);
    }
  });
});

describe("GameTables", () => {
  const tables = new GameTables(mini as unknown as GameTablesFile);

  it("matches names in the ways players differ", () => {
    expect(nameKey("Zealot's Oath")).toBe(nameKey("zealots oath"));
    expect(nameKey("Brutality II")).toBe(nameKey("brutality 2"));
    expect(tables.find("efficiency ii", "skills")[0]?.row.name).toBe("Efficiency II");
    expect(tables.find("Efficiency 2", "skills")[0]?.row.name).toBe("Efficiency II");
    expect(tables.find("Stuns")[0]?.row.name).toBe("Stun");
    expect(tables.find("bloodied blades", "skills")).toHaveLength(1);
  });

  it("looks up one full entry by name and says when there is none, with close names", () => {
    const text = tables.query({ table: "skills", name: "war banner" });
    expect(text).toContain("Game data 1.0.0.4");
    expect(text).toContain("War Banner (skills)");
    expect(text).toContain("reservation: 30 Spirit");
    expect(() => tables.query({ table: "skills", name: "Spork" })).toThrow(/No skills entry is named "Spork"/);
    expect(() => tables.query({ table: "skills", name: "Brutalty II" })).toThrow(/Close names: .*Brutality/);
  });

  it("gives every tier when the name has none", () => {
    const text = tables.query({ table: "skills", name: "Brutality" });
    expect(text).toContain('"Brutality" has tiers: Brutality I, Brutality II');
    expect(text).toContain("25% of Damage");
    expect(text).toContain("30% of Damage");
  });

  it("counts, groups, filters and sorts in code", () => {
    expect(tables.query({ table: "areas", where: [{ field: "town", op: "isTrue" }], count: true })).toContain(": 7 rows");
    const perAct = tables.query({ table: "areas", where: [{ field: "waypoint", op: "isTrue" }, { field: "act", op: "atMost", value: 6 }], group_by: "act" });
    expect(perAct).toContain("101 rows in 6 groups");
    expect(perAct).toMatch(/\n1: 14\n2: 22\n3: 20\n4: 20\n5: 17\n6: 8$/);
    const supports = tables.query({ table: "skills", where: [{ field: "kind", op: "equals", value: "support" }, { field: "appliesTo", op: "contains", value: "hit" }], fields: ["name", "costMultiplier"], sort: "-name", limit: 2 });
    expect(supports).toMatch(/rows, showing the first 2/);
    expect(supports.split("\n")[2]!.startsWith("Vampirism") || supports.split("\n")[2]!.startsWith("Rapid")).toBe(false);
    expect(tables.query({ table: "skills", where: [{ field: "spirit", op: "atLeast", value: 30 }], fields: ["name", "spirit"] })).toContain("Herald of Ice | 30");
  });

  it("is forgiving about field and table names' case and says what is valid when input is wrong", () => {
    expect(tables.query({ table: "Areas", where: [{ field: "Waypoint", op: "ISTRUE" as never }], count: true })).toContain("rows");
    expect(() => tables.query({ table: "monsters" })).toThrow(/Unknown table "monsters". Tables: areas, skills/);
    expect(() => tables.query({ table: "areas", where: [{ field: "colour", op: "equals", value: 1 }] })).toThrow(/no field "colour". Fields: name, id, kind/);
    expect(() => tables.query({ table: "areas", where: [{ field: "name", op: "atLeast", value: 3 }] })).toThrow(/atLeast needs a number field/);
    expect(() => tables.query({ table: "areas", where: [{ field: "name", op: "isTrue" }] })).toThrow(/isTrue needs a yes\/no field/);
    expect(() => tables.query({ table: "areas", where: [{ field: "level", op: "like" as never, value: 3 }] })).toThrow(/Unknown op "like"/);
    expect(() => tables.query({ table: "areas", where: [{ field: "level", op: "equals" }] })).toThrow(/needs a value/);
  });

  it("caps long results and says so", () => {
    const text = tables.query({ table: "areas", fields: ["name", "connections"], limit: 100 });
    expect(text).toMatch(/110 rows, showing the first \d+ \(cut by (limit 100|output size)\)/);
    expect(text).toContain("Don't count the rows shown");
    expect(text.length).toBeLessThan(7500);
  });
});

describe("the first search", () => {
  const tables = new GameTables(mini as unknown as GameTablesFile);
  const names = (q: string) => tables.contextFor(q)?.entries.map((e) => e.name) ?? [];

  it("finds a gem, an area, a unique, a passive and a keyword by name, however it is written", () => {
    expect(names("what does brutality 2 do")).toEqual(["Brutality II"]);
    expect(names("how much spirit does War Banner reserve")).toEqual(["War Banner"]);
    expect(names("how do I get to the cemetery of the eternals")).toEqual(["Cemetery of the Eternals"]);
    expect(names("is Bramblejack good")).toEqual(["Bramblejack"]);
    expect(names("is Zealots Oath worth it")).toEqual([]); // not in the small test file
    expect(names("how do I reach clearfell")).toEqual(["Clearfell"]);
    expect(names("chaos inoculation and blood magic")).toEqual(expect.arrayContaining(["Chaos Inoculation", "Blood Magic"]));
  });

  it("gives all tiers when the question names none", () => {
    expect(names("what does brutality do")).toEqual(["Brutality I", "Brutality II"]);
  });

  it("stays quiet about everyday words that happen to be names, unless the question asks what they are", () => {
    expect(names("is pin worth using on my build")).toEqual([]);
    // A rule whose name the player only half says.
    expect(names("how many Kalguuran support gems can I use?")).toEqual(["Kalguuran Support Gem Limit"]);
    expect(names("how many support gems can I use")).toEqual([]);
    expect(names("does deep cuts stack with bleed")).toEqual([]);
    expect(names("how much spirit do I have")).toEqual([]);
    expect(names("what is pin")).toContain("Pin");
    expect(names("what is armour break")).toContain("Armour Break");
  });

  it("keeps the longest name where names overlap, and stays small", () => {
    const c = tables.contextFor("tell me about War Banner, Herald of Ice, Spark, Frost Bomb, Boneshatter and Bloodied Blade")!;
    expect(c.entries.length).toBeLessThanOrEqual(4);
    expect(c.text.length).toBeLessThan(2500);
  });

  it("returns nothing when no name is in the question", () => {
    expect(tables.contextFor("what is the best build for league start")).toBeUndefined();
  });
});

describe("supports for a persistent buff with no recommendations", () => {
  it("are listed with their Spirit, in a lookup and in the first search", () => {
    const file = structuredClone(mini) as unknown as GameTablesFile;
    const blank = Object.fromEntries(Object.keys(file.tables.skills[0]!).map((k) => [k, null]));
    file.tables.skills.push(
      { ...blank, name: "Arena Blood", kind: "skill", source: "ascendancy", tags: ["Buff", "Persistent"], appliesTo: [], excludes: [], recommendedSupports: [], description: "A buff." },
      { ...blank, name: "Feasting I", kind: "support", source: "gem", spirit: 15, tags: [], appliesTo: ["Persistent", "Buff", "AND"], excludes: [], recommendedSupports: [], description: "Supports Persistent Buff Skills, causing you to recover Life on kill while the Skill is active." },
    );
    const tables = new GameTables(file);
    expect(tables.query({ table: "skills", name: "Arena Blood" })).toContain("- Feasting I (15 Spirit): causing you to recover Life on kill");
    expect(tables.contextFor("which supports for Arena Blood")!.text).toContain("Feasting I (15 Spirit)");
    expect(tables.contextFor("what does Arena Blood do")!.text).not.toContain("Feasting I");
  });
});
