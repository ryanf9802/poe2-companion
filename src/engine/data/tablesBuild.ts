import { cleanText } from "./build";
import { socketOrbsFrom } from "../gem/sockets";
import { pobAgrees, type PobTree } from "./pobTree";
import { buildGameData, buildJewelData } from "./build";
import { weightFor } from "./gamedata";
import type { GameData } from "./types";
import { TABLE_NAMES, TABLE_SCHEMA, type GameTablesFile, type PassiveTextReport, type Row, type TableName } from "./tables";
import { choiceOptions, optionsFromText, rootNames, storeTree, type RawAtlas } from "./treeTables";
import type { PobUnique } from "./pobUniques";
import type { UniqueTextReport } from "./tables";
import { adjacency, type RawTree, type StoredTree } from "./trees";

// Turns the repoe-fork/poe2 export into the compact tables of decision 0022. Pure functions over parsed JSON: the download,
// the worker and the tests all call buildGameTables. Every cleaning rule counts what it removed, so the build can say.

// ---------------------------------------------------------------- raw shapes (only the fields we read)

interface RawArea {
  id: string;
  name: string;
  act: number;
  area_level: number;
  has_waypoint: boolean;
  is_town: boolean;
  bosses: string[];
  connections: string[];
  tags: string[];
  parent_town: string | null;
  topologies?: Array<{ file: string }> | null;
}

interface RawGem {
  base_item: { display_name: string; id: string; release_state: string };
  color: string;
  crafting_level: number;
  gem_type: "active" | "spirit" | "support";
  grants_skills: string[];
  is_lineage?: boolean;
  recommended_supports?: string[];
  requirement_weights: { dexterity: number; intelligence: number; strength: number };
  support_text: string | null;
  tags: string[];
}

interface RawStatSet {
  label: [string, string, boolean, boolean, boolean] | null;
  per_level: Record<string, { stat_text?: Record<string, string>; damage_multiplier?: number }>;
  static: {
    crit_chance?: number;
    damage_multiplier?: number;
    stat_text?: Record<string, string>;
    quality_stats?: Array<{ stat: string; stats: Record<string, number> }>;
  };
}

interface RawSkill {
  active_skill?: { description?: string; weapon_restrictions?: string[] };
  cast_time?: number;
  per_level: Record<string, { costs?: Record<string, number> | null; reservations?: Record<string, number> | null }>;
  stat_sets: RawStatSet[];
  static: { cooldown?: number; stored_uses?: number; cost_multiplier?: number; reservations?: Record<string, number> | null; attack_speed_multiplier?: number };
  support_gem?: { allowed_types: string[] | null; excluded_types: string[] | null };
}

interface RawKeyword {
  definition: string;
  term: string;
}

interface RawAugment {
  categories: Record<string, { stat_text?: string[]; bonded_stat_text?: string[] }>;
  limit?: string;
  required_level?: number;
  type_name: string;
}

interface RawUnique {
  id: string;
  name: string;
  item_class: string;
  is_alternate_art?: boolean;
}

interface RawAscendancy {
  name: string;
  character: [string, string, ...unknown[]];
  disabled: boolean;
}

interface RawCharacter {
  name: string;
  base_stats: { strength: number; dexterity: number; intelligence: number; life: number; mana: number };
}

interface RawPassive {
  id?: string;
  hash?: number;
  name: string;
  ascendancy?: string;
  is_keystone: boolean;
  is_notable: boolean;
  is_jewel_socket?: boolean;
  is_multiple_choice?: boolean;
  is_multiple_choice_option?: boolean;
  is_ascendancy_starting_node?: boolean;
  stats: Record<string, number>;
}

interface RawMod {
  text?: string | null;
  stats?: Array<{ id: string }>;
}

export interface RawExport {
  areas: Record<string, RawArea>;
  gems: Record<string, RawGem>;
  skills: Record<string, RawSkill>;
  keywords: Record<string, RawKeyword>;
  augments: Record<string, RawAugment>;
  /** The base items, for the names of runes and soul cores. */
  baseNames: Record<string, { name: string; item_class?: string; release_state?: string; drop_level?: number; properties?: { description?: string | null; directions?: string | null } | null }>;
  uniques: Record<string, RawUnique>;
  ascendancies: Record<string, RawAscendancy>;
  characters: RawCharacter[];
  passives: Record<string, RawPassive>;
  /** The main passive tree's groups (with each passive's connections) and class start nodes, for routes and the choices of ascendancies. */
  passiveGroups?: RawTree["groups"];
  passiveRoots?: number[];
  /** The atlas passive tree (Atlas.json), when it could be had. */
  atlas?: RawAtlas | null;
  /** Item modifiers, for the wording of passive effects (the export's own stat translations for passives are empty). */
  mods: Record<string, RawMod>;
  /** Which passives each Time-Lost jewel modifier grants to (Path of Building's nodeType: 1 small, 2 notable), by modifier id. */
  pobJewelNodes?: Record<string, number> | null;
  pobJewelNote?: string;
  /** Path of Building's unique items (text only), when they could be had. */
  pobUniques?: PobUnique[];
  /** Why they could not, or how current they are. */
  pobUniquesNote?: string;
  /** Path of Building's passive tree for this game version, when it could be had (decision 0022). */
  pob?: PobTree | null;
  /** Why `pob` is missing, for the build log. */
  pobNote?: string;
}

// ---------------------------------------------------------------- helpers

type Drops = Record<string, number>;
const drop = (drops: Drops, rule: string): void => {
  drops[rule] = (drops[rule] ?? 0) + 1;
};

