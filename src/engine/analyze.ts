import { defences, type DefenceResult } from "./calc/defence";
import { parseRange, weaponDamage, type LocalStats, type WeaponResult } from "./calc/weapon";
import { GameDataIndex, templateOf, textSlots } from "./data/gamedata";
import type { BaseItem, ModDef } from "./data/types";
import type { ParsedItem, ParsedMod } from "./item/types";

export interface TierInfo {
  modId: string;
  name: string;
  text: string;
  requiredLevel: number;
  /** 1 = best tier on this base. */
  tier: number;
}

export interface ModMatch {
  def: ModDef;
  tier: number;
  tierCount: number;
  /** Tiers that can roll on this base, best first. */
  ladder: TierInfo[];
  /** Best tier this item's level allows. */
  bestAtItemLevel?: TierInfo;
  /** The next better tier, and whether this item's level allows it. */
  next?: TierInfo & { available: boolean };
  /** 0-100: where the roll sits in its tier's range (first value). */
  rollPercent?: number;
  /** This mod's values by stat id. */
  stats: LocalStats;
  /** True when the copy showed one line of a hybrid mod. */
  partOfHybrid?: boolean;
}

export interface ModReport {
  mod: ParsedMod;
  match?: ModMatch;
  affix?: "prefix" | "suffix";
}

export interface UpgradeOption {
  kind: "tier" | "max-roll" | "quality";
  /** The mod this option changes. */
  modId?: string;
  /** What to do, e.g. "#% increased Physical Damage: T6 → T5". */
  label: string;
  /** Result, e.g. "85-109% (needs item level 33)". */
  detail: string;
  /** Relative change of the item's main metric (DPS or total defence), in percent. */
  changePercent: number;
  available: boolean;
  reason?: string;
}

export interface ItemReport {
  item: ParsedItem;
  base?: BaseItem;
  mods: ModReport[];
  maxPrefixes?: number;
  maxSuffixes?: number;
  prefixes: number;
  suffixes: number;
  weapon?: { modeled: WeaponResult; tooltipDps?: number; matchesTooltip: boolean };
  defence?: { modeled: DefenceResult; matchesTooltip: boolean };
  upgrades: UpgradeOption[];
  /** What the item would be at 20% quality, from the same maths as the numbers above, when it has less. Said as a number so nobody computes it. */
  atMaxQuality?: { quality: number; defence?: DefenceResult; weapon?: WeaponResult; changePercent: number };
  /** Set when normal currency can't change the item (corrupted, mirrored): it has no upgrades, rerolls or open affixes to offer. One line, for the model and the card. */
  locked?: string;
  notes: string[];
  gameVersion: string;
}

export const DPS_STATS = new Set([
  "local_minimum_added_physical_damage",
  "local_maximum_added_physical_damage",
  "local_physical_damage_+%",
  "local_attack_speed_+%",
  "local_minimum_added_fire_damage",
  "local_maximum_added_fire_damage",
  "local_minimum_added_cold_damage",
  "local_maximum_added_cold_damage",
  "local_minimum_added_lightning_damage",
  "local_maximum_added_lightning_damage",
]);

export const DEFENCE_STATS = new Set([
  "local_base_physical_damage_reduction_rating",
  "local_base_evasion_rating",
  "local_energy_shield",
  "local_physical_damage_reduction_rating_+%",
  "local_evasion_rating_+%",
  "local_energy_shield_+%",
  "local_armour_and_evasion_+%",
  "local_armour_and_energy_shield_+%",
  "local_evasion_and_energy_shield_+%",
  "local_armour_and_evasion_and_energy_shield_+%",
]);

