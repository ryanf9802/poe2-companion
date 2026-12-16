import { templateOf, textSlots, type GameDataIndex } from "../data/gamedata";
import type { BaseItem } from "../data/types";
import type { ParsedItem } from "../item/types";
import { buildCatalog, namesLine, resolveStat, type Catalog, type StatEntry } from "./catalog";
import { playerClass } from "../trade/query";
import { defaultStatsFor } from "./defaults";
import type { MarketCardData, MarketPseudo, MarketRow } from "./types";

// Decision 0025. Everything here is computed from the mod and base data and the item the player attached: no model, no network.

export interface MarketRequest {
  /** A slot ("helmet", "ring") or a loose name ("body armour", "sword"). Left out, the class of the baseline item is used. */
  slot?: string;
  /** The weapon or off-hand class ("Bow", "Two Hand Sword"), when the slot doesn't say and no item is attached. */
  itemClass?: string;
  /** Stats in order of importance, as the model names them. Empty or absent: the default order for the category. */
  stats?: string[];
  /**
   * "mid": ask for the middle tier of what the level allows instead of the second best (a gear review for someone who has just reached the
   * endgame: the best tiers cost far too much), and make the total elemental resistance, not each resistance, the filter that counts.
   */
  minimums?: "mid";
  /** How many rows start the search (default 2: every filter has to match at once). */
  mustRows?: number;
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

/** An item to beat: the minimums start above its values, and its base type and class set the search. `label` is how the card and the model name it ("this item"). */
export interface Baseline {
  item: ParsedItem;
  label: string;
}

/** The attached item as a baseline, when there is one. */
export function baselineOf(attached: { item: ParsedItem } | undefined, label = "this item"): Baseline | undefined {
  return attached && { item: attached.item, label };
}

export const MAX_ROWS = 5;

// ---------- the slot ----------

type SlotId = "helmet" | "bodyArmour" | "gloves" | "boots" | "amulet" | "ring" | "belt" | "weapon" | "offhand";

const SLOT_LABELS: Record<SlotId, string> = {
  helmet: "Helmet",
  bodyArmour: "Body armour",
  gloves: "Gloves",
  boots: "Boots",
  amulet: "Amulet",
  ring: "Ring",
  belt: "Belt",
  weapon: "Weapon",
  offhand: "Off-hand",
};

const ALIASES: Array<[RegExp, SlotId]> = [
  [/^(helmet|helm|head|hat)s?$/, "helmet"],
  [/^(bodyarmou?rs?|body|chest|chestpiece|armou?rs?)$/, "bodyArmour"],
  [/^(gloves?|gauntlets?|hands?)$/, "gloves"],
  [/^(boots?|shoes?|feet)$/, "boots"],
  [/^(amulets?|necklaces?|neck)$/, "amulet"],
  [/^rings?\d?$/, "ring"],
  [/^belts?$/, "belt"],
  [/^weapons?\d?$/, "weapon"],
  [/^off-?hands?\d?$/, "offhand"],
];

/** The slot a name means: a slot id, a label or a loose word. "ring" means any ring, "weapon" any weapon (its class comes from the attached item or `item_class`). */
export function resolveSlot(name: string): SlotId | undefined {
  const flat = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return ALIASES.find(([re]) => re.test(flat))?.[1];
}

/** Category name in the data for a fixed slot. */
const SLOT_CLASS: Partial<Record<SlotId, string>> = { helmet: "Helmet", bodyArmour: "Body Armour", gloves: "Gloves", boots: "Boots", amulet: "Amulet", ring: "Ring", belt: "Belt" };
const WEAPON = /^(One Hand|Two Hand|Bows?|Crossbows?|Quarterstaves|Staves|Staffs?|Spears?|Wands?|Sceptres?|Flails?|Claws?|Daggers?|Talismans?|Warstaves)/;
const OFFHAND = /^(Shields|Bucklers|Quivers|Foci|Focuses)$/;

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

/** The data's category for an item: its base type's, else the one its item class names. */
function classOfItem(index: GameDataIndex, item: ParsedItem): string | undefined {
  return index.findBase(item.baseType)?.itemClass ?? dataClassOf(index, item.itemClass);
}

/** Armour, evasion, energy shield or a mix, from the baseline item's base type (or its defence properties when the base is unknown). */
function defenceFor(index: GameDataIndex, baseline: Baseline): Defence | undefined {
  const tag = defenceTagOf(index.findBase(baseline.item.baseType));
  if (tag) return { tag, from: baseline.label };
  const keys = Object.keys(baseline.item.properties);
  const parts = PROP_TAG.filter(([re]) => keys.some((k) => re.test(k))).map(([, t]) => t.replace(/_armour$/, ""));
  if (!parts.length) return undefined;
  const found = [...parts].sort((a, b) => ["str", "dex", "int"].indexOf(a) - ["str", "dex", "int"].indexOf(b)).join("_") + "_armour";
  return DEFENCE_LABEL[found] ? { tag: found, from: baseline.label } : undefined;
}

const ARMOUR_CLASSES = new Set(["Helmet", "Body Armour", "Gloves", "Boots"]);

// ---------- the baseline item ----------

/** The value of one stat on the baseline item: explicit modifiers only, added together. 0 when it has none. */
function ownValue(item: ParsedItem, key: string): number {
  let total = 0;
  for (const m of item.mods) {
    if (m.unrevealed || m.kind === "implicit" || m.kind === "rune" || m.kind === "enchant") continue;
    for (const line of [m.text, ...(m.extraLines ?? [])]) {
      if (templateOf(line) !== key) continue;
      const slots = textSlots(line);
      if (slots.length === 1) total += slots[0]![0];
    }
  }
  return total;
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
export function minimumFor(entry: StatEntry, own: number | undefined, mid = false): Pick<MarketRow, "min" | "basis" | "top" | "tier" | "tierCount"> {
  const wearable = entry.tiers.filter((t) => t.wearable);
  const best = wearable[0]!;
  const asked = wearable[mid ? Math.floor((wearable.length - 1) / 2) : Math.min(1, wearable.length - 1)]!;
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

function pseudoFor(rows: MarketRow[], mid = false): MarketPseudo | undefined {
  const parts = rows.filter((r) => ELEMENTS.test(r.text));
  // A mid-range total: two resistances' worth at the middle tier (every one of them is a roll an ordinary item has).
  if (mid && parts.length) return { text: "total Elemental Resistance", min: round(parts[0]!.min * 2) };
  if (parts.length < 2) return undefined;
  return { text: "total Elemental Resistance", min: round(parts.reduce((s, r) => s + r.min, 0)) };
}

export function planMarket(req: MarketRequest, ctx: { index: GameDataIndex; level?: number; baseline?: Baseline }): MarketPlan | { error: string } {
  const { index, level, baseline } = ctx;
  const named = req.slot?.trim() ?? "";
  const slot = named ? resolveSlot(named) : undefined;
  const baseClass = baseline && classOfItem(index, baseline.item);
  let dataClass = slot ? SLOT_CLASS[slot] : undefined;
  if (named && !slot) {
    const byClass = dataClassOf(index, named);
    if (!byClass) return { error: `Unknown slot "${named}". Use helmet, body armour, gloves, boots, amulet, ring, belt, weapon or offhand, or leave it out when an item is attached.` };
    dataClass = byClass;
  }
  if (!dataClass) {
    // A weapon or off-hand, or no slot at all: the class the model names, else the attached item's when it is that kind of item.
    const kind = slot === "weapon" ? WEAPON : slot === "offhand" ? OFFHAND : undefined;
    const fromBaseline = baseClass && baseline && (!kind || kind.test(baseline.item.itemClass)) ? baseClass : undefined;
    dataClass = (req.itemClass ? dataClassOf(index, req.itemClass) : undefined) ?? fromBaseline;
    if (!dataClass) {
      const what = slot ? SLOT_LABELS[slot].toLowerCase() : "item";
      return { error: `${baseline ? `The attached item doesn't say what kind of ${what} to look for.` : "No item is attached."} Say which kind of ${what} with item_class, or ask the player to hover the one to replace. One of: ${marketClasses(index).join(", ")}.` };
    }
  }
  // The attached item is only a baseline when it is the kind of item being looked for.
  const fits = baseline && baseClass === dataClass ? baseline : undefined;

  // Runeforged bases are special drops, not what the Market sells by the dozen.
  const classBases = index.data.bases.filter((b) => b.itemClass === dataClass && !b.tags.includes("runeforged"));
  if (!classBases.length) return { error: `The game data has no items of class "${dataClass}".` };
  const hasLevelReq = classBases.some((b) => b.requirements.level > 0);

  const notes: string[] = [];
  let defence: Defence | undefined;
  let bases = classBases;
  if (ARMOUR_CLASSES.has(dataClass)) {
    defence = fits && defenceFor(index, fits);
    if (defence) bases = classBases.filter((b) => b.tags.includes(defence!.tag));
    else notes.push("No item to take the base type from, so it isn't chosen: these minimums hold for any base.");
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
  const mustCount = Math.min(req.mustRows ?? 2, entries.length);
  const rows: MarketRow[] = entries.map((e, i) => {
    const own = fits ? ownValue(fits.item, e.key) : undefined;
    const m = minimumFor(e, own, req.minimums === "mid");
    return { text: e.text, ...pick(m), need: i < mustCount ? "must" : "nice", ...(own !== undefined ? { current: round(own) } : {}) };
  });
  if (!baseline) notes.push("No item is attached, so there is nothing to compare with: these minimums are a starting point.");
  else if (!fits) notes.push(`The attached item is a ${baseClass ?? baseline.item.itemClass}, not a ${dataClass}, so there is nothing to compare with.`);
  if (rows.some((r) => r.basis === "capped")) notes.push(`Where ${fits!.label} is already at the top for your level, the minimum is its own value.`);

  const maxPrice = req.budget && req.budget.amount > 0 && req.budget.currency.trim() ? `${req.budget.amount} ${req.budget.currency.trim()}` : undefined;
  const label = slot && SLOT_CLASS[slot] ? SLOT_LABELS[slot] : playerClass(dataClass);
  const card: MarketCardData = {
    type: "market",
    slot: label,
    category: playerClass(dataClass),
    ...(level !== undefined ? { level } : {}),
    ...(level !== undefined && hasLevelReq ? { maxLevel: level } : {}),
    ...(defence ? { base: { label: DEFENCE_LABEL[defence.tag]!, from: defence.from } } : {}),
    ...(maxPrice ? { maxPrice } : {}),
    ...(fits ? { baseline: fits.label } : {}),
    rows,
    ...(pseudoFor(rows, req.minimums === "mid") ? { pseudo: pseudoFor(rows, req.minimums === "mid") } : {}),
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
    const own = c.baseline ?? "yours";
    const cur = r.current !== undefined ? `; ${own} has ${r.current === 0 ? "none" : r.current}` : "";
    const why = r.basis === "capped" ? ` (${own} is already at the top for their level)` : r.basis === "yours" ? ` (one above ${own})` : ` (T${r.tier} of ${r.tierCount}, up to ${r.top})`;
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
