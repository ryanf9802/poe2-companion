import { templateOf, textSlots, type GameDataIndex } from "../data/gamedata";
import type { BaseItem } from "../data/types";
import { SLOT_LABELS, SLOTS, type GearEntry, type Profile, type SlotId } from "../profile";
import { buildCatalog, namesLine, resolveStat, type Catalog, type StatEntry } from "./catalog";
import { defaultStatsFor } from "./defaults";
import type { MarketCardData, MarketPseudo, MarketRow } from "./types";

// Decision 0025. Everything here is computed from the mod and base data and the saved profile: no model, no network.

export interface MarketRequest {
  /** A slot id ("helmet", "ring2") or a loose name ("body armour", "ring"). */
  slot: string;
  /** The weapon or off-hand class ("Bow", "Two Hand Sword"), when the slot holds nothing recorded. */
  itemClass?: string;
  /** Stats in order of importance, as the model names them. Empty or absent: the default order for the category. */
  stats?: string[];
  /** The player's price limit, passed through. */
  budget?: { amount: number; currency: string };
}

export interface MarketPlan {
  card: MarketCardData;
  /** Names the model gave that matched no stat, or several. */
  unresolved: Array<{ name: string; candidates: string[] }>;
  /** Every stat that can roll on the slot at the character's level (text), for correcting a choice. */
  available: string[];
  /** Stats that exist on the slot but need a higher level. */
  tooHigh: string[];
  /** Lines with two numbers that roll here but can't be a row with one minimum. */
  twoNumbers: string[];
  /** True when the stats were the app's default order, not the model's. */
  usedDefault: boolean;
}

export const MAX_ROWS = 5;

// ---------- the slot ----------

const ALIASES: Array<[RegExp, SlotId | "ring"]> = [
  [/^(helmet|helm|head|hat)s?$/, "helmet"],
  [/^(bodyarmou?rs?|body|chest|chestpiece|armou?rs?)$/, "bodyArmour"],
  [/^(gloves?|gauntlets?|hands?)$/, "gloves"],
  [/^(boots?|shoes?|feet)$/, "boots"],
  [/^(amulets?|necklaces?|neck)$/, "amulet"],
  [/^rings?$/, "ring"],
  [/^belts?$/, "belt"],
];

/** The slot a name means: a slot id, a label or a loose word. "ring" means either ring slot. */
export function resolveSlot(name: string): SlotId | "ring" | undefined {
  const flat = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const exact = SLOTS.find((s) => s.toLowerCase() === flat || SLOT_LABELS[s].toLowerCase().replace(/[^a-z0-9]/g, "") === flat);
  if (exact) return exact;
  return ALIASES.find(([re]) => re.test(flat))?.[1];
}

/** Category name in the data for a fixed slot. */
const SLOT_CLASS: Partial<Record<SlotId | "ring", string>> = { helmet: "Helmet", bodyArmour: "Body Armour", gloves: "Gloves", boots: "Boots", amulet: "Amulet", ring: "Ring", ring1: "Ring", ring2: "Ring", belt: "Belt" };

const flat = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The data's category for a class name such as "Two Hand Swords" or "Bow". */
export function dataClassOf(index: GameDataIndex, name: string): string | undefined {
  const classes = [...new Set(index.data.bases.map((b) => b.itemClass))].filter((c) => c !== "HiddenItem" && c !== "FishingRod");
  const want = flat(name).replace(/s$/, "");
  return classes.find((c) => flat(c).replace(/s$/, "") === want) ?? classes.find((c) => want === "staves" && flat(c) === "staff");
}

export function marketClasses(index: GameDataIndex): string[] {
  return [...new Set(index.data.bases.map((b) => b.itemClass))].filter((c) => c !== "HiddenItem" && c !== "FishingRod").sort();
}

// ---------- the base type ----------

const DEFENCE_LABEL: Record<string, string> = {
  str_armour: "armour",
  dex_armour: "evasion",
  int_armour: "energy shield",
  str_dex_armour: "armour/evasion",
  str_int_armour: "armour/energy shield",
  dex_int_armour: "evasion/energy shield",
  str_dex_int_armour: "armour/evasion/energy shield",
};
const PROP_TAG: Array<[RegExp, string]> = [[/^Armour$/i, "str_armour"], [/^Evasion/i, "dex_armour"], [/^Energy Shield$/i, "int_armour"]];

function defenceTagOf(base: BaseItem | undefined): string | undefined {
  return base?.tags.find((t) => DEFENCE_LABEL[t]);
}

interface Defence {
  tag: string;
  from: string;
}