export function analyzeItem(item: ParsedItem, index: GameDataIndex): ItemReport {
  const notes: string[] = [];
  // A gem has no base, mods or tiers: it is read by src/engine/gem, and isn't "broken".
  if (item.rarity === "Gem") return { item, mods: [], prefixes: 0, suffixes: 0, upgrades: [], notes, gameVersion: index.data.gameVersion };
  const base = index.findBase(item.baseType);
  const report: ItemReport = {
    item,
    mods: [],
    prefixes: 0,
    suffixes: 0,
    upgrades: [],
    notes,
    gameVersion: index.data.gameVersion,
  };
  if (!base) {
    notes.push(`Base "${item.baseType}" not found in game data ${index.data.gameVersion}. Showing the item as copied.`);
    report.mods = item.mods.map((mod) => ({ mod, ...(mod.affix ? { affix: mod.affix } : {}) }));
    return report;
  }
  report.base = base;

  const eligible = index.eligibleMods(base);
  const itemLevel = item.itemLevel ?? 100;
  if (item.itemLevel === undefined) notes.push("Item level not shown in the copy; tier limits assume level 100.");

  for (const mod of item.mods) {
    const isAffixCandidate = mod.kind === "explicit" || mod.kind === "fractured" || mod.kind === "desecrated" || mod.kind === "crafted";
    const match = isAffixCandidate && !mod.unrevealed ? matchMod(mod, eligible, itemLevel) : undefined;
    const affix = mod.affix ?? match?.def.generation;
    report.mods.push({ mod, ...(match ? { match } : {}), ...(affix ? { affix } : {}) });
    if (isAffixCandidate && affix === "prefix") report.prefixes++;
    if (isAffixCandidate && affix === "suffix") report.suffixes++;
  }
  // A hybrid shown as two separate lines (simple copy) is one affix, not two.
  report.prefixes -= duplicateHybridCount(report.mods, "prefix");
  report.suffixes -= duplicateHybridCount(report.mods, "suffix");

  if (item.rarity === "Rare") {
    report.maxPrefixes = 3;
    report.maxSuffixes = 3;
  } else if (item.rarity === "Magic") {
    report.maxPrefixes = 1;
    report.maxSuffixes = 1;
  }

  const quality = item.quality ?? 0;
  const localStats = sumStats(report.mods);

  if (base.props.physMin !== undefined && base.props.attackTime) {
    const modeled = weaponDamage(base.props, localStats, quality);
    const shown = parseRange(item.properties["Physical Damage"]);
    const matchesTooltip = !!shown && Math.abs(shown.min - modeled.physical.min) <= 1 && Math.abs(shown.max - modeled.physical.max) <= 1;
    if (shown && !matchesTooltip) {
      notes.push(
        `Modelled physical damage ${modeled.physical.min}-${modeled.physical.max} differs from the tooltip's ${shown.min}-${shown.max} (runes or unmatched mods?). Percentages below are still relative to the model.`,
      );
    }
    report.weapon = { modeled, matchesTooltip };
    if (quality < 20) {
      const at20 = weaponDamage(base.props, localStats, 20);
      report.atMaxQuality = { quality: 20, weapon: at20, changePercent: pct(at20.totalDps, modeled.totalDps) };
    }
    report.upgrades = upgradeOptions(report.mods, (id) => index.mod(id), (s) => weaponDamage(base.props, s, quality).totalDps, localStats, DPS_STATS);
    if (quality < 20) {
      const withQuality = weaponDamage(base.props, localStats, 20).totalDps;
      report.upgrades.push({
        kind: "quality",
        label: "Quality to 20%",
        detail: `${quality}% → 20% quality`,
        changePercent: pct(withQuality, modeled.totalDps),
        available: true,
      });
    }
  } else if (base.props.armour || base.props.evasion || base.props.energyShield) {
    const total = (s: LocalStats, q: number): number => {
      const d = defences(base.props, s, q);
      return d.armour + d.evasion + d.energyShield;
    };
    const modeled = defences(base.props, localStats, quality);
    const matchesTooltip =
      closeTo(item.properties["Armour"], modeled.armour) &&
      closeTo(item.properties["Evasion Rating"], modeled.evasion) &&
      closeTo(item.properties["Energy Shield"], modeled.energyShield);
    if (!matchesTooltip) notes.push("Modelled defences differ from the tooltip (runes or unmatched mods?). Percentages are relative to the model.");
    report.defence = { modeled, matchesTooltip };
    if (quality < 20) report.atMaxQuality = { quality: 20, defence: defences(base.props, localStats, 20), changePercent: pct(total(localStats, 20), total(localStats, quality)) };
    report.upgrades = upgradeOptions(report.mods, (id) => index.mod(id), (s) => total(s, quality), localStats, DEFENCE_STATS);
    if (quality < 20) {
      report.upgrades.push({
        kind: "quality",
        label: "Quality to 20%",
        detail: `${quality}% → 20% quality`,
        changePercent: pct(total(localStats, 20), total(localStats, quality)),
        available: true,
      });
    }
  }

  // Non-damage upgrades still matter: list tier-ups for every other matched mod (no metric change).
  const listed = new Set(report.upgrades.filter((u) => u.kind === "tier").map((u) => u.modId));
  for (const r of report.mods) {
    const m = r.match;
    if (!m?.next || listed.has(m.def.id)) continue;
    report.upgrades.push(tierUpOption(r, m, 0));
  }

  report.upgrades.sort((a, b) => Number(b.available) - Number(a.available) || b.changePercent - a.changePercent);
  const why = item.corrupted ? "corrupted" : item.mirrored ? "mirrored" : undefined;
  if (why) {
    report.locked = `This item is ${why}: normal currency can't change its modifiers.`;
    report.upgrades = [];
  }
  return report;
}

