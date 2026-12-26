import type { ItemReport, ModReport } from "../analyze";
import { templateOf, textSlots } from "../data/gamedata";
import type { ParsedMod } from "../item/types";
import { displayText } from "./catalog";
import { playerClass } from "../trade/query";
import { CURRENCY_NAMES, estimateFacts, plural, type PriceOutcome } from "../trade/service";
import type { ParsedGem } from "../gem/types";
import { gemCard, normalCard, notTradable, stackableCard, textCard } from "./otheritems";
import type { MarketCardData, MarketRow } from "./types";
import { ATTACK_FLAT, average, FLAT_CATEGORY, FALLBACK_FILTERS, KEPT_WHEN_LOW, MAX_FILTERS, START_FILTERS, weightOf } from "./weights";
import { categoryFor } from "../trade/query";

export { MAX_FILTERS, START_FILTERS };

// Decision 0026. A price check turns one item into a Market search that finds comparable items.
// The game's own Shift+Alt+click filters on everything the item has, at its exact rolls, so it usually finds nothing.
// Here: a few modifiers that drive value, at or below the item's own roll. Pure: no model, no network, no prices.

export type PriceCheck =
  | { card: MarketCardData }
  /** Currency has no modifiers: the caller looks up the exchange rate for `name`. */
  | { currency: { name: string; amount: number }; /** Not on the exchange: searched by name on the trade site instead (decision 0027). */ fallback?: MarketCardData }
  /** Something this way of checking can't do, said plainly. */
  | { message: string };


/** A modifier in the lower half of its tiers says little about the item. */
function lowTier(tier: number, count: number): boolean {
  return (count - tier + 1) / count < 0.5;
}

const SINGLE_ELEMENT = /\bto (fire|cold|lightning) resistance$/i;

/** The share of the item's own total elemental resistance the search asks for, and the looser one. */
export const RESIST_SHARE = [0.9, 0.8];
/** Below this total (about one good line) the resistances stay single lines; from it they are priced as one total, the way players price a ring or a body armour. */
const RESIST_TOTAL_MIN = 80;

/** What one resistance line adds to the total elemental resistance: "all Elemental" three times, "Fire and Cold" twice, a single one once. */
function elementalShare(text: string): number {
  if (/\bto all Elemental Resistances?$/i.test(text)) return 3;
  const m = /\bto ((?:fire|cold|lightning)(?: and (?:fire|cold|lightning))?) resistances?$/i.exec(text);
  return m ? m[1]!.split(" and ").length : 0;
}

/**
 * The item's total elemental resistance, as the trade site's pseudo total counts it: every implicit, explicit, fractured, desecrated or crafted line
 * (a rune doesn't count). Chaos resistance is not elemental and stays a line of its own.
 */
export function totalElementalResistance(mods: readonly ParsedMod[]): number {
  let total = 0;
  for (const m of mods) {
    if (m.unrevealed || !["implicit", "explicit", "fractured", "desecrated", "crafted"].includes(m.kind)) continue;
    const share = elementalShare(m.text);
    const value = m.values[0];
    if (share && value !== undefined) total += share * value;
  }
  return total;
}
const round = (n: number): number => Math.round(n * 100) / 100;

const LIFE_LINE = /^\+?#? to maximum Life$/i;
const CHAOS_LINE = /\bto chaos resistance$/i;
const ATTRIBUTE_LINE = /\bto (all attributes|(?:strength|dexterity|intelligence)(?: and (?:strength|dexterity|intelligence))?)$/i;
const ATTRIBUTES = ["Strength", "Dexterity", "Intelligence"];
/** A total the trade site has as one pseudo stat, added up over the item's modifiers. */
interface Total {
  /** The end of the site's pseudo stat text. */
  text: string;
  value: number;
  /** The lines it replaces in the search. */
  covers: RegExp;
}

/** Every implicit and explicit kind of modifier that counts towards a total (a rune doesn't). */
const countedMods = (mods: readonly ParsedMod[]): ParsedMod[] => mods.filter((m) => !m.unrevealed && ["implicit", "explicit", "fractured", "desecrated", "crafted"].includes(m.kind));

/**
 * The item's life, chaos resistance and attribute totals, as the site's pseudo stats add them up. "to all Attributes" counts once
 * towards each attribute, so a total of attributes counts it three times; several attributes are one total, one attribute its own.
 */
export function itemTotals(mods: readonly ParsedMod[]): Total[] {
  let life = 0;
  let chaos = 0;
  const attributes = new Map<string, number>();
  let all = 0;
  for (const m of countedMods(mods)) {
    for (const text of [m.text, ...(m.extraLines ?? [])]) {
      const value = textSlots(text)[0]?.[0];
      if (value === undefined) continue;
      const template = displayText(text);
      if (LIFE_LINE.test(template)) life += value;
      else if (CHAOS_LINE.test(template)) chaos += value;
      const hit = ATTRIBUTE_LINE.exec(template);
      if (!hit) continue;
      if (/all/i.test(hit[1]!)) all += value;
      else for (const a of hit[1]!.split(/ and /i)) attributes.set(a.toLowerCase(), (attributes.get(a.toLowerCase()) ?? 0) + value);
    }
  }
  const out: Total[] = [];
  if (life) out.push({ text: "total maximum Life", value: life, covers: LIFE_LINE });
  if (chaos) out.push({ text: "total to Chaos Resistance", value: chaos, covers: CHAOS_LINE });
  const named = ATTRIBUTES.filter((a) => attributes.has(a.toLowerCase()));
  const sum = named.reduce((s, a) => s + attributes.get(a.toLowerCase())!, 0) + all * ATTRIBUTES.length;
  if (named.length > 1 || all) out.push({ text: "total to Attributes", value: sum, covers: ATTRIBUTE_LINE });
  else if (named.length === 1) out.push({ text: `total to ${named[0]}`, value: sum, covers: ATTRIBUTE_LINE });
  return out;
}

