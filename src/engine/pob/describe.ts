import type { GameTables } from "../data/tablesQuery";
import { itemName, type PobBuild, type PobGem, type PobSkill } from "./build";

// The words shared by the build card and the build tool (decision 0036): numbers, gear slots, where a skill comes from, and
// what the game tables say about a passive or a gem.

export interface Passive {
  name: string;
  /** "keystone", "notable", "choice option", "small", "jewel socket"... as the game tables have it. */
  kind: string;
  /** The ascendancy it belongs to, or "" for the main tree. */
  area: string;
}

export interface BuildData {
  passive(id: number): Passive | undefined;
  /** A passive's effect, when the tables have exactly one by that name there (small passives share names). */
  passiveText(name: string, area: string): string | undefined;
  /** Where the tables say a skill comes from: "gem", "weapon", "item", "ascendancy" or "triggered". */
  gemSource(name: string): string | undefined;
  /** A gem's description. */
  gemText(name: string): string | undefined;
}

export const NO_DATA: BuildData = { passive: () => undefined, passiveText: () => undefined, gemSource: () => undefined, gemText: () => undefined };

const indexes = new WeakMap<GameTables, { texts: Map<string, Set<string>>; sources: Map<string, string>; gems: Map<string, string> }>();

export function buildData(tables: GameTables | undefined): BuildData {
  if (!tables) return NO_DATA;
  let index = indexes.get(tables);
  if (!index) {
    index = { texts: new Map(), sources: new Map(), gems: new Map() };
    for (const r of tables.rows("passives")) {
      const key = `${String(r.name)}|${typeof r.ascendancy === "string" ? r.ascendancy : ""}`;
      if (typeof r.text === "string" && r.text) index.texts.set(key, (index.texts.get(key) ?? new Set()).add(r.text));
    }
    for (const r of tables.rows("skills")) {
      index.sources.set(String(r.name), String(r.source));
      if (typeof r.description === "string") index.gems.set(String(r.name), r.description);
    }
    indexes.set(tables, index);
  }
  const { texts, sources, gems } = index;
  return {
    passive: (id) => {
      const n = tables.passiveNode(id);
      return n && { name: n.name, kind: n.kind, area: n.area };
    },
    passiveText: (name, area) => {
      const all = texts.get(`${name}|${area}`);
      return all?.size === 1 ? [...all][0] : undefined;
    },
    gemSource: (name) => sources.get(name),
    gemText: (name) => gems.get(name),
  };
}

export function ageText(savedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - savedAt) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / (24 * 60))} days ago`;
}

/** A saved number as we say it: whole from 100 up, else one decimal. Text that isn't a number stays as it is. */
export function num(value: string | number, decimals?: number): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return String(Number(n.toFixed(decimals ?? (Math.abs(n) >= 100 ? 0 : 1))));
}

// PoB's names for the weapon slots of each weapon set (weaponSetSlotName in its Common.lua).
export function slotName(slot: string): string {
  const m = /^Weapon ([12])( Swap| Set 3)?$/.exec(slot);
  if (!m) return slot;
  const hand = m[1] === "1" ? "Weapon" : "Off hand";
  return m[2] ? `${hand} (weapon set ${m[2] === " Swap" ? 2 : 3})` : hand;
}

export interface SkillOrigin {
  /** "from your ...", for a skill that isn't a gem and so has no gem level. */
  granted?: string;
  /** A weapon's basic attack. */
  defaultAttack: boolean;
}

/** Where a gem of a group comes from. Only a group's first skill is the one gear or the tree grants; the rest are socketed in. */
export function originOf(build: PobBuild, group: PobSkill, gem: PobGem, data: BuildData): SkillOrigin {
  if (gem.support) return { defaultAttack: false };
  const defaultAttack = /PlayerDefault/.test(gem.gemId) || (group.source === "Default Attack" && gem === group.gems[0]);
  const held = build.gear.find((g) => g.slot === group.slot)?.item;
  const worn = held ? ` ${itemName(held)}` : "";
  if (gem === group.gems[0] && group.source) {
    const item = /^Item:\d+:(.*)$/.exec(group.source)?.[1];
    if (item) return { granted: `from your ${item}`, defaultAttack };
    if (group.source.startsWith("Tree:")) return { granted: "from your passive tree", defaultAttack };
    if (group.source === "Thorns") return { granted: "from your Thorns", defaultAttack };
    if (group.source === "Explode") return { granted: "from an on-kill explosion", defaultAttack };
    if (group.source === "Default Attack") return { granted: `from your weapon${worn}`, defaultAttack };
  }
  const source = data.gemSource(gem.name);
  if (defaultAttack || source === "weapon") return { granted: `from your weapon or shield${worn}`, defaultAttack };
  if (source === "item") return { granted: "from an item you wear", defaultAttack };
  if (source === "ascendancy") return { granted: "from your ascendancy", defaultAttack };
  if (source === "triggered") return { granted: "triggered, not a gem you level", defaultAttack };
  return { defaultAttack };
}

/** The skill groups worth naming: a default attack with nothing socketed in it isn't one, unless it is the main skill. */
export const namedGroups = (build: PobBuild, data: BuildData): PobSkill[] =>
  build.skills.filter((s) => s.main || s.gems.length > 1 || !originOf(build, s, s.gems[0]!, data).defaultAttack);

export const stat = (build: PobBuild, name: string): number | undefined => {
  const n = Number(build.stats.find((s) => s.stat === name)?.value ?? NaN);
  return Number.isFinite(n) ? n : undefined;
};

/** The skill PoB's numbers are for: the main group's chosen active skill. */
export function mainSkill(build: PobBuild): string | undefined {
  const group = build.skills.find((s) => s.main);
  const actives = group?.gems.filter((g) => !g.support) ?? [];
  return (actives[(group?.mainActive ?? 1) - 1] ?? actives[0])?.name;
}

export function resistancePenalty(build: PobBuild): string {
  const set = build.config.find((c) => c.name === "resistancePenalty")?.value;
  return set === undefined ? "PoB's default endgame penalty" : `a ${set}% penalty`;
}