export function matchMod(mod: ParsedMod, eligible: ModDef[], itemLevel: number): ModMatch | undefined {
  // A desecrated line is first looked for among the desecrated modifiers; many are an ordinary tier ("of the Tempest", tier 4, +28% to Lightning Resistance) the
  // game's desecrating only chose, so then the ordinary ones are tried.
  if (mod.kind === "desecrated") return matchIn(mod, eligible, "desecrated", itemLevel) ?? matchIn(mod, eligible, null, itemLevel);
  return matchIn(mod, eligible, null, itemLevel);
}

function matchIn(mod: ParsedMod, eligible: ModDef[], domain: "desecrated" | null, itemLevel: number): ModMatch | undefined {
  const lines = [mod.text, ...(mod.extraLines ?? [])].map(templateOf);
  const affixOk = (d: ModDef): boolean => !mod.affix || d.generation === mod.affix;

  const usable = (d: ModDef): boolean => affixOk(d) && (!domain || d.domain === domain);
  const named = (list: ModDef[]): ModDef[] => {
    if (!mod.affixName) return list;
    const byName = list.filter((d) => d.name === mod.affixName);
    return byName.length ? byName : list;
  };

  // The copied values by line: a line has as many values as it has "#" in its template.
  const perLine: number[][] = [];
  {
    let at = 0;
    for (const l of lines) {
      const n = (l.match(/#/g) ?? []).length;
      perLine.push(mod.values.slice(at, at + n));
      at += n;
    }
  }
  // The game lists a hybrid's lines in its own order, and the copy may show them in another ("+49 to Armour" before "27% increased Armour"):
  // the copied values, in the order of the modifier's lines. Undefined when the lines aren't the same set.
  const aligned = (d: ModDef): number[] | undefined => {
    const defLines = d.text.split("\n").map(templateOf);
    if (defLines.length !== lines.length) return undefined;
    const used = new Set<number>();
    const out: number[] = [];
    for (const dl of defLines) {
      const i = lines.findIndex((l, k) => !used.has(k) && l === dl);
      if (i < 0) return undefined;
      used.add(i);
      out.push(...perLine[i]!);
    }
    return out;
  };

  // Mods whose whole text matches the copied lines (in any order).
  const whole = named(eligible.filter((d) => usable(d) && aligned(d) !== undefined));
  // A plain Ctrl+C shows hybrid mods as separate lines: one line may be part of a hybrid.
  const hybrids =
    lines.length === 1
      ? named(eligible.filter((d) => usable(d) && d.text.includes("\n") && d.text.split("\n").map(templateOf).includes(lines[0]!)))
      : [];

  const slotsFor = (d: ModDef, partial: boolean): Array<[number, number]> => {
    if (!partial) return textSlots(d.text);
    const line = d.text.split("\n").find((l) => templateOf(l) === lines[0]) ?? "";
    return textSlots(line);
  };
  const valuesFor = (d: ModDef, partial: boolean): number[] => (partial ? mod.values : aligned(d) ?? mod.values);
  const fits = (d: ModDef, partial: boolean): boolean => {
    const slots = slotsFor(d, partial);
    const values = valuesFor(d, partial);
    return slots.length === values.length && slots.every(([lo, hi], i) => within(values[i]!, lo, hi));
  };
  const highestFirst = (list: ModDef[]): ModDef[] => [...list].sort((a, b) => b.requiredLevel - a.requiredLevel);

  // Prefer a mod whose ranges contain the values: whole-text first, then hybrids, then the closest guess.
  let def: ModDef | undefined;
  let partOfHybrid = false;
  const wholeFit = highestFirst(whole.filter((d) => fits(d, false)))[0];
  const hybridFit = highestFirst(hybrids.filter((d) => fits(d, true)))[0];
  if (wholeFit) def = wholeFit;
  else if (hybridFit) {
    def = hybridFit;
    partOfHybrid = true;
  } else if (whole.length) def = highestFirst(whole)[0];
  else if (hybrids.length) {
    def = highestFirst(hybrids)[0];
    partOfHybrid = true;
  }
  if (!def) return undefined;
  const slotsOf = (d: ModDef): Array<[number, number]> => slotsFor(d, partOfHybrid);

  const ladderDefs = eligible
    .filter((d) => d.type === def.type && d.generation === def.generation && d.domain === def.domain)
    .sort((a, b) => b.requiredLevel - a.requiredLevel);
  const ladder: TierInfo[] = ladderDefs.map((d, i) => ({
    modId: d.id,
    name: d.name,
    text: d.text,
    requiredLevel: d.requiredLevel,
    tier: i + 1,
  }));
  const position = ladderDefs.findIndex((d) => d.id === def.id);
  const tier = position + 1;
  const bestAtItemLevel = ladder.find((t) => t.requiredLevel <= itemLevel);
  const nextInfo = position > 0 ? ladder[position - 1] : undefined;

  const slots = slotsOf(def);
  const firstSlot = slots[0];
  const values = valuesFor(def, partOfHybrid);
  const firstValue = values[0];
  const rollPercent =
    firstSlot && firstValue !== undefined && firstSlot[1] !== firstSlot[0]
      ? Math.round(((firstValue - firstSlot[0]) / (firstSlot[1] - firstSlot[0])) * 100)
      : undefined;

  return {
    def,
    tier,
    tierCount: ladder.length,
    ladder,
    ...(bestAtItemLevel ? { bestAtItemLevel } : {}),
    ...(nextInfo ? { next: { ...nextInfo, available: nextInfo.requiredLevel <= itemLevel } } : {}),
    ...(rollPercent !== undefined ? { rollPercent } : {}),
    stats: statValues(def, slots, values),
    ...(partOfHybrid ? { partOfHybrid } : {}),
  };
}

/** Map each shown value to the stat whose range it displays. */
function statValues(def: ModDef, slots: Array<[number, number]>, values: number[]): LocalStats {
  const out: LocalStats = {};
  const used = new Set<string>();
  slots.forEach(([lo, hi], i) => {
    const value = values[i];
    if (value === undefined) return;
    const s = def.stats.find((st) => !used.has(st.id) && st.min === lo && st.max === hi);
    if (s) {
      used.add(s.id);
      out[s.id] = value;
    }
  });
  return out;
}

function sumStats(mods: ModReport[]): LocalStats {
  const total: LocalStats = {};
  for (const r of mods) {
    for (const [id, v] of Object.entries(r.match?.stats ?? {})) total[id] = (total[id] ?? 0) + v;
  }
  return total;
}

function upgradeOptions(
  mods: ModReport[],
  lookup: (id: string) => ModDef | undefined,
  metric: (s: LocalStats) => number,
  current: LocalStats,
  relevant: Set<string>,
): UpgradeOption[] {
  const now = metric(current);
  const options: UpgradeOption[] = [];
  for (const r of mods) {
    const m = r.match;
    if (!m || !Object.keys(m.stats).some((id) => relevant.has(id))) continue;

    if (m.next) {
      const nextStats = midpoints(m.stats, lookup(m.next.modId));
      const after = metric(replaceStats(current, m.stats, nextStats));
      options.push(tierUpOption(r, m, pct(after, now)));
    }

    const maxStats = Object.fromEntries(
      Object.keys(m.stats).map((id) => [id, m.def.stats.find((s) => s.id === id)?.max ?? m.stats[id]!]),
    );
    const afterMax = metric(replaceStats(current, m.stats, maxStats));
    if (afterMax > now + 1e-9) {
      options.push({
        kind: "max-roll",
        modId: m.def.id,
        label: `${modLabel(r)}: max roll`,
        detail: `best roll of "${m.def.name}" (T${m.tier}): ${m.def.text.replace(/\n/g, ", ")}`,
        changePercent: pct(afterMax, now),
        available: true,
      });
    }
  }
  return options;
}

function tierUpOption(r: ModReport, m: ModMatch, changePercent: number): UpgradeOption {
  const next = m.next!;
  return {
    kind: "tier",
    modId: m.def.id,
    label: `${modLabel(r)}: T${m.tier} → T${next.tier}`,
    detail: `"${next.name}": ${next.text.replace(/\n/g, ", ")} (item level ${next.requiredLevel}+)`,
    changePercent,
    available: next.available,
    ...(next.available ? {} : { reason: `needs item level ${next.requiredLevel}` }),
  };
}

/** Short name for a mod line: numbers replaced by "#", hybrids marked. */
function modLabel(r: ModReport): string {
  const base = r.mod.text.replace(/[+-]?\d+(?:\.\d+)?/g, "#");
  return r.mod.extraLines?.length || r.match?.partOfHybrid ? `${base} (hybrid)` : base;
}

/** Stat values at the middle of a tier's ranges, for the stats this mod has. */
function midpoints(current: LocalStats, def: ModDef | undefined): LocalStats {
  const out: LocalStats = {};
  for (const id of Object.keys(current)) {
    const s = def?.stats.find((st) => st.id === id);
    out[id] = s ? (s.min + s.max) / 2 : current[id]!;
  }
  return out;
}

function replaceStats(total: LocalStats, remove: LocalStats, add: LocalStats): LocalStats {
  const out = { ...total };
  for (const [id, v] of Object.entries(remove)) out[id] = (out[id] ?? 0) - v;
  for (const [id, v] of Object.entries(add)) out[id] = (out[id] ?? 0) + v;
  return out;
}

const within = (v: number, lo: number, hi: number): boolean => v >= Math.min(lo, hi) && v <= Math.max(lo, hi);
const pct = (after: number, before: number): number => (before > 0 ? Math.round(((after - before) / before) * 1000) / 10 : 0);

function closeTo(shown: string | undefined, modeled: number): boolean {
  const n = shown ? Number(/\d+/.exec(shown)?.[0]) : 0;
  return Math.abs(n - modeled) <= 1;
}

function duplicateHybridCount(mods: ModReport[], affix: "prefix" | "suffix"): number {
  const seen = new Map<string, number>();
  for (const r of mods) {
    if (r.affix !== affix || !r.match?.partOfHybrid) continue;
    seen.set(r.match.def.id, (seen.get(r.match.def.id) ?? 0) + 1);
  }
  let dupes = 0;
  for (const n of seen.values()) dupes += Math.max(0, n - 1);
  return dupes;
}