interface Line {
  /** What to type in the Market: the mod's text with #. */
  text: string;
  key: string;
  value?: number;
  /** The range the line rolled in, from the game data's tier (or the copy, for a unique). */
  range?: [number, number];
  /** The next tier down, for loosening. */
  lowerTierMin?: number;
  tier: number;
  tierCount: number;
  twoNumbers: boolean;
  /** The roll as written, for a line with two numbers. */
  shown: string;
  /** Set when `value` is an average: the two numbers as the item shows them. */
  roll?: string;
  /** A line with two numbers, as the site compares it: the average of the roll, of the tier's range and of the next tier down's low ends. */
  averaged?: { value: number; range?: [number, number]; lowerTierMin?: number; roll: string };
  /** A desecrated or fractured modifier. */
  kind?: "desecrated" | "fractured";
}

const words = (s: string): string => s.replace(/\s+/g, " ").trim();

function averagedOf(slots: Array<[number, number]>, def: Array<[number, number]>, lower: Array<[number, number]>): NonNullable<Line["averaged"]> {
  const [a, b] = [slots[0]![0], slots[1]![0]];
  return {
    value: average(a, b),
    ...(def.length === 2 ? { range: [average(def[0]![0], def[1]![0]), average(def[0]![1], def[1]![1])] as [number, number] } : {}),
    ...(lower.length === 2 ? { lowerTierMin: average(lower[0]![0], lower[1]![0]) } : {}),
    roll: `Adds ${a} to ${b}`,
  };
}

/** The lines of one modifier that can be searched, or named when they have two numbers. */
function linesOf(r: ModReport): Line[] {
  const m: ParsedMod = r.mod;
  const copied = [m.text, ...(m.extraLines ?? [])];
  const match = r.match;
  const defLines = match ? match.def.text.split("\n").map((l) => l.trim()) : [];
  const lower = match ? match.ladder[match.tier] : undefined;
  const lowerLines = lower ? lower.text.split("\n").map((l) => l.trim()) : [];
  return copied.map((line, i) => {
    const key = templateOf(line);
    const slots = textSlots(line);
    const def = defLines.find((d) => templateOf(d) === key) ?? defLines[i];
    const defSlots = def ? textSlots(def) : [];
    const lowerDef = lowerLines.find((d) => templateOf(d) === key);
    const lowerSlots = lowerDef ? textSlots(lowerDef) : [];
    const tier = match?.tier ?? 0;
    const tierCount = match?.tierCount ?? 0;
    const single = slots.length === 1;
    // A unique has no tiers: the copy's own range, when it showed one.
    const copyRange = i === 0 && single ? m.ranges[0] : undefined;
    const range: [number, number] | undefined = single ? (defSlots.length === 1 ? defSlots[0] : copyRange ?? undefined) : undefined;
    return {
      text: displayText(def ?? line),
      key,
      ...(single ? { value: slots[0]![0] } : {}),
      ...(range ? { range } : {}),
      ...(lowerSlots.length === 1 ? { lowerTierMin: lowerSlots[0]![0] } : {}),
      tier,
      tierCount,
      twoNumbers: slots.length > 1,
      shown: words(line),
      ...(slots.length === 2 ? { averaged: averagedOf(slots, defSlots, lowerSlots) } : {}),
      ...(m.kind === "desecrated" || m.kind === "fractured" ? { kind: m.kind } : {}),
    };
  });
}

const FACT_NUMBER = (n: number): string => String(Math.round(n * 10) / 10);