/** Armour, evasion, energy shield or a mix, from what the character wears: the item in the slot first, then the most common among the other armour pieces. */
function defenceFor(index: GameDataIndex, profile: Profile | undefined, slot: SlotId | "ring"): Defence | undefined {
  if (!profile) return undefined;
  const tagOfEntry = (e: GearEntry | undefined): string | undefined => {
    if (!e) return undefined;
    const base = index.findBase(e.item.baseType);
    const tag = defenceTagOf(base);
    if (tag) return tag;
    const keys = Object.keys(e.item.properties);
    const parts = PROP_TAG.filter(([re]) => keys.some((k) => re.test(k))).map(([, t]) => t.replace(/_armour$/, ""));
    return parts.length ? [...parts].sort((a, b) => ["str", "dex", "int"].indexOf(a) - ["str", "dex", "int"].indexOf(b)).join("_") + "_armour" : undefined;
  };
  if (slot !== "ring") {
    const own = tagOfEntry(profile.gear[slot]);
    if (own && DEFENCE_LABEL[own]) return { tag: own, from: `your ${SLOT_LABELS[slot].toLowerCase()}` };
  }
  const counts = new Map<string, number>();
  for (const s of ["bodyArmour", "helmet", "gloves", "boots"] as const) {
    if (s === slot) continue;
    const tag = tagOfEntry(profile.gear[s]);
    if (tag && DEFENCE_LABEL[tag]) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (best) return { tag: best[0], from: "your other armour" };
  return undefined;
}

const ARMOUR_CLASSES = new Set(["Helmet", "Body Armour", "Gloves", "Boots"]);

// ---------- the player's own item ----------

interface Own {
  value: number;
  slot?: string;
}

/** The value of one stat on a recorded item: explicit modifiers only, added together. Undefined when the line has no number. */
function ownValue(entry: GearEntry, key: string): number {
  let total = 0;
  for (const m of entry.item.mods) {
    if (m.unrevealed || m.kind === "implicit" || m.kind === "rune" || m.kind === "enchant") continue;
    for (const line of [m.text, ...(m.extraLines ?? [])]) {
      if (templateOf(line) !== key) continue;
      const slots = textSlots(line);
      if (slots.length === 1) total += slots[0]![0];
    }
  }
  return total;
}

/** The weakest recorded item among the slots this category goes in, for one stat: the one the new item would replace. */
function ownFor(profile: Profile | undefined, slots: SlotId[], key: string): Own | undefined {
  if (!profile) return undefined;
  const recorded = slots.map((s) => ({ s, e: profile.gear[s] }));
  if (!recorded.some((r) => r.e)) return undefined;
  const values = recorded.map((r) => ({ slot: r.s, value: r.e ? ownValue(r.e, key) : 0 }));
  const weakest = values.sort((a, b) => a.value - b.value)[0]!;
  return { value: weakest.value, ...(slots.length > 1 ? { slot: SLOT_LABELS[weakest.slot] } : {}) };
}

// ---------- the plan ----------

const round = (n: number): number => Math.round(n * 100) / 100;

/** The smallest step a number of this stat moves by: whole numbers, or tenths when the ladder has decimals. */
function stepOf(entry: StatEntry): number {
  return entry.tiers.every((t) => Number.isInteger(t.min) && Number.isInteger(t.max)) ? 1 : 0.1;
}

/**
 * The tier rule: ask for at least the lowest roll of the second-best tier the character's level allows
 * (the lowest roll of the only tier there is, when there is one). The best tier alone is rare, so asking for it
 * finds almost nothing; the second best still means a strong roll. Never below the player's own item.
 */
export function minimumFor(entry: StatEntry, own: number | undefined): Pick<MarketRow, "min" | "basis" | "top" | "tier" | "tierCount"> {
  const wearable = entry.tiers.filter((t) => t.wearable);
  const best = wearable[0]!;
  const asked = wearable[Math.min(1, wearable.length - 1)]!;
  const step = stepOf(entry);
  const common = { top: best.max, tierCount: entry.tiers.length };
  if (own !== undefined && own + step > best.max) return { ...common, min: round(own), basis: "capped", tier: best.tier };
  if (own !== undefined && own + step > asked.min) {
    const min = round(own + step);
    // The tier the new minimum falls in.
    const tier = (wearable.filter((t) => t.min <= min).sort((a, b) => a.tier - b.tier)[0] ?? asked).tier;
    return { ...common, min, basis: "yours", tier };
  }
  return { ...common, min: asked.min, basis: "tier", tier: asked.tier };
}

/** What to change when nothing shows, for the filters to start with. The others are only added when there are too many results. */
function loosenSteps(rows: MarketRow[], entries: StatEntry[], maxPrice: string | undefined): string[] {
  const steps: string[] = [];
  // A looser minimum: the next tier down from the one asked for, never below the player's own item.
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.basis !== "tier" || r.need !== "must") continue;
    const wearable = entries[i]!.tiers.filter((t) => t.wearable);
    const lower = wearable[Math.min(2, wearable.length - 1)]!;
    if (lower.min < r.min) {
      steps.push(`Lower "${r.text}" to ${lower.min}`);
      break;
    }
  }
  if (rows.filter((r) => r.need === "must").length > 1) steps.push(`Drop "${rows.filter((r) => r.need === "must").at(-1)!.text}"`);
  if (maxPrice) steps.push("Raise the max price");
  return steps;
}