/** Plain text from the game's markup: "[Critical|Critical Hit]" becomes "Critical Hit", line breaks become spaces. */
export function plain(text: string | null | undefined): string {
  return cleanText((text ?? "").replace(/\r\n?/g, "\n"))
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * A definition with its line breaks kept as separators: a break before a capital or a digit starts a new item
 * ("Level 1+: 1\nLevel 17+: 2" becomes "Level 1+: 1; Level 17+: 2"), a blank line starts a new paragraph, and a break before
 * a lowercase letter is only a wrapped line.
 */
export function plainDefinition(text: string | null | undefined): string {
  const paragraphs = cleanText((text ?? "").replace(/\r\n?/g, "\n")).split(/\n\s*\n/);
  return paragraphs
    .map((para) =>
      para
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .reduce((acc, line) => (!acc ? line : /^[a-z]/.test(line) || acc.endsWith(":") ? `${acc} ${line}` : `${acc}; ${line}`), "")
        .replace(/\s{2,}/g, " "),
    )
    .filter(Boolean)
    .join(" ")
    .trim();
}

/** A name the game marks as unused or a developer's: "[DNT-UNUSED] Ice Cistern", "[DNT] Ship". */
const isDeveloperName = (name: string): boolean => /^\s*\[DNT/i.test(name) || /\[DNT/i.test(name);

/** 1.5, not 1.5000000000000002. */
const num = (v: number): number => Math.round(v * 1000) / 1000;
const fmt = (v: number): string => String(num(v));

const title = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

// ---------------------------------------------------------------- areas

/**
 * Areas the game has but a player never sees as a place: developer test areas, login scenes, filming copies, the world map
 * screens, the conqueror town maps. By id, since their names are the plain words of real places ("Design", "Atlas").
 */
const NOT_A_PLACE_ID = /^(NULL|CharacterSelect|CurrentTown|BlackTest|Design|Design_Lite|Programming|Programming_Lite|G_login|GallowsLoginFilming|DomesFilming|TN_WorldMap)$|_WorldMap$|^Conquerors_Town/;

/** League mechanics keep their terrain under a Leagues folder: the folder's name, if the area has one. */
const leagueFolder = (a: RawArea): string | undefined => a.topologies?.map((t) => /\/Leagues\/([^/]+)\//.exec(t.file)?.[1]).find(Boolean);

/** Our names for those folders. A folder not here has no mechanic name. */
const MECHANICS: Record<string, string> = {
  Conquerors: "Conquerors of Wraeclast (Varric missions)",
  Expedition: "Expedition",
  Sanctum: "Trial of the Sekhemas",
  Abyss: "Abyss",
  Delirium: "Delirium",
  Breach: "Breach",
  Ritual: "Ritual",
  Incursion: "Incursion",
};

/**
 * The areas a player can walk to from the campaign, by the game's own connections (either way round). Some of these have league
 * terrain and are still fixed places (the Lost Catacombs, The Well of Souls); a league instance has no connection to any.
 */
function connectedToCampaign(raw: Record<string, RawArea>): Set<string> {
  const next = new Map<string, string[]>();
  for (const a of Object.values(raw))
    for (const to of a.connections) {
      next.set(a.id, [...(next.get(a.id) ?? []), to]);
      next.set(to, [...(next.get(to) ?? []), a.id]);
    }
  const seen = new Set(Object.values(raw).map((a) => a.id).filter((id) => /^G[1-6]_/.test(id)));
  for (const id of seen) for (const to of next.get(id) ?? []) seen.add(to);
  return seen;
}

export function buildAreas(raw: Record<string, RawArea>, drops: Drops): Row[] {
  const byId = new Map(Object.values(raw).map((a) => [a.id, a]));
  const nameOf = (id: string): string | null => byId.get(id)?.name || null;
  const kept: Array<{ area: RawArea; row: Row }> = [];
  const connected = connectedToCampaign(raw);
  for (const a of Object.values(raw)) {
    if (!a.name?.trim()) {
      drop(drops, "no name");
      continue;
    }
    if (isDeveloperName(a.name)) {
      drop(drops, "developer name ([DNT...])");
      continue;
    }
    if (NOT_A_PLACE_ID.test(a.id)) {
      drop(drops, "developer, login, filming or world-map area");
      continue;
    }
    // Hideouts: the ones you can claim in the endgame ("MapHideout...") and the decorative ones ("Hideout...", "... Hideout").
    if (/Hideout/.test(a.id) || /Hideout$/.test(a.name)) {
      drop(drops, "hideout");
      continue;
    }
    const act = a.act >= 1 && a.act <= 6 ? a.act : null;
    const isMap = a.tags.includes("map");
    const folder = leagueFolder(a);
    // A waypoint in an act of the campaign makes it a place the player travels to: the Vaal Ruins (IncursionHub, Act 3), reached
    // through the Ancient Beacons quest. Its endgame twin has no campaign act and stays a league area.
    const instance = !!folder && !connected.has(a.id) && !(a.has_waypoint && act !== null);
    // The Sekhemas trial's terrain sits with the league mechanics (Sanctum), but it is the ascendancy trial, a place of its own.
    const trial = instance && folder === "Sanctum";
    const kind = trial ? "trial" : instance ? "league" : isMap ? "map" : /^G[1-6]_/.test(a.id) ? "campaign" : act !== null ? "side" : "endgame";
    kept.push({
      area: a,
      row: {
        name: a.name,
        id: a.id,
        kind,
        mechanic: instance ? (MECHANICS[folder] ?? null) : null,
        act,
        level: a.area_level,
        waypoint: !!a.has_waypoint,
        town: !!a.is_town,
        bosses: a.bosses.length,
        connections: [...new Set(a.connections.map(nameOf).filter((n): n is string => !!n && n !== a.name && !isDeveloperName(n) && !/Hideout$/.test(n)))],
        parentTown: a.parent_town ? nameOf(a.parent_town) : null,
      },
    });
  }
  // Several ids for one place (the Halani Gates has two, Arastas two, the Sekhemas trial sixteen): keep one per name, act and kind.
  // Judgement call: prefer the one with a waypoint, since that is the one a player travels to; otherwise the first.
  const best = new Map<string, { area: RawArea; row: Row }>();
  for (const k of kept) {
    const key = `${k.row.name}|${k.row.act}|${k.row.kind}`;
    const have = best.get(key);
    if (!have) best.set(key, k);
    else {
      drop(drops, "another id for the same place (same name, act and kind)");
      if (!have.area.has_waypoint && k.area.has_waypoint) best.set(key, k);
    }
  }
  return [...best.values()].map((k) => k.row);
}

// ---------------------------------------------------------------- skills

const ATTRIBUTE_TAGS = new Set(["strength", "dexterity", "intelligence", "grants_active_skill", "support", "lineage"]);
const WEAPON_TAGS = new Set(["sword", "bow", "crossbow", "mace", "axe", "spear", "staff", "quarterstaff", "dagger", "claw", "wand", "flail", "sceptre", "talisman", "unarmed", "shield"]);
const TAG_NAMES: Record<string, string> = { area: "AoE", dot: "DoT" };
const COLORS: Record<string, string> = { r: "red", g: "green", b: "blue", w: "white" };

/** Where a gem comes from, by its id. Judgement call, from the naming of the game's own ids. */
function gemSource(id: string): string {
  const leaf = id.split("/").pop() ?? id;
  if (/^SkillGemPlayerDefault|^SkillGemParry|^SkillGemShieldBlock|^SkillGemPlayerDefault/.test(leaf)) return "weapon";
  if (/^SkillGemAscendancy/.test(leaf)) return "ascendancy";
  if (/^SkillGemTriggered/.test(leaf)) return "triggered";
  if (/^(Unique)?SkillGemUnique|^UniqueSkillGem/.test(leaf)) return "item";
  return "gem";
}

/** A name that is not a real gem: "Coming Soon" placeholders, "Removed Skill", the developers' playtest skills. */
const isPlaceholderGem = (name: string): boolean => !name || isDeveloperName(name) || /^(Coming Soon|Removed Skill)$/i.test(name) || /^Playtest /i.test(name);

function attributeOf(w: RawGem["requirement_weights"]): string {
  const parts: Array<[string, number]> = [["Strength", w.strength], ["Dexterity", w.dexterity], ["Intelligence", w.intelligence]];
  const used = parts.filter(([, v]) => v > 0).map(([k]) => k);
  return used.length ? used.join("/") : "None";
}

/** The text lines of a stat-text map, markup removed, empty ones dropped. */
const lines = (m: Record<string, string> | undefined): string[] => Object.values(m ?? {}).map(plain).filter(Boolean);

function costText(label: string, at1: number | undefined, at20: number | undefined): string | null {
  if (at1 === undefined && at20 === undefined) return null;
  if (at1 === at20 || at20 === undefined) return `${fmt(at1 ?? 0)} ${label}`;
  if (at1 === undefined) return `${fmt(at20)} ${label} at level 20`;
  return `${fmt(at1)} ${label} at level 1, ${fmt(at20)} at level 20`;
}

const COST_LABELS: Record<string, string> = { Mana: "Mana", Life: "Life", ES: "Energy Shield", Ward: "Ward", ManaPerMinute: "Mana per minute", LifePerMinute: "Life per minute", WardPerMinute: "Ward per minute" };

function levelLines(skill: RawSkill, level: number): string {
  const sets = skill.stat_sets.filter((s) => s.label?.[0] !== "Hidden");
  const out: string[] = [];
  for (const set of sets) {
    const at = set.per_level[String(level)];
    const own = lines(at?.stat_text);
    const dm = at?.damage_multiplier ?? set.static.damage_multiplier;
    if (dm !== undefined) own.unshift(`Attack damage ${fmt(dm)}% of base`);
    if (!own.length) continue;
    const name = sets.length > 1 && set.label?.[1] ? `${plain(set.label[1])}: ` : "";
    out.push(`${name}${own.join("; ")}`);
  }
  return out.join(" | ");
}

function staticLines(skill: RawSkill): string {
  const sets = skill.stat_sets.filter((s) => s.label?.[0] !== "Hidden");
  const out: string[] = [];
  const a = skill.static.attack_speed_multiplier;
  if (a) out.push(`Attack speed ${a > 0 ? "+" : ""}${fmt(a)}%`);
  if (skill.static.stored_uses && skill.static.stored_uses > 1) out.push(`${skill.static.stored_uses} uses stored`);
  for (const set of sets) {
    const own = lines(set.static.stat_text);
    if (!own.length) continue;
    const name = sets.length > 1 && set.label?.[1] ? `${plain(set.label[1])}: ` : "";
    out.push(`${name}${own.join("; ")}`);
  }
  return out.join(" | ");
}

/** "At 20% quality: 30% increased Projectile Speed". Quality values in the export are thousandths per 1%. */
function qualityText(skill: RawSkill): string | null {
  const q = skill.stat_sets[0]?.static.quality_stats ?? [];
  const out = q
    .map((entry) =>
      plain(
        entry.stat.replace(/\{([^}/]+)(?:\/[^}]*)?\}/g, (_, id: string) => {
          const v = entry.stats[id];
          return v === undefined ? "?" : fmt((v * 20) / 1000);
        }),
      ),
    )
    .filter((t) => t && !t.includes("?"));
  return out.length ? `At 20% quality: ${out.join("; ")}` : null;
}

export function buildSkills(raw: RawExport, drops: Drops): Row[] {
  const nameById = new Map(Object.entries(raw.gems).map(([id, g]) => [id, g.base_item.display_name]));
  type Candidate = { id: string; gem: RawGem; order: number };
  const byName = new Map<string, Candidate>();
  let order = 0;
  for (const [id, gem] of Object.entries(raw.gems)) {
    const name = gem.base_item.display_name?.trim();
    order++;
    if (gem.base_item.release_state !== "released") {
      drop(drops, "not released");
      continue;
    }
    if (isPlaceholderGem(name)) {
      drop(drops, "unused, placeholder or test gem ([DNT...], Coming Soon, Removed Skill, Playtest)");
      continue;
    }
    if (!gem.grants_skills?.length || !raw.skills[gem.grants_skills[0]!]) {
      drop(drops, "no skill data");
      continue;
    }
    const key = `${gem.gem_type === "support" ? "support" : "skill"}|${name.toLowerCase()}`;
    const have = byName.get(key);
    if (!have) {
      byName.set(key, { id, gem, order });
      continue;
    }
    // Several gems share one name (Parry for each weapon, the Elemental Penetration leftovers, a unique item's copy of a skill).
    // Judgement call: keep the one that drops from monsters (crafting level above 0), then one that is an ordinary gem, then the first.
    drop(drops, "another gem with the same name");
    const score = (c: Candidate): number => (c.gem.crafting_level > 0 ? 2 : 0) + (gemSource(c.id) === "gem" ? 1 : 0);
    if (score({ id, gem, order }) > score(have)) byName.set(key, { id, gem, order });
  }

  const rows: Row[] = [];
  for (const { id, gem } of byName.values()) {
    const skill = raw.skills[gem.grants_skills[0]!]!;
    const kind = gem.gem_type === "support" ? "support" : gem.gem_type === "spirit" ? "spirit" : "skill";
    const tags = gem.tags.filter((t) => !ATTRIBUTE_TAGS.has(t)).map((t) => TAG_NAMES[t] ?? title(t));
    const weapons = gem.tags.filter((t) => WEAPON_TAGS.has(t)).map(title);
    const pl1 = skill.per_level["1"];
    const pl20 = skill.per_level["20"] ?? skill.per_level[String(Math.max(...Object.keys(skill.per_level).map(Number)))];
    const costParts: string[] = [];
    for (const key of new Set([...Object.keys(pl1?.costs ?? {}), ...Object.keys(pl20?.costs ?? {})])) {
      const t = costText(COST_LABELS[key] ?? key, pl1?.costs?.[key], pl20?.costs?.[key]);
      if (t && (pl1?.costs?.[key] || pl20?.costs?.[key])) costParts.push(t);
    }
    const spiritStatic = skill.static.reservations?.spirit;
    const sp1 = pl1?.reservations?.spirit;
    const sp20 = pl20?.reservations?.spirit;
    const reservation = spiritStatic !== undefined ? `${fmt(spiritStatic)} Spirit` : costText("Spirit", sp1, sp20);
    // crafting_level is the lowest level of uncut gem that cuts the gem; 0 for the ones no uncut gem gives. Persistent buffs, meta
    // or not, take an Uncut Spirit Gem (the export's gem_type only marks meta gems, so the tags decide).
    const tier = gem.crafting_level > 0 ? gem.crafting_level : null;
    const uncut = kind === "support" ? "Support" : gem.tags.includes("persistent") && gem.tags.includes("buff") ? "Spirit" : "Skill";
    const row: Row = {
      name: gem.base_item.display_name.trim(),
      kind,
      tier,
      cutFrom: tier ? `Uncut ${uncut} Gem of level ${tier} or higher` : null,
      lineage: !!gem.is_lineage,
      source: gemSource(id),
      color: COLORS[gem.color] ?? gem.color,
      attribute: attributeOf(gem.requirement_weights),
      tags,
      weapons,
      description: plain(kind === "support" ? gem.support_text : skill.active_skill?.description),
      castTime: skill.cast_time ? num(skill.cast_time / 1000) : null,
      critChance: skill.stat_sets[0]?.static.crit_chance ? num(skill.stat_sets[0].static.crit_chance / 100) : null,
      cooldown: skill.static.cooldown ? num(skill.static.cooldown / 1000) : null,
      cost: costParts.length ? costParts.join(", ") : null,
      manaCost: pl1?.costs?.Mana ?? null,
      manaCost20: pl20?.costs?.Mana ?? null,
      spirit: spiritStatic ?? sp20 ?? sp1 ?? null,
      reservation,
      costMultiplier: kind === "support" ? (skill.static.cost_multiplier ?? null) : null,
      appliesTo: (skill.support_gem?.allowed_types ?? []).map(plain),
      excludes: (skill.support_gem?.excluded_types ?? []).map(plain),
      stats: staticLines(skill) || null,
      level1: levelLines(skill, 1) || null,
      level10: levelLines(skill, 10) || null,
      level20: levelLines(skill, 20) || null,
      quality: qualityText(skill),
      recommendedSupports: [...new Set((gem.recommended_supports ?? []).map((sid) => nameById.get(sid)).filter((n): n is string => !!n))],
    };
    // A support's description says what it supports; its numbers are in `stats`. Level lines add nothing for a support with no levels.
    if (kind === "support" && row.level10 === row.level1) row.level10 = null;
    if (kind === "support" && row.level20 === row.level1) row.level20 = null;
    rows.push(row);
  }
  return rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

// ---------------------------------------------------------------- the smaller tables

export function buildKeywords(raw: Record<string, RawKeyword>, drops: Drops): Row[] {
  const seen = new Set<string>();
  const rows: Row[] = [];
  for (const k of Object.values(raw)) {
    const name = plain(k.term);
    const definition = plainDefinition(k.definition);
    if (!name || !definition) {
      drop(drops, "no term or no definition");
      continue;
    }
    if (/^test$/i.test(name) || /designed to be overwritten|test case/i.test(definition)) {
      drop(drops, "test entry");
      continue;
    }
    if (isDeveloperName(name) || /DNT/.test(definition)) {
      drop(drops, "developer name or text ([DNT...])");
      continue;
    }
    const key = name.toLowerCase();
    if (seen.has(key)) {
      drop(drops, "same term twice");
      continue;
    }
    seen.add(key);
    rows.push({ name, definition });
  }
  return rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

/**
 * The game's definition of the player's Stun Threshold says only that it starts at maximum Life, and models then calculate it
 * from Life alone (#88). The modifier data has flat and "increased" modifiers to it, so when it does, the definition says so.
 */
export function withStunThresholdModifiers(keywords: Row[], mods: Record<string, RawMod>): Row[] {
  const texts = Object.values(mods).map((m) => plain(m.text));
  const flat = texts.some((t) => /(^|\s)\+\(?\d[^;]* to Stun Threshold\b/.test(t));
  const increased = texts.some((t) => /% increased Stun Threshold\b/.test(t));
  if (!flat || !increased) return keywords;
  return keywords.map((k) =>
    k.name === "Player Stun Threshold"
      ? {
          ...k,
          definition: `${k.definition} Maximum Life is only the base: modifiers in the game's data also add flat "+N to Stun Threshold" (rolled on gear, and from passives) and apply "X% increased Stun Threshold" (from passives, gear and jewels), so a player's current Stun Threshold includes both, not just maximum Life.`,
        }
      : k,
  );
}

export function buildAugments(raw: RawExport, drops: Drops): Row[] {
  const seen = new Set<string>();
  const rows: Row[] = [];
  for (const [id, a] of Object.entries(raw.augments)) {
    const base = raw.baseNames[id];
    const name = base?.name?.trim();
    if (!name || isDeveloperName(name)) {
      drop(drops, "no name or developer name");
      continue;
    }
    if (base?.release_state && base.release_state !== "released") {
      drop(drops, "not released");
      continue;
    }
    const cats = Object.entries(a.categories ?? {});
    if (!cats.length) {
      drop(drops, "no effects");
      continue;
    }
    if (seen.has(name.toLowerCase())) {
      drop(drops, "same name twice");
      continue;
    }
    seen.add(name.toLowerCase());
    const effects = cats
      .map(([cat, c]) => {
        const text = (c.stat_text ?? []).map(plain).filter(Boolean).join("; ");
        const bonded = (c.bonded_stat_text ?? []).map(plain).filter(Boolean).join("; ");
        return `${cat}: ${text}${bonded ? ` (bonded: ${bonded})` : ""}`;
      })
      .join(" | ");
    rows.push({
      name,
      type: plain(a.type_name),
      requiredLevel: a.required_level ?? null,
      limit: a.limit ? plain(a.limit) : null,
      appliesTo: cats.map(([cat]) => cat),
      effects,
    });
  }
  return rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

export function buildUniques(raw: Record<string, RawUnique>, drops: Drops, pob: PobUnique[] = []): Row[] {
  const pobBy = new Map(pob.map((u) => [u.name.toLowerCase(), u]));
  const seen = new Set<string>();
  const rows: Row[] = [];
  for (const u of Object.values(raw)) {
    const name = u.name?.trim();
    if (!name || isDeveloperName(name)) {
      drop(drops, "no name or developer name");
      continue;
    }
    if (u.is_alternate_art) {
      drop(drops, "alternate art of another unique");
      continue;
    }
    if (seen.has(name.toLowerCase())) {
      drop(drops, "same name twice");
      continue;
    }
    seen.add(name.toLowerCase());
    // The base, source and modifiers come from Path of Building's data (src/engine/data/pobUniques.ts); the export decides which uniques exist.
    const p = pobBy.get(name.toLowerCase());
    rows.push({ name, class: u.item_class, base: p?.base ?? null, source: p?.source.length ? p.source.join("; ") : null, implicits: p?.implicits ?? [], mods: p?.mods ?? [] });
  }
  return rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

// ---------------------------------------------------------------- passives, ascendancies, classes

const FLIP: Array<[RegExp, string]> = [
  [/\bincreased\b/, "reduced"],
  [/\breduced\b/, "increased"],
  [/\bmore\b/, "less"],
  [/\bless\b/, "more"],
  [/\bfaster\b/, "slower"],
  [/\bslower\b/, "faster"],
];

/**
 * The export's stat translations for the passive tree are empty, so effect wording comes from item modifiers. A modifier with
 * one line per stat, each with one number, such as "(51-60)% increased chance to Shock", is a template for that stat's id.
 */
export function statTemplates(mods: Record<string, RawMod>): Map<string, string> {
  const templates = new Map<string, string>();
  const slot = /\(\s*-?\d+(?:\.\d+)?\s*[-–]\s*-?\d+(?:\.\d+)?\s*\)|-?\d+(?:\.\d+)?/g;
  for (const m of Object.values(mods)) {
    if (!m.text || !m.stats?.length) continue;
    // One line per stat, in order, each with one number: line i is the wording of stat i. Mods that don't fit that are skipped.
    const textLines = m.text.split("\n");
    if (textLines.length !== m.stats.length) continue;
    textLines.forEach((line, i) => {
      const id = m.stats![i]!.id;
      if (templates.has(id) || (line.match(slot) ?? []).length !== 1) return;
      templates.set(id, plain(line.replace(slot, "{v}")));
    });
  }
  return templates;
}

export function passiveText(stats: Record<string, number>, templates: Map<string, string>): string {
  const out: string[] = [];
  for (const [id, value] of Object.entries(stats)) {
    const t = templates.get(id);
    // One stat without wording would leave a passive that looks complete and isn't: say nothing instead.
    if (!t) return "";
    let text = t;
    let v = value;
    // A negative value for a "+" template ("increased") is the opposite wording ("reduced").
    if (v < 0) {
      for (const [re, to] of FLIP) {
        if (re.test(text)) {
          text = text.replace(re, to);
          v = -v;
          break;
        }
      }
    }
    out.push(text.replace("{v}", fmt(v)));
  }
  return out.join("; ");
}

const isReleasedAscendancy = (a: RawAscendancy): boolean => !!a.name && !isDeveloperName(a.name) && !a.disabled;

/** The kind of a passive row: "keystone", "notable", "choice option" (one of the passives a choice offers), "jewel socket" or "small". */
export function passiveKind(p: Pick<RawPassive, "is_keystone" | "is_notable" | "is_jewel_socket" | "is_multiple_choice_option">, isOption: boolean): string {
  if (p.is_keystone) return "keystone";
  // An option that is a notable stays one (so the notable counts and lists don't change); the ones that are not become "choice option".
  if (p.is_notable) return "notable";
  if (p.is_multiple_choice_option || isOption) return "choice option";
  return p.is_jewel_socket ? "jewel socket" : "small";
}

/** How a passive can be taken: from Path of Building's unlock rule where it has one, else the id's prefix (`oracle_`, `DeliriumAnoint_`). */
export function passiveAccess(id: string | undefined, oracleByTree: boolean): "normal" | "oracle only" | "off the tree" {
  if (oracleByTree || /^oracle[_\d]/i.test(id ?? "")) return "oracle only";
  if (/^DeliriumAnoint_/i.test(id ?? "")) return "off the tree";
  return "normal";
}

export function buildAscendancyTables(
  raw: RawExport,
  dropsBy: Record<string, Drops>,
): { ascendancies: Row[]; passives: Row[]; classes: Row[]; passiveText: PassiveTextReport } {
  const asc = new Map<string, RawAscendancy>(); // by id: "Witch3"
  for (const [id, a] of Object.entries(raw.ascendancies)) {
    if (isReleasedAscendancy(a)) asc.set(id, a);
    else drop(dropsBy.ascendancies!, "unused or disabled ([DNT...] or disabled)");
  }

  const templates = statTemplates(raw.mods);
  const passives: Row[] = [];
  const seen = new Set<string>();
  const rowByKey = new Map<string, Row>();
  const report: PassiveTextReport = { total: 0, fromPob: 0, rebuilt: 0, none: 0, pobVersion: raw.pob?.version ?? null, disagreements: 0, ...(raw.pob ? {} : { note: raw.pobNote ?? "no Path of Building tree was used" }) };
  const notablesOf = new Map<string, string[]>();
  const allOf = new Map<string, string[]>();
  const tree: RawTree | undefined = raw.passiveGroups ? { passives: raw.passives as unknown as RawTree["passives"], groups: raw.passiveGroups, roots: raw.passiveRoots ?? [] } : undefined;
  const optionOf = tree ? choiceOptions(tree) : new Map<number, number>();
  const rowOf = new Map<number, Row>();
  for (const p of Object.values(raw.passives)) {
    if (!p.name?.trim()) continue;
    if (isDeveloperName(p.name) || p.is_ascendancy_starting_node) {
      drop(dropsBy.passives!, "developer name or ascendancy start node");
      continue;
    }
    let ascName: string | null = null;
    let className: string | null = null;
    if (p.ascendancy) {
      const a = asc.get(p.ascendancy);
      if (!a) {
        drop(dropsBy.passives!, "belongs to an unused ascendancy");
        continue;
      }
      ascName = a.name;
      className = a.character[1];
    }
    // Two ids with one name are one passive only when their effects are the same ("Strike True" and "Devastation" each exist twice, with different effects).
    const kind = passiveKind(p, optionOf.has(p.hash ?? -1));
    const key = `${p.name.toLowerCase()}|${ascName ?? ""}|${kind}|${JSON.stringify(p.stats)}`;
    if (seen.has(key)) {
      drop(dropsBy.passives!, "same passive twice");
      const first = rowByKey.get(key);
      if (first) first.copies = Number(first.copies ?? 1) + 1;
      if (p.hash !== undefined && first) rowOf.set(p.hash, first);
      continue;
    }
    seen.add(key);
    // Effect text: Path of Building's tree where it has the passive and its numbers agree with the export's, else the wording
    // rebuilt from item modifiers, else none. The export decides which passives exist.
    const pob = p.id ? raw.pob?.nodes[p.id] : undefined;
    const rebuilt = passiveText(p.stats, templates);
    const pobText = pob?.text || raw.pob?.options?.[String(p.hash)];
    let text = "";
    if (pobText) {
      if (pobAgrees(pobText, p.stats)) {
        text = pobText;
        report.fromPob++;
      } else report.disagreements++;
    }
    if (!text && rebuilt) {
      text = rebuilt;
      report.rebuilt++;
    }
    if (!text) report.none++;
    report.total++;
    const row: Row = { name: p.name.trim(), kind, access: passiveAccess(p.id, !!pob?.oracle), ascendancy: ascName, class: className, text: text || null, copies: 1 };
    passives.push(row);
    rowByKey.set(key, row);
    if (p.hash !== undefined) rowOf.set(p.hash, row);
    if (ascName && kind === "notable") notablesOf.set(ascName, [...(notablesOf.get(ascName) ?? []), p.name.trim()]);
    if (ascName) allOf.set(ascName, [...(allOf.get(ascName) ?? []), p.name.trim()]);
  }
  // A choice lists its options by name, and each option names its choice.
  for (const [option, parent] of optionOf) {
    const o = rowOf.get(option);
    const par = rowOf.get(parent);
    if (!o || !par) continue;
    o.parent = String(par.name);
    par.options = [...new Set([...((par.options as string[] | undefined) ?? []), String(o.name)])].sort((a, b) => a.localeCompare(b));
  }
  passives.sort((a, b) => String(a.name).localeCompare(String(b.name)));

  const ascendancies: Row[] = [...asc.values()]
    .map((a): Row => {
      const notables = (notablesOf.get(a.name) ?? []).sort((x, y) => x.localeCompare(y));
      const every = [...new Set(allOf.get(a.name) ?? [])].sort((x, y) => x.localeCompare(y));
      return { name: a.name, class: a.character[1], notables, notableCount: notables.length, passives: every, passiveCount: every.length };
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));

  const classes: Row[] = [];
  for (const c of raw.characters) {
    const ascs = ascendancies.filter((a) => a.class === c.name).map((a) => String(a.name));
    if (!ascs.length) {
      drop(dropsBy.classes!, "no released ascendancy");
      continue;
    }
    const { strength, dexterity, intelligence } = c.base_stats;
    const top = Math.max(strength, dexterity, intelligence);
    const primary = [strength === top ? "Strength" : "", dexterity === top ? "Dexterity" : "", intelligence === top ? "Intelligence" : ""].filter(Boolean).join("/");
    classes.push({ name: c.name, strength, dexterity, intelligence, life: c.base_stats.life, mana: c.base_stats.mana, primaryAttribute: primary, ascendancies: ascs });
  }
  classes.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { ascendancies, passives, classes, passiveText: report };
}

// ---------------------------------------------------------------- liquid emotions

const TIERS = [
  ["Diluted", /^Diluted /],
  ["Concentrated", /^Concentrated /],
  ["Potent", /^Potent /],
] as const;

/**
 * Liquid emotions from the base items: `DistilledEmotionN` and `EndgameDistilledEmotionN`, each with a `TimeLost` twin (the
 * "Ancient" version, which is attached to its emotion as `ancientName`, not counted again). The tier is the prefix of the name;
 * the data gives no strength order, so none is claimed. Unreleased ones are dropped.
 */
export function buildEmotions(bases: RawExport["baseNames"], dropsBy: Drops): Row[] {
  const rows: Row[] = [];
  const idRe = /(^|\/)((?:Endgame)?DistilledEmotion)(TimeLost)?(\d+)$/;
  for (const [id, b] of Object.entries(bases)) {
    const m = idRe.exec(id);
    if (!m || m[3]) continue;
    if (b.release_state && b.release_state !== "released") {
      drop(dropsBy, "unreleased emotion");
      continue;
    }
    const twin = bases[id.replace(idRe, `$1$2TimeLost$4`)];
    const name = b.name.trim();
    const tier = TIERS.find(([, re]) => re.test(name))?.[0] ?? "Standard";
    const emotion = name.replace(/^(Diluted |Concentrated |Potent )?Liquid /, "");
    const desc = plain(b.properties?.description);
    const where = plain((b.properties?.directions ?? "").split(/\r?\n/)[0]);
    rows.push({
      name,
      emotion,
      tier,
      dropLevel: b.drop_level ?? null,
      ancientName: twin && (!twin.release_state || twin.release_state === "released") ? twin.name.trim() : null,
      effect: [desc, where].filter(Boolean).join(". ") || null,
    });
  }
  return rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

// ---------------------------------------------------------------- item modifiers

/**
 * Every modifier an item can roll (the ones in game-data.json, decision 0008), one row per modifier tier, with the item classes it can roll on and
 * the tier it is in each (T1 is the best a class can get). The classes come from the weights: a modifier is on a class when any base of the class has a
 * tag the modifier gives weight to. Essence, corrupted and other special modifiers aren't in the export's item and desecrated domains, so they aren't here.
 */
export function buildMods(raw: RawExport, version: string, drops: Drops): Row[] {
  const data = buildGameData(raw.mods as never, raw.baseNames as never, version, "export");
  const classTags = new Map<string, Array<Set<string>>>();
  for (const b of data.bases) {
    const sigs = classTags.get(b.itemClass) ?? [];
    const sig = new Set(b.tags);
    if (!sigs.some((s) => s.size === sig.size && [...sig].every((t) => s.has(t)))) sigs.push(sig);
    classTags.set(b.itemClass, sigs);
  }
  const classesOf = (m: GameData["mods"][number]): string[] => [...classTags].filter(([, sigs]) => sigs.some((t) => weightFor(m, t) > 0)).map(([c]) => c).filter((c) => c !== "HiddenItem");
  const onClass = new Map<string, GameData["mods"]>();
  const classes = new Map<string, string[]>();
  for (const m of data.mods) {
    const cl = classesOf(m);
    if (!cl.length) {
      drop(drops, "can't roll on any item class");
      continue;
    }
    classes.set(m.id, cl);
    for (const c of cl) {
      const key = `${c}|${m.domain}|${m.generation}|${m.type}`;
      onClass.set(key, [...(onClass.get(key) ?? []), m]);
    }
  }
  const rows: Row[] = [];
  for (const m of data.mods) {
    const cl = classes.get(m.id);
    if (!cl) continue;
    const tiers = cl.map((c) => {
      const ladder = [...onClass.get(`${c}|${m.domain}|${m.generation}|${m.type}`)!].sort((a, b) => b.requiredLevel - a.requiredLevel || a.id.localeCompare(b.id));
      return `${c} T${ladder.findIndex((x) => x.id === m.id) + 1} of ${ladder.length}`;
    });
    rows.push({ name: m.name || m.id, id: m.id, text: m.text.split("\n").join(" / "), generation: m.generation, kind: m.domain === "desecrated" ? "desecrated" : "normal", level: m.requiredLevel, classes: cl, tiers, groups: m.groups });
  }
  rows.push(...buildJewelMods(raw));
  return rows.sort((a, b) => String(a.text).localeCompare(String(b.text)) || Number(b.level) - Number(a.level));
}

const NODE_KINDS: Record<number, string> = { 1: "Small ", 2: "Notable " };

/**
 * Jewel modifiers, in the same row shape: their class is "Jewel" or "Time-Lost Jewel" (so "contains Jewel" finds both), and `bases` says which colours
 * roll them. A Time-Lost jewel's modifier is granted to the passives in its radius, which the export's text leaves out ("1% increased maximum Life"):
 * the words the game shows are put in front, with Small or Notable from Path of Building. Modifiers of the jewel itself (tag radius_jewel) stay as they are.
 */
export function buildJewelMods(raw: RawExport): Row[] {
  const { bases, mods } = buildJewelData(raw.mods as never, raw.baseNames as never);
  const found: Array<{ mod: GameData["mods"][number]; cls: string; on: string[] }> = [];
  for (const mod of mods) {
    for (const cls of ["Jewel", "Time-Lost Jewel"]) {
      const on = bases.filter((b) => b.tags.includes("radius_jewel") === (cls !== "Jewel") && weightFor(mod, new Set(b.tags)) > 0).map((b) => b.name);
      if (on.length) found.push({ mod, cls, on });
    }
  }
  const ladder = (f: (typeof found)[number]): string => `${f.cls}|${f.mod.domain}|${f.mod.generation}|${f.mod.type}`;
  const ladders = new Map<string, typeof found>();
  for (const f of found) ladders.set(ladder(f), [...(ladders.get(ladder(f)) ?? []), f]);
  return found.map(({ mod, cls, on }) => {
    const sorted = [...ladders.get(ladder({ mod, cls, on }))!].sort((a, b) => b.mod.requiredLevel - a.mod.requiredLevel || a.mod.id.localeCompare(b.mod.id));
    const granted = cls !== "Jewel" && !mod.weights.some(([tag, w]) => tag === "radius_jewel" && w > 0);
    const lead = granted ? `${NODE_KINDS[raw.pobJewelNodes?.[mod.id] ?? 0] ?? ""}Passive Skills in Radius also grant ` : "";
    return {
      name: mod.name || mod.id,
      id: mod.id,
      text: mod.text.split("\n").map((line) => `${lead}${line}`).join(" / "),
      generation: mod.generation,
      kind: mod.domain === "desecrated" ? "desecrated" : "normal",
      level: mod.requiredLevel,
      classes: [cls],
      tiers: [`${cls} T${sorted.findIndex((x) => x.mod.id === mod.id) + 1} of ${sorted.length}`],
      bases: on,
      groups: mod.groups,
    };
  });
}

// ---------------------------------------------------------------- atlas passives, items and the tree graphs

/** The atlas passive tree: one row per named passive, with its text, the options of a choice node and the passives it is connected to. */
export function buildAtlasPassives(raw: RawExport, drops: Drops): Row[] {
  const a = raw.atlas;
  if (!a) return [];
  const tree: RawTree = { passives: a.passives, groups: a.groups, roots: a.roots };
  const adj = adjacency(tree);
  const subtreeOf = (h: number): string => a.passives[String(h)]?.atlas_subtree?.id ?? "main";
  const label = (h: number): string => {
    const n = a.passives[String(h)];
    return n?.name?.trim() || `${subtreeOf(h)} start`;
  };
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const p of Object.values(a.passives)) {
    const name = p.name?.trim();
    if (!name) {
      drop(drops, "unnamed start node (kept in the routes)");
      continue;
    }
    if (isDeveloperName(name)) {
      drop(drops, "developer name ([DNT...])");
      continue;
    }
    const lines = (p.stat_text ?? []).map((l) => plain(l)).filter(Boolean);
    const kind = p.is_keystone ? "keystone" : p.is_notable ? "notable" : "small";
    const subtree = subtreeOf(p.hash);
    const key = `${name.toLowerCase()}|${subtree}|${lines.join("|")}`;
    if (seen.has(key)) {
      drop(drops, "same passive twice");
      continue;
    }
    seen.add(key);
    const options = lines.length === 1 ? optionsFromText(lines[0]!) : [];
    const connections = [...new Set([...(adj.get(p.hash) ?? [])].map(label))].sort((x, y) => x.localeCompare(y));
    rows.push({ name, kind, subtree, text: lines.join("; ") || null, options, connections, choice: /Multichoice/i.test(p.id ?? "") || options.length > 0 });
  }
  return rows.sort((x, y) => String(x.name).localeCompare(String(y.name)));
}

/** Items that have a description in the game files: currency, omens, fragments, breachstones, incubators and the like. Soul cores are in `augments`. */
export function buildItems(raw: RawExport, keywordNames: Map<string, string>, drops: Drops): Row[] {
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const b of Object.values(raw.baseNames)) {
    const description = b.properties?.description;
    if (!description || !b.name?.trim()) continue;
    if (b.release_state && b.release_state !== "released") {
      drop(drops, "not released (legacy or unreleased)");
      continue;
    }
    if (b.item_class === "Microtransaction" || b.item_class === "SoulCore") {
      drop(drops, "microtransaction or soul core (soul cores are in augments)");
      continue;
    }
    if (isDeveloperName(b.name) || /DNT/.test(description)) {
      drop(drops, "developer name or text ([DNT...])");
      continue;
    }
    const name = b.name.trim();
    const text = plain(description);
    const directions = plain(b.properties?.directions) || null;
    if (seen.has(`${name}|${text}`)) {
      drop(drops, "same item twice");
      continue;
    }
    seen.add(`${name}|${text}`);
    // The description links its terms ("[Forgemark|Greater Forgemark]", "[EquipArmour|Armour]"): the keyword rows they stand for.
    const linked = [...`${description} ${b.properties?.directions ?? ""}`.matchAll(/\[([^\]|]+)(?:\|[^\]]*)?\]/g)].map((m) => keywordNames.get(m[1]!)).filter((n): n is string => !!n);
    rows.push({
      name,
      class: (b.item_class ?? "").replace(/([a-z])([A-Z])/g, "$1 $2"),
      description: text,
      directions,
      dropLevel: typeof b.drop_level === "number" ? b.drop_level : null,
      keywords: [...new Set(linked)].sort((x, y) => x.localeCompare(y)),
    });
  }
  return rows.sort((x, y) => String(x.name).localeCompare(String(y.name)));
}

/** The passive tree and the atlas tree as graphs, for routes. */
export function buildTreeGraphs(raw: RawExport): { passive?: StoredTree; atlas?: StoredTree } {
  const out: { passive?: StoredTree; atlas?: StoredTree } = {};
  if (raw.passiveGroups && raw.passiveRoots?.length) {
    const tree: RawTree = { passives: raw.passives as unknown as RawTree["passives"], groups: raw.passiveGroups, roots: raw.passiveRoots };
    const options = choiceOptions(tree);
    const asc = (id: string) => raw.ascendancies[id];
    out.passive = storeTree(
      tree,
      (p) => (p.is_ascendancy_starting_node ? "ascendancy start" : passiveKind(p as RawPassive, options.has(p.hash))),
      (p) => (p.ascendancy ? asc(p.ascendancy)?.name ?? p.ascendancy : ""),
      (p) => /^oracle[_\d]/i.test(p.id ?? "") || !!raw.pob?.nodes[p.id ?? ""]?.oracle,
      rootNames(tree, (id) => asc(id)?.character?.[1]),
      // Free to take: the export's `is_free` (Path of Building's isFreeAllocate), and the options of a choice, which its ascendancy-point count leaves out.
      (p) => !!p.is_free || (!!p.is_multiple_choice_option && !!p.ascendancy),
    );
  }
  if (raw.atlas) {
    const tree: RawTree = { passives: raw.atlas.passives, groups: raw.atlas.groups, roots: raw.atlas.roots };
    const roots = raw.atlas.roots.map((hash) => ({ hash, name: raw.atlas!.passives[String(hash)]?.atlas_subtree?.id ?? "Main" }));
    const stored = storeTree(tree, (p) => (p.is_atlas_root ? "start" : p.is_keystone ? "keystone" : p.is_notable ? "notable" : "small"), (p) => p.atlas_subtree?.id ?? "", () => false, roots, (p) => !!p.is_free);
    for (const n of stored.nodes) {
      const r = roots.find((x) => x.hash === n[0]);
      if (r) n[1] = `${r.name} start`;
    }
    out.atlas = stored;
  }
  return out;
}

// ---------------------------------------------------------------- everything

export function buildGameTables(raw: RawExport, gameVersion: string, source: string): GameTablesFile {
  const dropped = Object.fromEntries(TABLE_NAMES.map((t) => [t, {}])) as Record<TableName, Drops>;
  const { ascendancies, passives, classes, passiveText: passiveTextReport } = buildAscendancyTables(raw, dropped);
  const keywords = withStunThresholdModifiers(buildKeywords(raw.keywords, dropped.keywords), raw.mods);
  const keywordNames = new Map<string, string>();
  const have = new Set(keywords.map((k) => String(k.name).toLowerCase()));
  for (const [id, k] of Object.entries(raw.keywords)) if (have.has(plain(k.term).toLowerCase())) keywordNames.set(id, keywords.find((r) => String(r.name).toLowerCase() === plain(k.term).toLowerCase())!.name as string);
  const trees = buildTreeGraphs(raw);
  return {
    schema: TABLE_SCHEMA,
    gameVersion,
    source,
    builtAt: new Date().toISOString(),
    tables: {
      areas: buildAreas(raw.areas, dropped.areas),
      skills: buildSkills(raw, dropped.skills),
      keywords,
      augments: buildAugments(raw, dropped.augments),
      uniques: buildUniques(raw.uniques, dropped.uniques, raw.pobUniques),
      ascendancies,
      passives,
      emotions: buildEmotions(raw.baseNames, dropped.emotions),
      classes,
      atlas_passives: buildAtlasPassives(raw, dropped.atlas_passives),
      items: buildItems(raw, keywordNames, dropped.items),
      mods: buildMods(raw, gameVersion, dropped.mods),
      // Filled from the wiki when the tables are loaded (uncutGems.ts).
      uncut_gems: [],
    },
    ...(trees.passive || trees.atlas ? { trees } : {}),
    dropped,
    socketOrbs: socketOrbsFrom(raw.baseNames),
    passiveText: passiveTextReport,
    ...(raw.pobJewelNote ? { jewelNote: raw.pobJewelNote } : {}),
    uniqueText: uniqueReport(raw),
  };
}

/** How many of the export's uniques got Path of Building's text, and which of Path of Building's names the export doesn't have. */
function uniqueReport(raw: RawExport): UniqueTextReport {
  const names = new Set(Object.values(raw.uniques).map((u) => u.name?.trim().toLowerCase()));
  const pob = raw.pobUniques ?? [];
  const matched = pob.filter((u) => names.has(u.name.toLowerCase())).length;
  return { pob: pob.length, matched, notInExport: pob.filter((u) => !names.has(u.name.toLowerCase())).map((u) => u.name), ...(raw.pobUniquesNote ? { note: raw.pobUniquesNote } : {}) };
}

export function validateGameTables(file: GameTablesFile): void {
  const t = file.tables;
  if (t.areas.length < 100 || t.skills.length < 500 || t.keywords.length < 100 || t.passives.length < 200 || t.classes.length < 5 || t.emotions.length < 8) {
    throw new Error(
      `Game tables look wrong: ${t.areas.length} areas, ${t.skills.length} skills, ${t.keywords.length} keywords, ${t.passives.length} passives, ${t.classes.length} classes, ${t.emotions.length} emotions.`,
    );
  }
}