const RANGE = /(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/g;
const avgRanges = (text: string | undefined): number | undefined => {
  const all = [...(text ?? "").matchAll(RANGE)];
  return all.length ? all.reduce((sum, m) => sum + (Number(m[1]) + Number(m[2])) / 2, 0) : undefined;
};
const shownNumber = (text: string | undefined): number | undefined => {
  const n = Number(/\d+(?:\.\d+)?/.exec(text ?? "")?.[0]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const tenth = (n: number): number => Math.round(n * 10) / 10;

interface Own {
  dps?: number;
  pdps?: number;
  edps?: number;
  aps?: number;
  ar?: number;
  ev?: number;
  es?: number;
  /** Read from the item's displayed lines (quality, runes and unmatched modifiers included), not from the model. */
  shown: boolean;
}

/**
 * The item's own DPS and defences, as the trade site's filters take them (decision 0027): from the lines the copy displays
 * (Physical Damage, Elemental Damage, Attacks per Second, Armour, Evasion Rating, Energy Shield), because the site uses the
 * displayed values. Our model is the fallback only when a line is missing: it leaves out runes and unique modifiers.
 */
function ownNumbers(report: ItemReport): Own {
  const props = report.item.properties;
  const own: Own = { shown: false };
  const w = report.weapon?.modeled;
  const aps = shownNumber(props["Attacks per Second"]);
  const phys = avgRanges(props["Physical Damage"]);
  // The tooltip shows elemental damage as "Elemental Damage" or, one line per element, "Fire Damage", "Cold Damage", "Lightning Damage";
  // chaos damage counts toward DPS but isn't elemental.
  const ele = ["Elemental Damage", "Fire Damage", "Cold Damage", "Lightning Damage"].reduce<number | undefined>((sum, k) => {
    const v = avgRanges(props[k]);
    return v === undefined ? sum : (sum ?? 0) + v;
  }, undefined);
  const chaos = avgRanges(props["Chaos Damage"]);
  if (aps && (phys !== undefined || ele !== undefined || chaos !== undefined)) {
    const pdps = (phys ?? 0) * aps;
    const edps = (ele ?? 0) * aps;
    const cdps = (chaos ?? 0) * aps;
    Object.assign(own, { dps: tenth(pdps + edps + cdps), pdps: tenth(pdps), edps: tenth(edps), aps, shown: true });
  } else if (w && w.totalDps > 0) Object.assign(own, { dps: tenth(w.totalDps), pdps: tenth(w.physicalDps), edps: tenth(w.elementalDps), aps: w.attacksPerSecond });
  const d = report.defence?.modeled;
  const ar = shownNumber(props["Armour"]);
  const ev = shownNumber(props["Evasion Rating"]);
  const es = shownNumber(props["Energy Shield"]);
  if (ar || ev || es) {
    Object.assign(own, { ...(ar ? { ar } : {}), ...(ev ? { ev } : {}), ...(es ? { es } : {}), shown: true });
  } else if (d) {
    if (d.armour) own.ar = Math.round(d.armour);
    if (d.evasion) own.ev = Math.round(d.evasion);
    if (d.energyShield) own.es = Math.round(d.energyShield);
  }
  return own;
}

function factsOf(report: ItemReport): string[] {
  const facts: string[] = [];
  const o = ownNumbers(report);
  const note = o.shown ? " (as shown on the item)" : "";
  if (o.dps) {
    const chaos = o.dps - (o.pdps ?? 0) - (o.edps ?? 0);
    const parts = [o.pdps ? `physical ${FACT_NUMBER(o.pdps)}` : "", o.edps ? `elemental ${FACT_NUMBER(o.edps)}` : "", chaos > 0.05 ? `chaos ${FACT_NUMBER(chaos)}` : ""].filter(Boolean);
    const split = parts.length === 1 && o.pdps ? "all physical" : parts.join(" and ");
    facts.push(`${FACT_NUMBER(o.dps)} DPS (${split}), ${o.aps} attacks per second${note}`);
  }
  const parts = [o.ar && `${o.ar} armour`, o.ev && `${o.ev} evasion`, o.es && `${o.es} energy shield`].filter(Boolean);
  if (parts.length) facts.push(parts.join(", ") + note);
  return facts;
}

/** The numbers the trade search compares on: the same ones the card's facts line shows. */
function metricsOf(report: ItemReport): MarketCardData["metrics"] | undefined {
  const { dps, pdps, edps, ar, ev, es } = ownNumbers(report);
  const m: NonNullable<MarketCardData["metrics"]> = {
    ...(dps ? { dps, pdps: pdps ?? 0, edps: edps ?? 0 } : {}),
    ...(ar ? { ar } : {}),
    ...(ev ? { ev } : {}),
    ...(es ? { es } : {}),
  };
  return Object.keys(m).length ? m : undefined;
}

const label = (item: ItemReport["item"]): string => item.name ?? item.baseType;

/** An item level at or above this, with a top tier, may make the base itself worth something as a crafting base. */
const VALUABLE_BASE_ILVL = 65;
const TOP_TIER = 3;

/**
 * A magic item (decision 0027, amended). One that is equipped and has modifiers to search by is priced against the cheapest equal-or-better items of
 * any rarity in its category (the ceiling a buyer would pay), with its displayed defence or DPS; its own base and rarity are only a second opinion.
 * Flasks, charms, jewels, waystones and tablets keep the same-base search: their base is what they are.
 */
function magicCard(report: ItemReport): PriceCheck {
  const built = textCard(report);
  if ("message" in built) return built;
  const card = built.card;
  const category = card.trade?.category ?? "";
  if (!/^(armour|weapon|accessory)\./.test(category) || !card.rows.some((r) => r.need === "must")) return built;
  const metrics = metricsOf(report);
  const valuableBase = (report.item.itemLevel ?? 0) >= VALUABLE_BASE_ILVL && report.mods.some((m) => (m.match?.tier ?? Infinity) <= TOP_TIER);
  return { card: { ...card, ...(metrics ? { metrics } : {}), trade: { ...card.trade!, ceiling: { valuableBase } } } };
}

/**
 * The rule. For each searchable modifier line of a rare item:
 * - the minimum is the lower bound of the tier it rolled in (so an item that rolled the same tier or better matches, and never one below the item's own roll);
 * - its value is the weight of its kind (life, speed, skill levels and weapon damage over resistances over the rest, filler nothing) times how high its tier is (T1 = 1, falling to 0 at the bottom of the ladder);
 * - filler is left out, and low tiers (lower half of the ladder) too unless there is room and they still matter (KEPT_WHEN_LOW), but named;
 * - the best START_FILTERS start the search (a life, chaos resistance or attribute line counts into the site's total for it), the rest wait under "Too many results? Add:";
 * - of several elemental resistances only the best starts the search, and a total of all of them is offered as one filter (wording unverified).
 */
export function priceCheck(report: ItemReport): PriceCheck {
  const item = report.item;
  const name = label(item);
  if (item.rarity === "Gem") return { message: "Gems aren't searched by modifiers. Search the Market for the gem's name and set its level and quality." };
  const untradable = notTradable(item);
  if (untradable) return { message: untradable };
  if (/currency/i.test(item.rarity) || /Stackable Currency/i.test(item.itemClass)) {
    const stack = Number(/^\d+/.exec(item.properties["Stack Size"] ?? "")?.[0] ?? 1);
    const amount = stack > 0 ? stack : 1;
    // On the currency exchange when it is listed there; if not, the caller searches by name (decision 0027).
    return { currency: { name: item.name ?? item.baseType, amount }, fallback: stackableCard(item, amount, report.gameVersion) };
  }
  if (item.unidentified) return { message: `${name} is unidentified, so its modifiers aren't known and it can't be priced yet. Identify it first.` };
  if (item.rarity === "Normal") return normalCard(report);
  if (item.rarity === "Magic") return magicCard(report);

  const notes: string[] = [];
  if (item.corrupted) notes.push("Corrupted: set the Market's corrupted filter to match, or uncorrupted items will fill the results.");
  if (item.mods.some((m) => m.unrevealed)) notes.push("A hidden (unrevealed) modifier isn't searched.");

  const metrics = metricsOf(report);
  const base = { type: "market" as const, name, gameVersion: report.gameVersion, notes, loosen: [] as string[], corrupted: !!item.corrupted, ...(metrics ? { metrics } : {}) };
  const facts = factsOf(report);

  if (item.rarity === "Unique") return uniqueCard(report, base, facts);

  // A rare of a kind the game data has no tiers for (jewels, tablets, waystones): its modifiers are matched on their text.
  if (!report.base) return textCard(report);

  const lines: Array<Line & { mod: ModReport }> = [];
  for (const r of report.mods) {
    const k = r.mod.kind;
    if (r.mod.unrevealed || (k !== "explicit" && k !== "fractured" && k !== "crafted" && k !== "desecrated")) continue;
    for (const l of linesOf(r)) lines.push({ ...l, mod: r });
  }

  const twoNumber: string[] = [];
  const leftOutAll: string[] = [];
  const leftOut = { push: (t: string): void => void (leftOutAll.includes(t) || leftOutAll.push(t)) };
  const candidates: Array<Line & { mod: ModReport; score: number; pseudo?: boolean }> = [];
  const lowTiers: Array<Line & { mod: ModReport; score: number; entry: string; pseudo?: boolean }> = [];
  const category = categoryFor(report.base.itemClass) ?? "";
  const gear = /^(accessory|armour)\./.test(category);
  // Resistances on jewellery and armour are priced as one total across implicit, explicit and desecrated lines (how players price them), not line by line.
  const resistTotal = gear ? totalElementalResistance(item.mods) : 0;
  const pricedAsTotal = resistTotal >= RESIST_TOTAL_MIN;
  const flatSlot = FLAT_CATEGORY.test(category);
  if (pricedAsTotal) {
    const own = Math.floor(resistTotal * RESIST_SHARE[0]!);
    candidates.push({
      text: "total Elemental Resistance",
      key: "pseudo",
      value: resistTotal,
      range: [own, resistTotal],
      lowerTierMin: Math.floor(resistTotal * RESIST_SHARE[1]!),
      tier: 0,
      tierCount: 0,
      twoNumbers: false,
      shown: `${resistTotal}% total Elemental Resistance`,
      mod: lines.find((l) => elementalShare(l.text) > 0)?.mod ?? lines[0]!.mod,
      score: 4.5 * Math.min(1, resistTotal / 100),
      pseudo: true,
    });
    notes.push(`Resistances are searched as one total (${resistTotal}% elemental across the implicit and every modifier), not line by line.`);
  }
  // Life, chaos resistance and attributes on gear are searched as the site's totals: the implicit and every modifier together.
  const totals = gear ? itemTotals(item.mods) : [];
  for (const t of totals) {
    const parts = lines.filter((l) => t.covers.test(l.text) && l.tierCount);
    if (!parts.length) continue;
    const weight = weightOf(t.text, category);
    if (!weight) continue;
    // As good as its best line's tier.
    const best = parts.reduce((a, b) => ((b.tierCount - b.tier + 1) / b.tierCount > (a.tierCount - a.tier + 1) / a.tierCount ? b : a));
    const own = Math.floor(t.value * RESIST_SHARE[0]!);
    const row = {
      text: t.text,
      key: "pseudo",
      value: t.value,
      range: [own, t.value] as [number, number],
      lowerTierMin: Math.floor(t.value * RESIST_SHARE[1]!),
      tier: 0,
      tierCount: 0,
      twoNumbers: false,
      shown: `${t.value} ${t.text}`,
      mod: best.mod,
      score: weight * ((best.tierCount - best.tier + 1) / best.tierCount),
      pseudo: true,
    };
    if (lowTier(best.tier, best.tierCount)) lowTiers.push({ ...row, entry: "" });
    else candidates.push(row);
  }
  // A line a total stands for is not searched on top of it.
  const totalled = (text: string): boolean => totals.some((t) => t.covers.test(text) && (candidates.some((c) => c.pseudo && c.text === t.text) || lowTiers.some((c) => c.pseudo && c.text === t.text)));

  for (const line of lines) {
    if (totalled(line.text)) continue;
    if (pricedAsTotal && (elementalShare(line.text) > 0 || elementalShare(line.shown) > 0)) continue;
    let l = line;
    if (l.twoNumbers) {
      // Flat damage added to attacks, on the slots priced on it, is searched like any other line, on the average of its two numbers.
      if (!(flatSlot && ATTACK_FLAT.test(l.text) && l.averaged)) {
        twoNumber.push(`${l.shown}${l.tierCount ? ` (T${l.tier} of ${l.tierCount})` : ""}`);
        continue;
      }
      l = { ...l, ...l.averaged };
    }
    if (l.value === undefined) continue;
    if (!l.tierCount || !l.range) {
      leftOut.push(`${displayText(l.shown)} (tier not found in the game data)`);
      continue;
    }
    const weight = weightOf(l.text, category);
    if (weight === 0) {
      leftOut.push(`${l.text} (filler)`);
      continue;
    }
    const score = weight * ((l.tierCount - l.tier + 1) / l.tierCount);
    if (lowTier(l.tier, l.tierCount)) {
      const entry = `${l.text} (T${l.tier} of ${l.tierCount}, low tier)`;
      leftOut.push(entry);
      lowTiers.push({ ...l, score, entry });
      continue;
    }
    candidates.push({ ...l, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  // Nothing in the top half, and no DPS or defence to compare on (a ring, an amulet, a belt): start from the best one or two anyway,
  // and say so, rather than searching on the base type alone.
  let fellBack = false;
  if (!candidates.length && !metrics && lowTiers.length) {
    fellBack = true;
    lowTiers.sort((a, b) => b.score - a.score);
    for (const c of lowTiers.slice(0, FALLBACK_FILTERS)) {
      candidates.push(c);
      if (c.entry) leftOutAll.splice(leftOutAll.indexOf(c.entry), 1);
    }
  }
  // With room left in the first search, a low roll of something that still matters is better than not asking for it.
  lowTiers.sort((a, b) => b.score - a.score);
  for (const c of lowTiers) {
    if (candidates.length >= START_FILTERS) break;
    if (!KEPT_WHEN_LOW.test(c.text) || candidates.includes(c)) continue;
    candidates.push(c);
    if (c.entry) leftOutAll.splice(leftOutAll.indexOf(c.entry), 1);
  }
  candidates.sort((a, b) => b.score - a.score);

  // Of several single elemental resistances, the best starts the search; a total covers them all. The others wait behind the rest.
  const resists = candidates.filter((c) => SINGLE_ELEMENT.test(c.text));
  const final = [...candidates.filter((c) => !SINGLE_ELEMENT.test(c.text) || c === resists[0]), ...resists.slice(1)];

  const rows: MarketRow[] = final.slice(0, MAX_FILTERS).map((c, i) => ({
    ...(c.kind ? { kind: c.kind } : {}),
    ...(c.pseudo ? { pseudo: true } : {}),
    text: c.text,
    min: Math.min(c.range![0], c.value!),
    need: i < START_FILTERS ? "must" : "nice",
    current: c.value!,
    basis: "item",
    top: c.range![1],
    tier: c.tier,
    tierCount: c.tierCount,
    range: c.range!,
    ...(c.roll ? { roll: c.roll } : {}),
    ...(c.lowerTierMin !== undefined && c.lowerTierMin < Math.min(c.range![0], c.value!) ? { lowerMin: c.lowerTierMin } : {}),
  }));
  for (const c of final.slice(MAX_FILTERS)) leftOut.push(`${c.text} (T${c.tier} of ${c.tierCount}, fewer filters work better)`);

  // After a fall-back the total counts every resistance on the item, so it can stand in when no single modifier is found on the site.
  const pseudoParts = (fellBack ? [...candidates, ...lowTiers.filter((c) => !candidates.includes(c))] : candidates).filter((c) => SINGLE_ELEMENT.test(c.text));
  const pseudo = !pricedAsTotal && pseudoParts.length >= 2 ? { text: "total Elemental Resistance", min: round(pseudoParts.reduce((s, c) => s + Math.min(c.range![0], c.value!), 0)) } : undefined;

  if (fellBack) notes.push("No modifier is in the top half of its tiers, so the search starts from its best ones: expect broad results.");
  else if (!rows.length) notes.push("No modifier in the top half of its tiers, so there is little to search on beyond the base type.");

  const loosen: string[] = [];
  const musts = final.slice(0, START_FILTERS);
  const lowerable = musts.filter((c) => c.lowerTierMin !== undefined && c.lowerTierMin < Math.min(c.range![0], c.value!));
  if (lowerable.length) {
    const c = lowerable[lowerable.length - 1]!;
    loosen.push(`Lower "${c.text}" to ${c.lowerTierMin}`);
  }
  if (musts.length > 1) loosen.push(`Drop "${musts[musts.length - 1]!.text}"`);
  if (item.corrupted) loosen.push("Allow uncorrupted items");

  return {
    card: {
      ...base,
      slot: playerClass(report.base ? report.base.itemClass : item.itemClass),
      category: playerClass(report.base.itemClass),
      base: { label: item.baseType, from: "this item" },
      ...(facts.length ? { facts } : {}),
      rows,
      ...(leftOutAll.length ? { leftOut: leftOutAll } : {}),
      ...(twoNumber.length ? { twoNumber } : {}),
      ...(pseudo ? { pseudo } : {}),
      loosen,
    },
  };
}

type CardBase = Pick<MarketCardData, "type" | "name" | "gameVersion" | "notes" | "loosen" | "corrupted" | "metrics">;

/** A unique is searched by name. Only a roll that is well up its range, with its range known, is worth a filter. */
function uniqueCard(report: ItemReport, base: CardBase, facts: string[]): PriceCheck {
  const item = report.item;
  const rows: MarketRow[] = [];
  const leftOut: string[] = [];
  const twoNumber: string[] = [];
  const rolls: Array<{ text: string; value: number; range: [number, number]; share: number }> = [];
  for (const m of item.mods) {
    if (m.kind === "implicit" || m.kind === "rune" || m.kind === "enchant" || m.unrevealed) continue;
    const lines = [m.text, ...(m.extraLines ?? [])];
    lines.forEach((line, i) => {
      const slots = textSlots(line);
      if (slots.length > 1) {
        twoNumber.push(words(line));
        return;
      }
      const range = i === 0 && slots.length === 1 ? m.ranges[0] : undefined;
      if (slots.length !== 1 || !range || range[0] === range[1]) return;
      const value = slots[0]![0];
      rolls.push({ text: displayText(line), value, range, share: (value - range[0]) / (range[1] - range[0]) });
    });
  }
  // Only rolls in the upper half of their range raise the item above another copy of it.
  const good = rolls.filter((r) => r.share >= 0.5).sort((a, b) => b.share - a.share).slice(0, START_FILTERS);
  for (const r of good) {
    // Halfway between the bottom of the range and the roll, rounded down: copies at least that good match.
    const min = Math.floor(r.range[0] + (r.value - r.range[0]) / 2);
    rows.push({ text: r.text, min, need: "must", current: r.value, basis: "item", top: r.range[1], tier: 0, tierCount: 0, range: r.range });
  }
  for (const r of rolls) if (!good.includes(r)) leftOut.push(`${r.text} (rolled ${r.value} of ${r.range[0]}\u2013${r.range[1]}, not high enough to matter)`);
  if (!rolls.length && !item.advanced) base.notes.push("This copy showed no roll ranges, so only the name is searched.");
  const loosen = rows.length ? [`Drop "${rows[rows.length - 1]!.text}"`] : [];
  return {
    card: {
      ...base,
      slot: "Unique",
      category: playerClass(report.base?.itemClass ?? item.itemClass),
      searchName: item.name ?? item.baseType,
      // The same unique sells very differently on another base, so the search names the base too (without a name line there is only the base).
      ...(item.name ? { searchType: item.baseType } : {}),
      base: { label: item.baseType, from: "this item" },
      ...(facts.length ? { facts } : {}),
      rows,
      ...(leftOut.length ? { leftOut } : {}),
      ...(twoNumber.length ? { twoNumber } : {}),
      ...(rolls.length && !good.length && !twoNumber.length ? { lowRolls: true } : {}),
      loosen,
    },
  };
}

/** The card as plain text for the model, with the rule that it never gives a price. */
export function priceFacts(c: MarketCardData, id: string, outcome?: PriceOutcome): string {
  return [`Price check of ${c.name} (game ${c.gameVersion}). The app draws the card when your answer has this line on its own line: [[market:${id}]]. The card holds every number and what to do when there are too many or no results: don't repeat them.`, ...priceLines(c, outcome)].join("\n");
}

function priceLines(c: MarketCardData, outcome?: PriceOutcome): string[] {
  const out: string[] = [];
  if (outcome?.kind === "estimate" || outcome?.kind === "asking") out.push(...estimateFacts(outcome));
  else {
    out.push("The app knows no price: never state, estimate or compare one, and never say what is for sale.");
    if (outcome?.kind === "none") out.push(...estimateFacts(outcome));
  }
  if (c.searchName) out.push(`A unique: search by its name "${c.searchName}".`);
  if (c.trade?.type) out.push(`Search by the base type or name "${c.trade.type}".`);
  for (const f of c.facts ?? []) out.push(`Item: ${f}.`);
  for (const r of c.rows) {
    const rolled = r.roll ? `rolled ${r.roll}, average ${r.current}` : `rolled ${r.current}`;
    const range = r.pseudo ? `, ${r.current} in total on this item` : r.range ? `, ${rolled} of ${r.range[0]}\u2013${r.range[1]}` : "";
    out.push(`- ${r.text}: search ${r.negative ? "at most" : "at least"} ${r.min}${r.tierCount ? ` (T${r.tier} of ${r.tierCount})` : ""}${range}; ${r.need === "must" ? "valuable, a starting filter" : "valuable, added only when there are too many results"}`);
  }
  if (c.pseudo) out.push(`A total "${c.pseudo.text}" of at least ${c.pseudo.min} covers the resistances (wording not verified; the card says so).`);
  for (const t of c.twoNumber ?? []) out.push(`Rolls with two numbers, so no minimum: ${t}. Valuable if high; the card names it.`);
  for (const l of c.leftOut ?? []) out.push(`Filler or low tier, left out: ${l}`);
  for (const n of c.notes) out.push(`Note: ${n}`);
  return out;
}

/** The sentence a price check of something that has no card gives, for the model. */
export function priceMessageFacts(message: string): string {
  return `${message}\nSay this in one short line. The app knows no prices.`;
}

/** The bold line over a price check card when no model wrote one. States no price. */
export function priceHeadline(c: MarketCardData): string {
  const t = c.trade;
  if (t && !c.searchName) {
    const starts = c.rows.filter((r) => r.need === "must").map((r) => r.text.replace(/[+#%]/g, "").replace(/\s+/g, " ").trim().replace(/^to /i, ""));
    const what = t.type ? `"${t.type}"` : t.tier !== undefined ? `waystones of tier ${t.tier} or higher` : "this item";
    return starts.length ? `Search ${what} with ${starts.join(" and ")}.` : `Search ${what}.`;
  }
  if (c.searchName) return c.rows.length ? `Search "${c.searchName}" by name, then add its best roll.` : `Search "${c.searchName}" by name.`;
  // A total reads as what it totals: "total maximum Life" is "maximum Life" (the resistance total keeps its name).
  const starts = c.rows.filter((r) => r.need === "must").map((r) => r.text.replace(/[+#%]/g, "").replace(/\s+/g, " ").trim().replace(/^total (?=maximum|to )/i, "").replace(/^to /i, ""));
  if (!starts.length) return "Nothing stands out to search on.";
  return `Start with ${starts.length > 2 ? `${starts.slice(0, -1).join(", ")} and ${starts.at(-1)}` : starts.join(" and ")}.`;
}

// ---------- the question that is only a price check ----------

/** "this", "it", "that", "these": what a price request points at (the item itself comes from the question's tokens, or the thread). */
const IT = "(?:this|it|that|this one|that one|this item|these|them|those|its)";
const PRICE_WORD = "(?:price|cost|value|worth)";
/**
 * A typed price request, by its words with the items taken out of them: the whole text must be one of these shapes, with nothing else asked
 * ("is it worth using?", "what's this worth to my build", "how much damage" are not: they go to the model, which has the price_check tool
 * for the mixed ones such as "price check this and tell me if I should use it"). Matched after the text is lowercased and its punctuation removed.
 */
const PRICE_REQUESTS: RegExp[] = [
  // "price check", "pc", "p/c", "pricecheck", "price", "value", "worth", "estimated cost", each optionally "this".
  new RegExp(`^(?:please )?(?:price ?check|pricecheck|pc|p/c|price|value|cost|(?:est(?:imated|imate)?) (?:cost|price|value|worth))(?: ${IT})?(?: please)?$`),
  // Just "worth?" (not "worth it?", which asks whether it is worthwhile).
  /^(?:please )?worth$/,
  // "price this", "value it", "appraise this".
  new RegExp(`^(?:please )?(?:price|value|appraise|check the price of|price up) ${IT}(?: please)?$`),
  // "what's this worth", "what is the price", "whats its value".
  new RegExp(`^(?:please )?(?:what'?s|what is|whats) (?:${IT}|the|its|it'?s) ?(?:${IT})? ?${PRICE_WORD}(?: of ${IT})?$`),
  // "how much", "how much is this", "how much is this worth", "how much does it cost".
  new RegExp(`^(?:please )?how much(?: (?:is|are|does|would|will|do))?(?: ${IT})?(?: (?:worth|cost|go for|sell for|be worth))?$`),
  // "how much should I sell it for", "how much can I get for this", "how much do I ask for it".
  new RegExp(`^(?:please )?how much (?:should|can|could|do|would) i (?:sell|list|price|ask for|get for|get|ask)(?: ${IT})?(?: for)?$`),
  // "what can I sell this for", "what could I get for it".
  new RegExp(`^(?:please )?what (?:can|could|should) i (?:sell|list|get for|get|ask for|price)(?: ${IT})?(?: for)?$`),
  // "is this worth anything", "is it worth much", "is this worth selling".
  new RegExp(`^(?:please )?is ${IT} worth (?:anything|something|much|a lot|selling|listing)$`),
];

/** Is the whole question just a price request ("price check", "pc", "how much is this worth")? Pass the question's own words, without its items. */
export function isPriceQuestion(question: string): boolean {
  const q = question
    .toLowerCase()
    .replace(/[\u2019`]/g, "'")
    .replace(/[?!.,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return !!q && PRICE_REQUESTS.some((re) => re.test(q));
}

/**
 * The items a pure price request checks, in order: every item the question holds (so "pc [a] [b]" checks both), or with none the thread's latest
 * item (the one added last). Refs, in the order they should be answered.
 */
export function priceTargets(held: readonly string[], addedLast: string | undefined): string[] {
  const own = held.filter((r, i) => held.indexOf(r) === i);
  if (own.length) return own;
  return addedLast ? [addedLast] : [];
}

export interface InstantPrice {
  /** The bold headline and, with a card, its marker. */
  text: string;
  components: Record<string, MarketCardData>;
  /** Currency: no card; the caller looks up the rate for the stack. */
  currency?: { name: string; amount: number };
  /** Currency the exchange doesn't list: the card to search by name on the trade site instead. */
  fallback?: MarketCardData;
}

/** The whole answer to a price question, from the engine alone: what the Price check button shows. */
export function priceAnswer(report: ItemReport): InstantPrice {
  return answerOf(priceCheck(report));
}

/** A price check of a gem: by name, with its level, quality and sockets. */
export function gemPriceCheck(gem: ParsedGem, gameVersion: string): PriceCheck {
  const g = gemCard(gem, gameVersion);
  return "card" in g ? g : { message: g.message };
}

export const gemPriceAnswer = (gem: ParsedGem, gameVersion: string): InstantPrice => answerOf(gemPriceCheck(gem, gameVersion));

/** The answer of a check by name (no item): the headline and the card, or the currency to look up, or the plain sentence. */
export const namedAnswer = (r: PriceCheck): InstantPrice => answerOf(r);

function answerOf(r: PriceCheck): InstantPrice {
  if ("card" in r) return { text: `**${priceHeadline(r.card)}**\n\n[[market:p1]]`, components: { "market:p1": r.card } };
  if ("currency" in r) return { text: "", components: {}, currency: r.currency, ...(r.fallback ? { fallback: r.fallback } : {}) };
  return { text: `**${r.message}**`, components: {} };
}

// ---------- no value judgements ----------

const JUDGEMENT = new RegExp(
  [
    "\\b(?:worthless|low[- ]value|high[- ]value|vendor trash|trash|junk|cheap|cheaper|expensive|pricey|overpriced)\\b",
    "\\bworth (?:very |that |too )?(?:little|nothing|much|a lot|a fortune|more|less|anything)\\b",
    "\\b(?:raises?|lowers?|cuts?|reduces?|drops?|boosts?|hurts?|increases?|decreases?|drives?|drive|adds? to|improves?|kills?|tanks?) (?:its |the |this item's |an item's )?(?:price|resale|value|worth)\\b",
    "\\b(?:price|resale value|resale price)\\b",
  ].join("|"),
  "i",
);

// A number before a currency: the short names players type, and every name and plural of the trade site's currencies (never the bare word "chance").
const CURRENCY_WORDS = [...new Set(Object.values(CURRENCY_NAMES).flatMap((n) => [n, plural(n)]))].map((n) => n.toLowerCase().replace(/[^a-z0-9' ]/g, "\\$&")).sort((x, y) => y.length - x.length);
const AMOUNT = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(?:x\\s*)?(?:${CURRENCY_WORDS.join("|")}|exalted|exalts?|ex|divines?|div|regals?|chaos|c|chance orbs?)\\b`, "gi");

/** With an estimate, a sentence may judge the item, but any price in it must be one of the estimate's own numbers. */
function foreignAmount(sentence: string, allowed: string[]): boolean {
  for (const m of sentence.matchAll(AMOUNT)) if (!allowed.includes(m[1]!.replace(",", "."))) return true;
  return false;
}

/**
 * The price check card says what to search for; the app knows no prices, so a sentence that judges what the item is worth,
 * or says what raises or cuts its price, is removed, the way withoutFilterAdvice removes advice about result counts.
 * With a real estimate (decision 0027) judgements are allowed, but a price in a sentence must be one of the estimate's numbers.
 * Never leaves an empty answer: with nothing left but markers, the engine's headline is put in front.
 */
export function withoutValueJudgements(text: string, fallback: string, estimate?: { numbers: string[] }): string {
  const bad = (x: string): boolean => (estimate ? foreignAmount(x, estimate.numbers) : JUDGEMENT.test(x));
  const out: string[] = [];
  for (const line of text.split("\n")) {
    if (/^\s*\[\[/.test(line) || !bad(line)) {
      out.push(line);
      continue;
    }
    const [, bullet = "", rest = ""] = /^(\s*(?:[-*]|\d+\.)\s+)?(.*)$/.exec(line) ?? [];
    const kept = rest.split(/(?<=[.!?]\**)\s+|;\s+/).filter((x) => x && !bad(x)).join(" ");
    if (kept) out.push(bullet + kept);
  }
  const cleaned = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const prose = cleaned.split("\n").filter((l) => l.trim() && !/^\s*\[\[/.test(l));
  // The verdict line went, or everything did: the engine's headline takes its place.
  const first = (t: string): string => t.split("\n").find((l) => l.trim())?.trim() ?? "";
  const lostVerdict = first(text).startsWith("**") && !first(cleaned).startsWith("**");
  return prose.length && !lostVerdict ? cleaned : `**${fallback.replace(/^\*\*|\*\*$/g, "")}**${cleaned ? `\n\n${cleaned}` : ""}`;
}
