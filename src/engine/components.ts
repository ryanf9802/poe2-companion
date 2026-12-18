import { DEFENCE_STATS, DPS_STATS, type ItemReport, type ModReport } from "./analyze";
import { templateOf } from "./data/gamedata";
import type { MarketCardData } from "./market/types";

// Visual components for answers. The model only names them (see markers.ts); every number here comes from the engine.
// The data is small and plain JSON, so it is saved with an answer and an old answer keeps the numbers it was given.

export interface CardMod {
  /** The mod as shown in game; hybrid lines joined with " / ". */
  text: string;
  /** Set for anything other than a plain explicit mod: "implicit", "rune", "desecrated"... */
  kind?: string;
  tier?: number;
  tierCount?: number;
  /** 0-100: where the roll sits in its tier's range. */
  roll?: number;
}

export interface ItemCardData {
  type: "item";
  name: string;
  /** Base type, when the item has its own name. */
  base?: string;
  rarity: string;
  /** "ilvl 34 · 20% quality · corrupted" */
  sub: string;
  /** Headline numbers: "56.1 DPS", "98 evasion". */
  main: string[];
  /** Ordered so the best-rolled mods come first. */
  mods: CardMod[];
  /** How many leading mods to show before "Show all". */
  top: number;
  /** The best available upgrade, when asked for. */
  best?: { label: string; gain: number; metric: string };
  /** Set for an item normal currency can't change: no upgrade is offered. */
  locked?: string;
}

export interface CompareRow {
  label: string;
  a: number;
  b: number;
  /** a - b */
  diff: number;
  /** Change from b to a in percent; absent when b is 0. */
  pct?: number;
  unit: "" | "%";
  /** True when a is better, false when worse; absent when the direction isn't obvious. */
  good?: boolean;
}

export interface CompareData {
  type: "compare";
  a: { name: string; col: string };
  b: { name: string; col: string; slot?: string };
  rows: CompareRow[];
}

/** A document placed in an answer (decision 0029): only its id. The document itself is the conversation's live one, drawn from the thread. */
export interface DocRef {
  type: "doc";
  id: string;
}

export type ComponentData = ItemCardData | CompareData | MarketCardData | DocRef;

const TOP_MODS = 4;
export const MAX_COMPARE_ROWS = 8;

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round2 = (n: number): number => Math.round(n * 100) / 100;

function mainStats(report: ItemReport): string[] {
  const out: string[] = [];
  if (report.weapon) out.push(`${round1(report.weapon.modeled.totalDps)} DPS`);
  if (report.defence) {
    const d = report.defence.modeled;
    if (d.armour) out.push(`${d.armour} armour`);
    if (d.evasion) out.push(`${d.evasion} evasion`);
    if (d.energyShield) out.push(`${d.energyShield} ES`);
  }
  return out;
}

const modText = (r: ModReport): string => (r.mod.unrevealed ? "Unrevealed desecrated mod" : [r.mod.text, ...(r.mod.extraLines ?? [])].join(" / "));

/** 0 = best tier, 1 = worst. Mods without a tier sort after tiered ones. */
function quality(r: ModReport): number {
  const m = r.match;
  if (!m) return 2;
  return m.tierCount > 1 ? (m.tier - 1) / (m.tierCount - 1) : 0;
}

/** Item card data: the engine's view of one item, without ladders or raw text. */
export function itemCard(report: ItemReport, opts: { withBest?: boolean } = {}): ItemCardData {
  const { item } = report;
  const sub = [item.name ? item.baseType : item.itemClass, item.itemLevel !== undefined ? `ilvl ${item.itemLevel}` : "", item.quality ? `${item.quality}% quality` : "", item.corrupted ? "corrupted" : ""];
  const ranked = report.mods
    .map((r, i) => ({ r, i }))
    .sort((x, y) => quality(x.r) - quality(y.r) || x.i - y.i)
    .map(({ r }): CardMod => {
      const m = r.match;
      return {
        text: modText(r),
        ...(r.mod.kind !== "explicit" ? { kind: r.mod.kind } : {}),
        ...(m ? { tier: m.tier, tierCount: m.tierCount } : {}),
        ...(m?.rollPercent !== undefined ? { roll: m.rollPercent } : {}),
      };
    });
  const best = opts.withBest && !report.locked ? report.upgrades.find((u) => u.available && u.changePercent > 0) : undefined;
  return {
    type: "item",
    name: item.name ?? item.baseType,
    ...(item.name ? { base: item.baseType } : {}),
    rarity: item.rarity,
    sub: sub.filter(Boolean).join(" · "),
    main: mainStats(report),
    mods: ranked,
    top: ranked.length <= TOP_MODS + 1 ? ranked.length : TOP_MODS,
    ...(report.locked ? { locked: report.locked } : {}),
    ...(best ? { best: { label: best.label, gain: best.changePercent, metric: report.weapon ? "DPS" : "defence" } } : {}),
  };
}

// ---------- comparison ----------

interface Stat {
  label: string;
  value: number;
  unit: "" | "%";
  /** Higher is better, when that is obvious. */
  higherBetter?: boolean;
}