const ELEMENTS = /\bto (fire|cold|lightning) resistance$/i;

function pseudoFor(rows: MarketRow[]): MarketPseudo | undefined {
  const parts = rows.filter((r) => ELEMENTS.test(r.text));
  if (parts.length < 2) return undefined;
  return { text: "total Elemental Resistance", min: round(parts.reduce((s, r) => s + r.min, 0)) };
}

export function planMarket(req: MarketRequest, ctx: { index: GameDataIndex; profile?: Profile }): MarketPlan | { error: string } {
  const { index, profile } = ctx;
  const slot = resolveSlot(req.slot);
  const level = profile?.character?.level;
  let dataClass = slot ? SLOT_CLASS[slot] : undefined;
  const slots: SlotId[] = slot === "ring" ? ["ring1", "ring2"] : slot ? [slot] : [];
  if (!slot) {
    const byClass = dataClassOf(index, req.slot);
    if (!byClass) return { error: `Unknown slot "${req.slot}". Use helmet, body armour, gloves, boots, amulet, ring, belt, weapon1, weapon2, offhand1 or offhand2.` };
    dataClass = byClass;
  }
  if (!dataClass) {
    // A weapon or off-hand: its class is the recorded item's, or the one the model names.
    const recorded = slots.map((s) => profile?.gear[s]).find(Boolean);
    const fromItem = recorded && index.findBase(recorded.item.baseType)?.itemClass;
    dataClass = fromItem || (req.itemClass ? dataClassOf(index, req.itemClass) : undefined);
    if (!dataClass) {
      return { error: `Nothing is recorded in ${slot ? SLOT_LABELS[slot as SlotId] : req.slot}, so say which kind of item it is with item_class. One of: ${marketClasses(index).join(", ")}.` };
    }
  }

  // Runeforged bases are special drops, not what the Market sells by the dozen.
  const classBases = index.data.bases.filter((b) => b.itemClass === dataClass && !b.tags.includes("runeforged"));
  if (!classBases.length) return { error: `The game data has no items of class "${dataClass}".` };
  const hasLevelReq = classBases.some((b) => b.requirements.level > 0);

  const notes: string[] = [];
  let defence: Defence | undefined;
  let bases = classBases;
  if (ARMOUR_CLASSES.has(dataClass)) {
    defence = defenceFor(index, profile, slot ?? "ring");
    if (defence) bases = classBases.filter((b) => b.tags.includes(defence!.tag));
    else notes.push("No armour recorded, so the base type isn't chosen: these minimums hold for any base.");
  }
  if (level !== undefined && hasLevelReq) {
    const wearable = bases.filter((b) => b.requirements.level <= level);
    if (wearable.length) bases = wearable;
  }
  const catalog: Catalog = buildCatalog(index, bases, level);
  if (level === undefined) notes.push("Level unknown, so the minimums use the highest tiers there are. Lower them if nothing shows.");

  // Which stats: the model's, in its order, or the default order.
  const wanted = (req.stats ?? []).map((s) => s.trim()).filter(Boolean);
  const usedDefault = !wanted.length;
  const names = usedDefault ? defaultStatsFor(dataClass) : wanted;
  const entries: StatEntry[] = [];
  const unresolved: MarketPlan["unresolved"] = [];
  for (const name of names) {
    const pair = usedDefault ? undefined : catalog.twoNumbers.find((l) => namesLine(name, l));
    if (pair) notes.push(`Also rolls here: "${pair}". It has two numbers, so add it without a minimum from this card.`);
    const r = resolveStat(name, catalog.entries);
    if ("entry" in r) {
      if (!entries.includes(r.entry)) entries.push(r.entry);
    } else if (!usedDefault) {
      const high = resolveStat(name, catalog.tooHigh);
      if ("entry" in high) notes.push(`"${high.entry.text}" can't roll at level ${level} yet.`);
      else if (!pair || r.candidates.length) unresolved.push({ name, candidates: r.candidates.map((c) => c.text) });
    }
  }
  if (entries.length > MAX_ROWS) entries.length = MAX_ROWS;

  // Every filter has to match at once, so the search starts with two: four strong rolls on one item are rare and expensive.
  const mustCount = Math.min(2, entries.length);
  const rows: MarketRow[] = entries.map((e, i) => {
    const own = ownFor(profile, slots, e.key);
    const m = minimumFor(e, own?.value);
    return { text: e.text, ...pick(m), need: i < mustCount ? "must" : "nice", ...(own ? { current: round(own.value), ...(own.slot ? { currentSlot: own.slot } : {}) } : {}) };
  });
  if (slots.length && !slots.some((s) => profile?.gear[s])) notes.push(`Nothing recorded in ${slots.length > 1 ? "these slots" : SLOT_LABELS[slots[0]!].toLowerCase()}, so there is nothing to compare with.`);
  if (rows.some((r) => r.basis === "capped")) notes.push("Where yours is already at the top for your level, the minimum is its own value.");

  const maxPrice = req.budget && req.budget.amount > 0 && req.budget.currency.trim() ? `${req.budget.amount} ${req.budget.currency.trim()}` : undefined;
  const label = slot && slot !== "ring" ? SLOT_LABELS[slot] : slot === "ring" ? "Ring" : dataClass;
  const card: MarketCardData = {
    type: "market",
    slot: label,
    category: dataClass,
    ...(level !== undefined ? { level } : {}),
    ...(level !== undefined && hasLevelReq ? { maxLevel: level } : {}),
    ...(defence ? { base: { label: DEFENCE_LABEL[defence.tag]!, from: defence.from } } : {}),
    ...(maxPrice ? { maxPrice } : {}),
    rows,
    ...(pseudoFor(rows) ? { pseudo: pseudoFor(rows) } : {}),
    loosen: loosenSteps(rows, entries, maxPrice),
    notes,
    gameVersion: index.data.gameVersion,
  };
  return { card, unresolved, available: catalog.entries.map((e) => e.text), tooHigh: catalog.tooHigh.map((e) => e.text), twoNumbers: catalog.twoNumbers, usedDefault };
}

