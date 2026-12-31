import type { BaseItem, GameData, ModDef } from "./types";

// Shapes of the upstream repoe-fork/poe2 export, limited to fields we read.
interface RawMod {
  domain: string;
  generation_type: string;
  groups?: string[];
  name?: string;
  required_level?: number;
  spawn_weights?: Array<{ tag: string; weight: number }>;
  stats?: Array<{ id: string; min: number; max: number }>;
  text?: string | null;
  type?: string;
}

interface RawRange {
  min: number;
  max: number;
}

interface RawBase {
  domain: string;
  drop_level?: number;
  implicits?: string[];
  item_class: string;
  name: string;
  release_state?: string;
  tags?: string[];
  requirements?: { level?: number; strength?: number; dexterity?: number; intelligence?: number } | null;
  properties?: {
    armour?: RawRange | null;
    evasion?: RawRange | null;
    energy_shield?: RawRange | null;
    block?: number | null;
    attack_time?: number | null;
    critical_strike_chance?: number | null;
    physical_damage_min?: number | null;
    physical_damage_max?: number | null;
  };
}

const MOD_DOMAINS = new Set(["item", "desecrated"]);
// Jewels are apart from other items in the export: their bases are in the "misc" domain and their modifiers in "misc" (or "desecrated").
const JEWEL_MOD_DOMAINS = new Set(["misc", "desecrated"]);

/** Strip the game's markup: "[Physical|Physical] Damage" -> "Physical Damage". */
export function cleanText(text: string): string {
  return text.replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2").replace(/\[([^\]]+)\]/g, "$1");
}

/** A rollable prefix or suffix, or undefined: no text, or no tag gives it any weight. */
function modDef(id: string, m: RawMod): ModDef | undefined {
  if (m.generation_type !== "prefix" && m.generation_type !== "suffix") return undefined;
  if (!m.text || !m.type) return undefined;
  const weights = (m.spawn_weights ?? []).map((w): [string, number] => [w.tag, w.weight]);
  if (!weights.some(([, w]) => w > 0)) return undefined;
  return {
    id,
    name: m.name ?? "",
    generation: m.generation_type,
    domain: m.domain === "desecrated" ? "desecrated" : "item",
    type: m.type,
    groups: m.groups ?? [],
    requiredLevel: m.required_level ?? 1,
    weights,
    stats: (m.stats ?? []).map((s) => ({ id: s.id, min: s.min, max: s.max })),
    text: cleanText(m.text),
  };
}

export interface JewelData {
  /** The released jewel bases (Ruby, Emerald, Sapphire, Diamond and their Time-Lost versions) with their tags. */
  bases: Array<{ name: string; tags: string[] }>;
  /** Every modifier with weight on one of them. */
  mods: ModDef[];
}

/** The jewel bases and the prefixes and suffixes they can roll, for the game tables. Not part of game-data.json: item copies aren't analysed against them. */
export function buildJewelData(rawMods: Record<string, RawMod>, rawBases: Record<string, Pick<RawBase, "name"> & { domain?: string; item_class?: string; release_state?: string; tags?: string[] }>): JewelData {
  const bases = Object.values(rawBases)
    .filter((b) => b.item_class === "Jewel" && b.domain === "misc" && b.release_state === "released" && b.name)
    .map((b) => ({ name: b.name, tags: b.tags ?? [] }));
  const mods: ModDef[] = [];
  for (const [id, m] of Object.entries(rawMods)) {
    if (!JEWEL_MOD_DOMAINS.has(m.domain)) continue;
    const def = modDef(id, m);
    // The first listed tag a base has decides the weight, as for every other item.
    if (def && bases.some((b) => (def.weights.find(([tag]) => b.tags.includes(tag))?.[1] ?? 0) > 0)) mods.push(def);
  }
  return { bases, mods };
}

export function buildGameData(
  rawMods: Record<string, RawMod>,
  rawBases: Record<string, RawBase>,
  gameVersion: string,
  source: string,
): GameData {
  const mods: ModDef[] = [];
  for (const [id, m] of Object.entries(rawMods)) {
    if (!MOD_DOMAINS.has(m.domain)) continue;
    const def = modDef(id, m);
    if (def) mods.push(def);
  }

  const bases: BaseItem[] = [];
  const implicitIds = new Set<string>();
  const seen = new Set<string>();
  for (const b of Object.values(rawBases)) {
    if (b.domain !== "item" || b.release_state !== "released" || !b.name) continue;
    if (seen.has(b.name)) continue;
    seen.add(b.name);
    const p = b.properties ?? {};
    const props: BaseItem["props"] = {};
    if (p.physical_damage_min != null) props.physMin = p.physical_damage_min;
    if (p.physical_damage_max != null) props.physMax = p.physical_damage_max;
    if (p.attack_time != null) props.attackTime = p.attack_time;
    if (p.critical_strike_chance != null) props.crit = p.critical_strike_chance;
    if (p.armour) props.armour = p.armour.max;
    if (p.evasion) props.evasion = p.evasion.max;
    if (p.energy_shield) props.energyShield = p.energy_shield.max;
    if (p.block != null) props.block = p.block;
    for (const id of b.implicits ?? []) implicitIds.add(id);
    bases.push({
      name: b.name,
      itemClass: b.item_class,
      tags: b.tags ?? [],
      dropLevel: b.drop_level ?? 1,
      requirements: {
        level: b.requirements?.level ?? 0,
        str: b.requirements?.strength ?? 0,
        dex: b.requirements?.dexterity ?? 0,
        int: b.requirements?.intelligence ?? 0,
      },
      props,
      implicits: b.implicits ?? [],
    });
  }

  const implicits: Record<string, string> = {};
  for (const id of implicitIds) {
    const text = rawMods[id]?.text;
    if (text) implicits[id] = cleanText(text);
  }

  return { gameVersion, source, builtAt: new Date().toISOString(), bases, mods, implicits };
}