/** Stats where more is clearly better. Anything else shows the difference without judging it. */
const HIGHER_BETTER =
  /resistance|maximum (life|mana|energy shield)|^(strength|dexterity|intelligence|all attributes|spirit)$|rarity|movement speed|(attack|cast|skill) speed|accuracy|critical hit chance|critical damage bonus|life regeneration|mana regeneration|^(armour|evasion rating|energy shield)$|(increased|more) .*damage$|damage( to attacks)?$/;
/** Most relevant first when rows have to be cut. */
const PRIORITY = [/maximum life/, /maximum energy shield/, /resistance/, /movement speed/, /(attack|cast) speed/, /damage/, /critical/, /strength|dexterity|intelligence|attributes/, /maximum mana|spirit|rarity/];

/** "+12% to Fire Resistance" -> label "Fire Resistance", unit "%". */
function describeLine(text: string, values: number[]): Stat | undefined {
  if (!values.length) return undefined;
  const template = templateOf(text);
  const value = values.length === 2 ? (values[0]! + values[1]!) / 2 : values[0]!;
  if (values.length > 2) return undefined;
  const sign = /\breduced\b|\bless\b/.test(template) ? -1 : 1;
  const unit = /#%/.test(template) ? "%" : "";
  // Strip the leading number part: "+#% to", "#% increased", "adds # to # " -> keep the subject.
  let label = template
    .replace(/^(adds #? ?to # )/, "")
    .replace(/^[+-]?#%? ?(to |increased |reduced |more |less )?/, "")
    .trim();
  if (!label) return undefined;
  label = label.charAt(0).toUpperCase() + label.slice(1);
  const lower = label.toLowerCase();
  const known = sign === 1 && HIGHER_BETTER.test(lower);
  return { label, value: value * sign, unit, ...(known ? { higherBetter: true } : {}) };
}

function skipMod(r: ModReport, report: ItemReport): boolean {
  const ids = Object.keys(r.match?.stats ?? {});
  if (report.weapon && ids.some((id) => DPS_STATS.has(id))) return true;
  if (report.defence && ids.some((id) => DEFENCE_STATS.has(id))) return true;
  return false;
}

/** Mod stats summed per stat across explicit, implicit and rune lines. Local weapon and armour mods are already in the DPS and defence rows. */
function modStats(report: ItemReport): Map<string, Stat> {
  const out = new Map<string, Stat>();
  report.mods.forEach((r) => {
    if (r.mod.unrevealed || skipMod(r, report)) return;
    // Hybrid lines are separate stats; their numbers are the values in each line.
    const lines = [r.mod.text, ...(r.mod.extraLines ?? [])];
    const all = r.mod.values;
    const counts = lines.map((l) => (l.match(/\d+(?:\.\d+)?/g) ?? []).length);
    let at = 0;
    lines.forEach((line, i) => {
      const values = counts.length === 1 ? all : all.slice(at, at + counts[i]!);
      at += counts[i]!;
      const stat = describeLine(line, values);
      if (!stat) return;
      const key = `${stat.label}|${stat.unit}`;
      const prev = out.get(key);
      out.set(key, prev ? { ...prev, value: prev.value + stat.value } : stat);
    });
  });
  return out;
}

function coreStats(report: ItemReport): Stat[] {
  const out: Stat[] = [];
  const w = report.weapon?.modeled;
  if (w) {
    out.push({ label: "DPS", value: round1(w.totalDps), unit: "", higherBetter: true });
    out.push({ label: "Physical DPS", value: round1(w.physicalDps), unit: "", higherBetter: true });
    out.push({ label: "Elemental DPS", value: round1(w.elementalDps), unit: "", higherBetter: true });
    out.push({ label: "Attacks per second", value: round2(w.attacksPerSecond), unit: "", higherBetter: true });
  }
  const d = report.defence?.modeled;
  if (d) {
    out.push({ label: "Armour", value: d.armour, unit: "", higherBetter: true });
    out.push({ label: "Evasion", value: d.evasion, unit: "", higherBetter: true });
    out.push({ label: "Energy shield", value: d.energyShield, unit: "", higherBetter: true });
  }
  return out;
}

function priority(label: string): number {
  const l = label.toLowerCase();
  const i = PRIORITY.findIndex((p) => p.test(l));
  return i < 0 ? PRIORITY.length : i;
}

function row(label: string, a: Stat | undefined, b: Stat | undefined, ref: Stat): CompareRow {
  const av = a?.value ?? 0;
  const bv = b?.value ?? 0;
  const diff = round2(av - bv);
  return {
    label,
    a: round2(av),
    b: round2(bv),
    diff,
    ...(bv !== 0 ? { pct: round1(((av - bv) / Math.abs(bv)) * 100) } : {}),
    unit: ref.unit,
    ...(ref.higherBetter && diff !== 0 ? { good: diff > 0 } : {}),
  };
}

/** Compare two items. Rows with no difference are left out; the most relevant come first, at most 8. */
export function compareItems(a: ItemReport, b: ItemReport, cols: { a: string; b: string; slot?: string }): CompareData {
  const nameOf = (r: ItemReport): string => r.item.name ?? r.item.baseType;
  const rows: CompareRow[] = [];
  // Core numbers apply only when both have them (a weapon against a ring has no DPS to compare).
  const coreA = coreStats(a);
  const coreB = coreStats(b);
  // Physical and elemental DPS only say something when elemental damage is involved; otherwise they repeat the total.
  const elemental = (a.weapon?.modeled.elementalDps ?? 0) > 0 || (b.weapon?.modeled.elementalDps ?? 0) > 0;
  for (const s of coreA) {
    if (!elemental && (s.label === "Physical DPS" || s.label === "Elemental DPS")) continue;
    const other = coreB.find((o) => o.label === s.label);
    if (!other && !coreB.length) continue;
    const r = row(s.label, s, other, s);
    if (r.diff !== 0) rows.push(r);
  }
  const ma = modStats(a);
  const mb = modStats(b);
  const mods: CompareRow[] = [];
  for (const key of new Set([...ma.keys(), ...mb.keys()])) {
    const sa = ma.get(key);
    const sb = mb.get(key);
    const ref = (sa ?? sb)!;
    const r = row(ref.label, sa, sb, ref);
    if (r.diff !== 0) mods.push(r);
  }
  mods.sort((x, y) => priority(x.label) - priority(y.label) || Math.abs(y.diff) - Math.abs(x.diff));
  rows.push(...mods);
  return {
    type: "compare",
    a: { name: nameOf(a), col: cols.a },
    b: { name: nameOf(b), col: cols.b, ...(cols.slot ? { slot: cols.slot } : {}) },
    rows: rows.slice(0, MAX_COMPARE_ROWS),
  };
}

const fmt = (n: number, unit: string): string => `${n}${unit}`;
const signed = (n: number, unit: string): string => `${n > 0 ? "+" : ""}${n}${unit}`;

/** The comparison as plain text for the model, so its verdict matches the component. */
export function compareFacts(c: CompareData): string {
  const head = `${c.a.name} (${c.a.col}) against ${c.b.name} (${c.b.slot ?? c.b.col})`;
  if (!c.rows.length) return `${head}: no difference in stats.`;
  const lines = c.rows.map((r) => {
    const verdict = r.good === undefined ? "" : r.good ? ", better" : ", worse";
    return `- ${r.label}: ${fmt(r.a, r.unit)} vs ${fmt(r.b, r.unit)} (${signed(r.diff, r.unit)}${r.pct !== undefined && r.unit === "" ? `, ${signed(r.pct, "%")}` : ""}${verdict})`;
  });
  return `${head}:\n${lines.join("\n")}`;
}

// ---------- resolving markers ----------

/** Look up the report a ref points at: an item of the conversation ("item1", ...), "hovered" while there is just one, or a slot id. `label` is the item's name. */
export type RefLookup = (ref: string) => { report: ItemReport; label: string } | undefined;

/**
 * Data for one marker, or undefined when it can't be drawn (unknown name, unknown ref, wrong argument count).
 * `onDrop` hears why, for the log.
 */
export function resolveMarker(name: string, args: string[], lookup: RefLookup, onDrop?: (why: string) => void, market?: ReadonlyMap<string, MarketCardData>, docIds?: ReadonlySet<string>): ComponentData | undefined {
  const drop = (why: string): undefined => (onDrop?.(why), undefined);
  if (name === "doc") {
    const id = args.length === 1 ? args[0]! : "";
    return docIds?.has(id) ? { type: "doc", id } : drop(`no document ${args.join(",") || "(none)"}`);
  }
  if (name === "market") {
    const card = args.length === 1 ? market?.get(args[0]!) : undefined;
    return card ?? drop(`no market card ${args.join(",") || "(none)"}`);
  }
  if (name === "item") {
    if (args.length !== 1) return drop(`item takes one ref, got ${args.length}`);
    const found = lookup(args[0]!);
    return found ? itemCard(found.report) : drop(`no item for ${args[0]}`);
  }
  if (name === "compare") {
    if (args.length !== 2) return drop(`compare takes two refs, got ${args.length}`);
    const a = lookup(args[0]!);
    const b = lookup(args[1]!);
    if (!a || !b) return drop(`no item for ${!a ? args[0] : args[1]}`);
    // Two items of the conversation are compared under their own names (with their refs when the names are the same).
    if (args.every((r) => /^item\d+$/.test(r))) {
      const same = a.label === b.label;
      return compareItems(a.report, b.report, { a: same ? `${a.label} (${args[0]})` : a.label, b: same ? `${b.label} (${args[1]})` : b.label });
    }
    const hovered = args[0] === "hovered" || args[1] === "hovered";
    const col = (ref: string, label: string): string => (ref === "hovered" ? "This" : hovered ? "Worn" : label);
    return compareItems(a.report, b.report, { a: col(args[0]!, a.label), b: col(args[1]!, b.label), slot: args[1] === "hovered" ? undefined : b.label });
  }
  return drop(`unknown component ${name}`);
}