function pick(m: ReturnType<typeof minimumFor>): Pick<MarketRow, "min" | "basis" | "top" | "tier" | "tierCount"> {
  return { min: m.min, basis: m.basis, top: m.top, tier: m.tier, tierCount: m.tierCount };
}

// ---------- what the model is told ----------

/** The card as plain text, so the model's one line agrees with it and never needs a number of its own. */
export function marketFacts(plan: MarketPlan, id: string): string {
  const c = plan.card;
  const out: string[] = [];
  out.push(`Market filters for ${c.slot} (game ${c.gameVersion}). The app draws the card when your answer has this line on its own line: [[market:${id}]]. Don't repeat its numbers.`);
  out.push(`Category: ${c.category}.${c.maxLevel !== undefined ? ` Max required level: ${c.maxLevel}.` : c.level === undefined ? " Character level unknown." : ""}${c.base ? ` Base: ${c.base.label} (from ${c.base.from}).` : ""}${c.maxPrice ? ` Max price: ${c.maxPrice} (the player's own figure; the app doesn't know any price).` : ""}`);
  for (const r of c.rows) {
    const cur = r.current !== undefined ? `; ${r.currentSlot ? `${r.currentSlot} has` : "yours has"} ${r.current === 0 ? "none" : r.current}` : "";
    const why = r.basis === "capped" ? " (yours is already at the top for their level)" : r.basis === "yours" ? " (one above yours)" : ` (T${r.tier} of ${r.tierCount}, up to ${r.top})`;
    out.push(`- ${r.text}: min ${r.min}${why}, ${r.need === "must" ? "start with this" : "add only if there are too many results"}${cur}`);
  }
  if (c.pseudo) out.push(`Pseudo total: "${c.pseudo.text}" min ${c.pseudo.min} (the Market's wording isn't verified; the card says so).`);
  if (c.loosen.length) out.push(`If nothing is found: ${c.loosen.join("; ")}.`);
  for (const n of c.notes) out.push(`Note: ${n}`);
  if (plan.usedDefault) out.push("You named no stats, so the app used its default order for this slot. Name 3 to 5 from the list below if the question or the build points to others.");
  for (const u of plan.unresolved) out.push(`Not used: "${u.name}" ${u.candidates.length ? `fits several: ${u.candidates.join("; ")}` : "matches no stat that can roll on this slot"}. Call again with a stat from the list.`);
  out.push(`Stats that can roll here (name them in this order of importance, 3 to 5): ${plan.available.join("; ")}`);
  if (plan.twoNumbers.length) out.push(`These roll here too, but have two numbers, so the card can't give a minimum (never say they can't roll): ${plan.twoNumbers.join("; ")}`);
  if (plan.tooHigh.length) out.push(`Not at this level yet: ${plan.tooHigh.join("; ")}`);
  return out.join("\n");
}
