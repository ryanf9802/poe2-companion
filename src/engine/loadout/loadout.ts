import type { ItemReport } from "../analyze";
import { buildTags, deadReason, minorReason, type BuildTags } from "./buildTags";
import { weaponSetsOf } from "./weaponSets";
import { categoryOf, fillOf, runeFor, upgradeFor, type RuneTable } from "./runes";
import { ACT_PENALTY, ENDGAME_PENALTY, LOW_TIER_GAP, RESISTANCE_CAP, SOCKETABLE_SLOTS } from "./rules";
import type { SheetNumbers } from "./sheet";
import { CONSUMABLE, SLOT_COUNT, SLOT_LABEL, slotOf, WORN_ORDER, type Slot } from "./slots";
import { STAT_KEYS, sumItem, type Gain, type StatKey } from "./stats";

// A set of items looked at as a whole (#106): which slots they fill, what they add up to, where the gaps are, and a ranked list of
// problems with the cheapest fix of each. Pure: the model is given the result as facts and never has to add anything up.

export interface Piece {
  /** A number to refer to the piece by in the report: 1, 2, 3... in the order sent. */
  n: number;
  /** How the report names the piece: its slot first, then its name ("your boots (Tide Stride)"), so the player knows which piece is meant. */
  label: string;
  /** The name of a rare or unique, else its base type. */
  name: string;
  slot: Slot;
  report: ItemReport;
  gain: Gain;
  /** Counted in the sums and the advice. False for the weapon set the player doesn't use, or didn't name as the main one. */
  active: boolean;
  /** Which weapon set, when the build line or the order says. */
  set?: 1 | 2;
  /** The player said they don't care about it. */
  ignored?: boolean;
  /** Can be crafted on: a rare or magic item that isn't corrupted or mirrored. */
  craftable: boolean;
}

/** One piece a replacement is worth looking at for, and why, with the score the order comes from (#106). */
export interface Candidate {
  piece: string;
  slot: Slot;
  score: number;
  /** The parts of the score, in words, with the numbers. */
  parts: string[];
  /** One line of what the piece gives now. */
  gives: string;
  /** What a mid-range replacement could add: life, and resistance on the elements that are short. */
  could: { life: number; resistance: number };
}

/** A named step on the way to the cap, with what it adds. */
export interface PathStep {
  /** "cheap": runes and sockets, to do now. "replace": the pieces to replace, in this order (and the life they should bring). */
  phase: "cheap" | "replace";
  text: string;
  /** Resistance points it adds, and the element they go to. */
  resistance: number;
  element?: "fire" | "cold" | "lightning";
  life: number;
}

export interface Share {
  piece: string;
  value: number;
}
export interface Total {
  value: number;
  parts: Share[];
}

export interface SocketInfo {
  piece: string;
  slot: Slot;
  sockets: number;
  /** Runes socketed, when it is certain (equal rune lines merge, so it is worked out from the augments table). */
  filled?: number;
  /** Empty sockets: only when it is certain. Otherwise undefined and nothing is said about it. */
  empty?: number;
  /** What to socket, from the augments table: for an empty socket, or a socket an Artificer's Orb would add. */
  advice?: string;
  /** What the suggested rune adds (resistance points on armour): for the size of the fix. */
  adviceValue?: number;
  /** The element that rune adds resistance to. */
  adviceElement?: "fire" | "cold" | "lightning";
  /** No socket shown, the item isn't corrupted or unique, and an Artificer's Orb could add one. */
  canAdd: boolean;
  corrupted: boolean;
}

/** A socketed rune that a better one of the same kind could replace (socketed runes can be overwritten; the old one is destroyed). */
export interface RuneUpgrade {
  piece: string;
  text: string;
  /** The size of the gain, in words ("+8 cold resistance"), and in points of the stat it adds to. */
  gain: string;
  points: number;
}

/** A piece with an open prefix or suffix: one that can still be crafted on. */
export interface OpenAffixes {
  piece: string;
  prefixes: number;
  suffixes: number;
  /** Whether the item can roll maximum life (a prefix) and resistance (a suffix) at all. */
  life: boolean;
  resistance: boolean;
}

export interface DeadMod {
  piece: string;
  line: string;
  reason: string;
}

export interface WeakPiece {
  piece: string;
  reasons: string[];
}

export type ProblemKind = "resistance" | "life" | "replace" | "sockets" | "runes" | "consumable";

export interface Problem {
  kind: ProblemKind;
  /** One line: what is wrong. */
  title: string;
  /** Why it matters, with the numbers. */
  reason: string;
  /** The cheapest fix. */
  fix: string;
  /** The piece to replace first, when the problem is one piece's. */
  piece?: string;
  /** Stats a replacement should bring, most important first (words for the Market). */
  needs?: string[];
}

export interface Missing {
  slot: Slot;
  /** "belt", "second ring", "life flask". */
  label: string;
}

export interface ResistanceReport {
  /** What each element is taken from: the player's character sheet, or the sum of the items. */
  from: { fire: "sheet" | "items"; cold: "sheet" | "items"; lightning: "sheet" | "items" };
  /** What the items add up to (implicits, runes and the -10% of an unlucky amulet included; charms are not). */
  fromItems: { fire: number; cold: number; lightning: number };
  chaos: number;
  cap: number;
  /** The area's penalty applied to the item sums: known from the act or the endgame, or assumed to be the endgame's. */
  penalty: number;
  penaltyAssumed: boolean;
  /** What counts against the cap: the sheet's number, or the items' sum less the penalty. */
  effective: { fire: number; cold: number; lightning: number };
  /** Points under the cap for each element (0 when at or over it). */
  gap: { fire: number; cold: number; lightning: number };
}

/** A piece that takes resistance away (the unique amulet's -10% to all elemental resistances) and what it gives in return. */
export interface Penalty {
  piece: string;
  /** The lines that take resistance away. */
  takes: string[];
  /** Its other modifiers, for weighing what it gives against the resistance it costs. */
  gives: string[];
  /** The elemental resistances against the cap without it. */
  without: { fire: number; cold: number; lightning: number };
  /** How much each element would gain by taking it off. */
  loses: { fire: number; cold: number; lightning: number };
}

export interface LoadoutOptions {
  /** The player's own build line. */
  build?: string;
  /** Skills of the game data: names to find in the build text, and their tags. */
  skills?: { names: readonly string[]; tags: (name: string) => string[] | undefined };
  /** From the player's statements about their character sheet. */
  sheet?: SheetNumbers;
  /** Where the player is: an act of the campaign, or the endgame. Leave out when unknown. */
  area?: { act: number } | { endgame: true };
  level?: number;
  /** The runes of the augments table, for counting socketed runes and suggesting others. */
  runes?: RuneTable;
  /**
   * Whether a modifier of this kind can roll on the item (its item class and level, from the game's modifier data): true, false, or undefined
   * when the data can't say (the slot's usual answer is then used).
   */
  canRoll?: (report: ItemReport, what: "life" | "resistance") => boolean | undefined;
  /**
   * What a mid-range roll of life and of one resistance is for this slot at the character's level, from the modifier data. Without it the
   * best roll of the same kind in the set is used.
   */
  potential?: (slot: Slot) => { life?: number; resistance?: number } | undefined;
}

export interface LoadoutReport {
  pieces: Piece[];
  /** Pieces per slot, in review order. */
  slots: Array<{ slot: Slot; pieces: string[]; wanted?: number }>;
  /** Slots that have more pieces than a character wears. */
  tooMany: Array<{ slot: Slot; pieces: string[] }>;
  missing: Missing[];
  totals: Record<StatKey, Total>;
  resistance: ResistanceReport;
  /** Pieces that cost resistance, with what they give (the player may be wondering whether to keep one). */
  penalties: Penalty[];
  lifeFlat: { value: number; source: "sheet" | "items" };
  sockets: SocketInfo[];
  runeUpgrades: RuneUpgrade[];
  /** Pieces that can still be crafted on, and whether any piece can be. */
  open: OpenAffixes[];
  dead: DeadMod[];
  weak: WeakPiece[];
  /** Pieces without a life modifier on slots that can roll one. */
  noLife: string[];
  /** Pieces worth keeping and why: only for what they give of what is missing. */
  keep: Array<{ piece: string; why: string }>;
  /** Pieces to replace, best first, with the score each came from. Weapons are not in it; uniques and the weapon set not in use never are. */
  candidates: Candidate[];
  /** What three or four named steps would bring towards the cap. */
  path: PathStep[];
  /** Modifiers that are real damage but not the build's focus: said once, never a reason to replace anything. */
  minor: DeadMod[];
  /** Pieces sent that aren't counted (the other weapon set), and why. */
  inactive: Array<{ piece: string; why: string }>;
  problems: Problem[];
  notes: string[];
  build?: string;
  tags: BuildTags;
  sheet?: SheetNumbers;
  consumablesSkipped: string[];
}

const LIFEABLE: Slot[] = ["helmet", "bodyArmour", "gloves", "boots", "ring", "amulet", "belt"];
const round = (n: number): number => Math.round(n * 10) / 10;

export function labelOf(r: ItemReport): string {
  const i = r.item;
  return i.rarity === "Magic" || !i.name ? i.baseType : i.name;
}

function emptyTotals(): Record<StatKey, Total> {
  return Object.fromEntries(STAT_KEYS.map((k) => [k, { value: 0, parts: [] }])) as unknown as Record<StatKey, Total>;
}

function sumOf(totals: Record<StatKey, Total>, pieces: Piece[]): void {
  for (const p of pieces) {
    if (CONSUMABLE.has(p.slot)) continue;
    for (const k of STAT_KEYS) {
      const v = p.gain[k];
      if (v) {
        totals[k].value = round(totals[k].value + v);
        totals[k].parts.push({ piece: p.label, value: v });
      }
    }
  }
}

/** Rune advice words: the elements furthest short first, and what the build's damage is. */
interface RuneContext {
  table?: RuneTable;
  level?: number;
  short: string[];
  damage: string[];
  /** The gap left on each element after the suggestions so far: the next rune goes where most is still missing. */
  left: Record<"fire" | "cold" | "lightning", number>;
}

function socketsOf(p: Piece, rc: RuneContext, replacing = false): { info?: SocketInfo; upgrades: RuneUpgrade[] } {
  if (!SOCKETABLE_SLOTS.has(p.slot)) return { upgrades: [] };
  const item = p.report.item;
  const sockets = item.sockets ? item.sockets.split(/\s+/).filter(Boolean).length : 0;
  const runeLines = item.mods.filter((m) => m.kind === "rune").reduce((n, m) => n + 1 + (m.extraLines?.length ?? 0), 0);
  const corrupted = !!item.corrupted || !!item.mirrored;
  const canAdd = sockets === 0 && !corrupted && item.rarity !== "Unique" && !replacing;
  const category = categoryOf(p.slot, item);
  const upgrades: RuneUpgrade[] = [];
  let filled: number | undefined = runeLines === 0 ? 0 : undefined;
  if (runeLines > 0 && category && rc.table) {
    const fill = fillOf(item, category, rc.table, sockets);
    filled = fill.filled;
    for (const l of fill.lines) {
      const better = l.rune && !/Leech/i.test(l.line) ? upgradeFor(l, category, rc.table, rc.level) : undefined;
      // A rune a few percent better isn't worth a line (16% to 18% physical damage): at least a quarter more.
      if (l.rune && l.count && better && better.value! >= l.each! * 1.25) {
        upgrades.push({
          piece: p.label,
          text: `${p.label}: ${l.count} x ${l.rune} (${l.line.replace(/\d+(?:\.\d+)?/, String(l.each))}) could be ${better.rune} (${better.text}${better.level ? `, needs level ${better.level}` : ""}) each: ${gain(l.line, l.count * (better.value! - l.each!))}. A socketed rune can be replaced by another (the old one is destroyed)${corrupted ? ", even on a corrupted item" : ""}.`,
          gain: gain(l.line, l.count * (better.value! - l.each!)),
          points: l.count * (better.value! - l.each!),
        });
      }
    }
  }
  const empty = filled === undefined ? undefined : Math.max(0, sockets - filled);
  let advice: string | undefined;
  let adviceValue: number | undefined;
  let adviceElement: "fire" | "cold" | "lightning" | undefined;
  if (category && rc.table && !replacing && (canAdd || (empty ?? 0) > 0)) {
    const order = (["fire", "cold", "lightning"] as const).filter((e) => rc.left[e] > 0).sort((a, b) => rc.left[b] - rc.left[a]);
    const r = runeFor(category, rc.table, rc.level, { short: order.map((e) => e[0]!.toUpperCase() + e.slice(1)), damage: rc.damage });
    if (r) {
      advice = `${r.rune} (${r.text}${r.level ? `, needs level ${r.level}` : ""})`;
      adviceValue = category === "Armour" ? r.value : undefined;
      const el = /to (Fire|Cold|Lightning) Resistance/i.exec(r.text)?.[1]?.toLowerCase() as "fire" | "cold" | "lightning" | undefined;
      if (category === "Armour" && el && r.value) {
        adviceElement = el;
        rc.left[el] = Math.max(0, rc.left[el] - r.value);
      }
    }
  }
  return { info: { piece: p.label, slot: p.slot, sockets, ...(filled !== undefined ? { filled } : {}), ...(empty !== undefined ? { empty } : {}), ...(advice ? { advice } : {}), ...(adviceValue !== undefined ? { adviceValue } : {}), ...(adviceElement ? { adviceElement } : {}), canAdd, corrupted }, upgrades };
}

/** "+8 cold resistance", "+8 on '#% increased Physical Damage'": what a rune line adds when it gains `by`. */
function gain(line: string, by: number): string {
  const res = /to (Fire|Cold|Lightning) Resistance/i.exec(line);
  if (res) return `+${by} ${res[1]!.toLowerCase()} resistance`;
  const pct = /^\+?\d+(?:\.\d+)?% (.*)$/.exec(line);
  return pct ? `+${by}% ${pct[1]}` : `+${by} on "${line.replace(/\d+(?:\.\d+)?/, "#")}"`;
}

function openAffixes(p: Piece, o: LoadoutOptions): OpenAffixes | undefined {
  const item = p.report.item;
  if (CONSUMABLE.has(p.slot) || !p.craftable) return undefined;
  const max = item.rarity === "Rare" ? 3 : item.rarity === "Magic" ? 1 : 0;
  if (!max) return undefined;
  const count = (a: "prefix" | "suffix"): number => item.mods.filter((m) => m.affix === a && m.kind !== "implicit" && m.kind !== "rune").length;
  const prefixes = Math.max(0, max - count("prefix"));
  const suffixes = Math.max(0, max - count("suffix"));
  // What an open affix could be used for is what the item can roll: a sword has open prefixes and can't roll life (the game's modifier data says).
  const life = o.canRoll?.(p.report, "life") ?? slotCanRoll(p.slot);
  const res = o.canRoll?.(p.report, "resistance") ?? slotCanRoll(p.slot);
  return prefixes || suffixes ? { piece: p.label, prefixes, suffixes, life, resistance: res } : undefined;
}

/** Explicit modifier lines of a piece with their tier and how far below the best tier its item level allows each is. */
function lowTierShare(r: ItemReport): { low: number; total: number } {
  let low = 0;
  let total = 0;
  for (const m of r.mods) {
    if (m.mod.kind !== "explicit" && m.mod.kind !== "fractured" && m.mod.kind !== "desecrated" && m.mod.kind !== "crafted") continue;
    if (m.mod.tier === undefined && !m.match) continue;
    total++;
    const tier = m.match?.tier ?? m.mod.tier!;
    const best = m.match?.bestAtItemLevel?.tier;
    if (best !== undefined ? tier - best >= LOW_TIER_GAP : tier >= 8) low++;
  }
  return { low, total };
}

const hasLife = (p: Piece): boolean => (p.gain.lifeFlat ?? 0) > 0 || (p.gain.lifePct ?? 0) > 0;

function penaltyOf(area: LoadoutOptions["area"]): number | undefined {
  if (!area) return undefined;
  return "endgame" in area ? ENDGAME_PENALTY : Math.min(ENDGAME_PENALTY, Math.max(0, area.act - 1) * ACT_PENALTY);
}

/** How many of the best candidates the plan says to replace, and the gain from which a rune upgrade on one of them is still a stopgap worth a line. */
const REPLACE_FIRST = 3;
const STOPGAP_POINTS = 15;

const ELEMENTS = ["fire", "cold", "lightning"] as const;
type Element = (typeof ELEMENTS)[number];

/** How hard a slot is to replace, as a factor on the score: a ring is cheap, a body armour is not. */
/** (Boots are harder than a ring: a replacement has to roll movement speed too.) */
const EASE: Partial<Record<Slot, number>> = { ring: 1, belt: 1, boots: 0.85, amulet: 0.95, gloves: 0.8, helmet: 0.8, bodyArmour: 0.6 };

/** What a slot can roll when the game data can't say: weapons and off-hands never life or resistance, everything else does. */
const slotCanRoll = (slot: Slot): boolean => !["weapon", "offhand", "charm", "lifeFlask", "manaFlask", "utilityFlask", "other"].includes(slot);

const TWO_HANDED = /^Two Hand|Quarterstav|Staves|Bows?$|Crossbows?/i;

/** "your boots", "your two-handed sword": the slot first, in words a player uses. */
function slotWord(slot: Slot, itemClass: string): string {
  if (slot === "weapon" || slot === "offhand") {
    return itemClass
      .replace(/^Two Hand\s+/i, "two-handed ")
      .replace(/^One Hand\s+/i, "one-handed ")
      .replace(/s$/i, "")
      .toLowerCase();
  }
  return SLOT_LABEL[slot];
}

/** A short feature to tell two pieces of one slot apart: "mana", "life", "chaos damage". */
export function featureOf(line: string): string {
  const t = line.toLowerCase();
  const table: Array<[RegExp, string]> = [
    [/maximum mana/, "mana"],
    [/maximum life/, "life"],
    [/chaos damage/, "chaos damage"],
    [/lightning damage/, "lightning damage"],
    [/physical damage/, "physical damage"],
    [/evasion/, "evasion"],
    [/energy shield/, "energy shield"],
    [/armour/, "armour"],
    [/(fire|cold|lightning) resistance/, "resistance"],
    [/rarity/, "item rarity"],
    [/attribute|strength|dexterity|intelligence/, "attributes"],
  ];
  return table.find(([re]) => re.test(t))?.[1] ?? t.replace(/[\d.+%()-]+/g, "").trim().split(/\s+/).slice(0, 3).join(" ");
}

/** Names that tell pieces of one slot apart ("the ring with mana"), by a modifier the other pieces of the slot don't have. */
function tellApart(group: ItemReport[]): string[] {
  const templates = group.map((r) => new Set(r.item.mods.filter((m) => m.kind !== "implicit" && m.kind !== "rune").map((m) => m.text.replace(/[\d.]+/g, "#"))));
  return group.map((r, i) => {
    const use = r.item.mods.find((m) => m.kind !== "implicit" && m.kind !== "rune" && !templates.some((t, j) => j !== i && t.has(m.text.replace(/[\d.]+/g, "#"))));
    const charm = /take (\w+) damage|become (\w+)/i.exec(r.item.mods.find((m) => /^Used when/i.test(m.text))?.text ?? "");
    if (charm) return `for ${(charm[1] ?? charm[2]!).toLowerCase()}`;
    return use ? `with ${featureOf(use.text)}` : i === 0 ? "(first)" : `(${["second", "third", "fourth"][i - 1] ?? "other"})`;
  });
}

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));
const r2 = (n: number): number => Math.round(n * 100) / 100;

export function reviewLoadout(reports: ItemReport[], o: LoadoutOptions = {}): LoadoutReport {
  const items = reports.filter((r) => r.item.rarity !== "Gem");
  const slotOfReport = (r: ItemReport): Slot => slotOf(r.item);

  // Weapon sets: only the one in use counts. The build line says which is which; without it the first weapon sent is the main one.
  const named = weaponSetsOf(o.build, items.filter((r) => ["weapon", "offhand"].includes(slotOfReport(r))).map((r) => r.item));
  const weaponish = items.filter((r) => ["weapon", "offhand"].includes(slotOfReport(r)));
  const activeWeapon = new Set<ItemReport>();
  const setOf = new Map<ItemReport, { set?: 1 | 2; ignored?: boolean }>();
  if (named.size) {
    for (const r of weaponish) {
      const n = named.get(r.item);
      setOf.set(r, { ...(n ? { set: n.set } : {}), ...(n?.ignored ? { ignored: true } : {}) });
      if (n?.set === 1) activeWeapon.add(r);
    }
  } else {
    const main = weaponish.find((r) => slotOfReport(r) === "weapon");
    if (main) {
      activeWeapon.add(main);
      if (!TWO_HANDED.test(main.item.itemClass)) {
        const off = weaponish.find((r) => slotOfReport(r) === "offhand");
        if (off) activeWeapon.add(off);
      }
    }
  }
  const groups = new Map<Slot, ItemReport[]>();
  for (const r of items) groups.set(slotOfReport(r), [...(groups.get(slotOfReport(r)) ?? []), r]);
  const apart = new Map<ItemReport, string>();
  for (const [slot, group] of groups) if (group.length > 1 && ["ring", "charm", "lifeFlask", "manaFlask", "utilityFlask"].includes(slot)) tellApart(group).forEach((d, i) => apart.set(group[i]!, d));

  const pieces: Piece[] = items.map((r, i) => {
    const slot = slotOfReport(r);
    const name = labelOf(r);
    const word = slotWord(slot, r.item.itemClass);
    const extra = apart.get(r);
    const active = !["weapon", "offhand"].includes(slot) || activeWeapon.has(r);
    return {
      n: i + 1,
      name,
      label: `your ${word}${extra ? ` ${extra}` : ""} (${name})`,
      slot,
      report: r,
      gain: sumItem(r.item, slot === "ring" || slot === "amulet" || slot === "belt"),
      active,
      ...(setOf.get(r) ?? {}),
      craftable: (r.item.rarity === "Rare" || r.item.rarity === "Magic") && !r.item.corrupted && !r.item.mirrored,
    };
  });
  const live = pieces.filter((p) => p.active);
  const inactive = pieces
    .filter((p) => !p.active)
    .map((p) => ({ piece: p.label, why: p.ignored ? `weapon set ${p.set ?? 2}, which the player said they don't care about` : p.set ? `weapon set ${p.set}, not the set in use` : "a second weapon set: the first weapon sent is taken as the main one" }));
  const tags = buildTags(o.build, o.skills);
  const notes: string[] = [];
  if (inactive.length && !named.size) notes.push("More than one weapon (set) was sent and the build line doesn't say which set is the main one: the first weapon sent and what goes with it are counted, the rest aren't.");

  // Slots: what is worn, what is doubled, what wasn't sent. A slot with nothing is "not among the items you sent", never "empty".
  const bySlot = new Map<Slot, Piece[]>();
  for (const p of live) bySlot.set(p.slot, [...(bySlot.get(p.slot) ?? []), p]);
  const slots = ([...WORN_ORDER, "charm", "lifeFlask", "manaFlask", "utilityFlask", "other"] as Slot[])
    .filter((s) => bySlot.has(s))
    .map((s) => ({ slot: s, pieces: bySlot.get(s)!.map((p) => p.label), ...(SLOT_COUNT[s] ? { wanted: SLOT_COUNT[s] } : {}) }));
  const tooMany = WORN_ORDER.filter((s) => SLOT_COUNT[s] && (bySlot.get(s)?.length ?? 0) > SLOT_COUNT[s]!).map((s) => ({ slot: s, pieces: bySlot.get(s)!.map((p) => p.label) }));
  const missing: Missing[] = [];
  for (const s of ["helmet", "bodyArmour", "gloves", "boots", "amulet", "belt"] as Slot[]) if (!bySlot.has(s)) missing.push({ slot: s, label: SLOT_LABEL[s] });
  const rings = bySlot.get("ring")?.length ?? 0;
  if (rings === 0) missing.push({ slot: "ring", label: "rings" });
  else if (rings === 1) missing.push({ slot: "ring", label: "second ring" });
  if (!bySlot.has("lifeFlask")) missing.push({ slot: "lifeFlask", label: "life flask" });
  if (!bySlot.has("weapon")) missing.push({ slot: "weapon", label: "weapon" });

  const totals = emptyTotals();
  sumOf(totals, live);

  const itemRes = { fire: totals.fire.value, cold: totals.cold.value, lightning: totals.lightning.value };
  const sheet = o.sheet;
  const known = penaltyOf(o.area);
  const penalty = known ?? ENDGAME_PENALTY;
  const eff = (e: Element): number => sheet?.[e] ?? itemRes[e] - penalty;
  const effective = { fire: eff("fire"), cold: eff("cold"), lightning: eff("lightning") };
  const from = (e: Element): "sheet" | "items" => (sheet?.[e] !== undefined ? "sheet" : "items");
  const resistance: ResistanceReport = {
    from: { fire: from("fire"), cold: from("cold"), lightning: from("lightning") },
    fromItems: itemRes,
    chaos: sheet?.chaos ?? totals.chaos.value,
    cap: RESISTANCE_CAP,
    penalty,
    penaltyAssumed: known === undefined,
    effective,
    gap: { fire: Math.max(0, RESISTANCE_CAP - effective.fire), cold: Math.max(0, RESISTANCE_CAP - effective.cold), lightning: Math.max(0, RESISTANCE_CAP - effective.lightning) },
  };
  const lifeFlat = { value: sheet?.life ?? totals.lifeFlat.value, source: sheet?.life !== undefined ? ("sheet" as const) : ("items" as const) };

  const penalties: Penalty[] = [];
  for (const p of live) {
    if (CONSUMABLE.has(p.slot)) continue;
    const loses = { fire: Math.max(0, -(p.gain.fire ?? 0)), cold: Math.max(0, -(p.gain.cold ?? 0)), lightning: Math.max(0, -(p.gain.lightning ?? 0)) };
    if (!loses.fire && !loses.cold && !loses.lightning) continue;
    const takes = p.report.item.mods.flatMap((m) => [m.text, ...(m.extraLines ?? [])]).filter((l) => /^-\d+(\.\d+)?%? to .*resistance/i.test(l));
    const gives = p.report.item.mods.filter((m) => !m.property && !m.unrevealed && m.kind !== "rune").flatMap((m) => [m.text, ...(m.extraLines ?? [])]).filter((l) => !takes.includes(l) && /\d/.test(l)).slice(0, 6);
    penalties.push({ piece: p.label, takes, gives, loses, without: { fire: effective.fire + loses.fire, cold: effective.cold + loses.cold, lightning: effective.lightning + loses.lightning } });
  }
  const damage = [...(tags.physical ? ["physical"] : []), ...(tags.spell ? ["spell"] : []), ...ELEMENTS.filter((e) => tags[e]).map((e) => e[0]!.toUpperCase() + e.slice(1))];
  const shortEls = ELEMENTS.filter((e) => resistance.gap[e] > 0).sort((a, b) => resistance.gap[b] - resistance.gap[a]);
  const short = shortEls.map((e) => e[0]!.toUpperCase() + e.slice(1));
  const dead: DeadMod[] = [];
  const minor: DeadMod[] = [];
  for (const p of live) {
    if (CONSUMABLE.has(p.slot) || p.report.item.rarity === "Unique") continue;
    for (const m of p.report.item.mods) {
      if (m.kind === "implicit" || m.kind === "rune" || m.property || m.unrevealed) continue;
      for (const line of [m.text, ...(m.extraLines ?? [])]) {
        const why = deadReason(line, tags);
        if (why) dead.push({ piece: p.label, line, reason: why });
        const small = minorReason(line, tags);
        if (small) minor.push({ piece: p.label, line, reason: small });
      }
    }
  }

  const canRoll = (p: Piece, what: "life" | "resistance"): boolean => o.canRoll?.(p.report, what) ?? slotCanRoll(p.slot);
  // (A unique can't be crafted and isn't a candidate for replacing, so it isn't listed as lacking life.)
  const noLife = live.filter((p) => LIFEABLE.includes(p.slot) && p.report.item.rarity !== "Unique" && canRoll(p, "life") && !hasLife(p)).map((p) => p.label);

  // What a mid-range roll is in this slot, from the data when it can say; else the best single roll of the kind in the set.
  const lifeBest = Math.max(0, ...live.map((p) => p.gain.lifeFlat ?? 0));
  const resBest = Math.max(0, ...live.flatMap((p) => ELEMENTS.map((e) => p.gain[e] ?? 0)));
  const potential = (slot: Slot): { life: number; res: number } => {
    const d = o.potential?.(slot);
    return { life: d?.life ?? lifeBest, res: d?.resistance ?? resBest };
  };

  // The order of replacement: what the slot could give of what is missing against what the piece gives now (#106). Weapons compete only on
  // damage, which the data can't compare, so they are left out; uniques and the weapon set not in use are never candidates.
  const candidates: Candidate[] = [];
  for (const p of live) {
    if (CONSUMABLE.has(p.slot) || ["weapon", "offhand"].includes(p.slot) || p.report.item.rarity === "Unique" || p.report.item.rarity === "Gem") continue;
    const pot = potential(p.slot);
    const parts: string[] = [];
    let score = 0;
    const life = p.gain.lifeFlat ?? 0;
    if (canRoll(p, "life") && pot.life > 0) {
      const term = clamp01(1 - life / pot.life);
      score += term;
      parts.push(life ? `life ${life} of about ${Math.round(pot.life)} a mid-range piece has (${r2(term)})` : `no life (${r2(term)})`);
    }
    const resNow: string[] = [];
    if (canRoll(p, "resistance") && pot.res > 0) {
      for (const e of shortEls) {
        const have = p.gain[e] ?? 0;
        const term = clamp01(1 - have / pot.res);
        score += term;
        resNow.push(`${e} ${have}`);
      }
      parts.push(`resistance ${resNow.join(", ")} against about ${Math.round(pot.res)} each from a mid-range roll`);
    }
    const dead1 = dead.filter((d) => d.piece === p.label).length;
    if (dead1) {
      // A share of the piece's modifiers: one dead modifier of six is a small thing, three of six is a ring half wasted.
      const explicit = Math.max(1, p.report.item.mods.filter((m) => m.affix && m.kind !== "implicit" && m.kind !== "rune").length);
      const part = 1.5 * (dead1 / explicit);
      score += part;
      parts.push(`${dead1} of its ${explicit} modifiers do nothing for the build (+${r2(part)})`);
    }
    const ilvl = p.report.item.itemLevel;
    if (o.level && ilvl && ilvl < o.level) {
      const stale = 0.3 * clamp01((o.level - ilvl) / 30);
      if (stale > 0.02) {
        score += stale;
        parts.push(`item level ${ilvl} at character level ${o.level}: low tiers only (+${r2(stale)})`);
      }
    }
    const { low, total } = lowTierShare(p.report);
    if (total >= 3 && low / total >= 0.5) {
      score += 0.5 * (low / total);
      parts.push(`${low} of ${total} modifiers three or more tiers below the best its level allows (+${r2(0.5 * (low / total))})`);
    }
    const ease = EASE[p.slot] ?? 0.9;
    const top2 = shortEls.slice(0, 2);
    const rolled = top2.reduce((n, e) => n + (p.gain[e] ?? 0), 0);
    const could = {
      life: canRoll(p, "life") ? Math.max(0, Math.round(pot.life - life)) : 0,
      resistance: canRoll(p, "resistance") ? Math.max(0, Math.round(top2.length * pot.res - rolled)) : 0,
    };
    candidates.push({
      piece: p.label,
      slot: p.slot,
      score: r2(score * ease),
      parts: [...parts, ...(ease < 1 ? [`harder to replace (x${ease})`] : [])],
      gives: `life ${life}, resistance fire ${p.gain.fire ?? 0} / cold ${p.gain.cold ?? 0} / lightning ${p.gain.lightning ?? 0}`,
      could,
    });
  }
  candidates.sort((a, b) => b.score - a.score);

  // Keep a piece only for what it gives of what is missing.
  const keep: LoadoutReport["keep"] = [];
  const lifeTotal = totals.lifeFlat.value;
  for (const p of live) {
    if (CONSUMABLE.has(p.slot) || ["weapon", "offhand"].includes(p.slot)) continue;
    const life = p.gain.lifeFlat ?? 0;
    const res = ELEMENTS.reduce((n, e) => n + Math.max(0, p.gain[e] ?? 0), 0);
    const why: string[] = [];
    if (life >= 60 && lifeTotal > 0 && life / lifeTotal >= 0.25) why.push(`${life} of the ${lifeTotal} flat life from gear`);
    if (res >= 40 && res / Math.max(1, itemRes.fire + itemRes.cold + itemRes.lightning) >= 0.35) why.push(`${res} of the ${itemRes.fire + itemRes.cold + itemRes.lightning} points of elemental resistance from gear`);
    if (why.length) {
      if (p.report.item.corrupted) why.push("corrupted: its modifiers can't be changed (runes can)");
      keep.push({ piece: p.label, why: why.join(", ") });
    }
  }

  // A piece kept for what it gives is not also a piece to replace.
  const kept = new Set(keep.map((k) => k.piece));
  for (let i = candidates.length - 1; i >= 0; i--) if (kept.has(candidates[i]!.piece)) candidates.splice(i, 1);

  // The pieces the plan tells the player to replace get no craft, no socket and no small rune upgrade: that effort would be thrown away.
  const replacing = new Set(candidates.slice(0, REPLACE_FIRST).map((c) => c.piece));
  const rc: RuneContext = { table: o.runes, level: o.level, short, damage, left: { ...resistance.gap } };
  const socketed = live.map((p) => socketsOf(p, rc, replacing.has(p.label)));
  const sockets = socketed.flatMap((x) => (x.info ? [x.info] : []));
  const bigSteps = sockets.some((s) => s.adviceValue) || candidates.length > 0;
  // A better rune is only worth a line when it adds at least 8, and not on a piece to be replaced unless it adds 15 or more (then it is a stopgap).
  const runeUpgrades = socketed.flatMap((x) => x.upgrades).filter((u) => (!bigSteps || u.points >= 8) && (!replacing.has(u.piece) || u.points >= STOPGAP_POINTS)).map((u) => (replacing.has(u.piece) ? { ...u, text: `${u.text} A stopgap: you are replacing this piece.` } : u));
  const open = live.filter((p) => !replacing.has(p.label)).flatMap((p) => openAffixes(p, o) ?? []);

  const weak: WeakPiece[] = [];
  for (const p of live) {
    if (CONSUMABLE.has(p.slot) || p.report.item.rarity !== "Rare") continue;
    const { low, total } = lowTierShare(p.report);
    if (total >= 3 && low / total >= 0.5) weak.push({ piece: p.label, reasons: [`${low} of ${total} modifiers are three or more tiers below the best its item level allows`] });
  }

  // The defence kind a build leans on: noted, never condemned.
  const armourPieces = live.filter((p) => ["helmet", "bodyArmour", "gloves", "boots"].includes(p.slot));
  const withArmour = armourPieces.filter((p) => (p.gain.armour ?? 0) > 0);
  const others = armourPieces.filter((p) => !(p.gain.armour ?? 0) && ((p.gain.evasion ?? 0) > 0 || (p.gain.energyShield ?? 0) > 0));
  if (withArmour.length >= 2 && others.length) notes.push(`Most worn armour pieces give armour; ${others.map((p) => p.label).join(", ")} give${others.length === 1 ? "s" : ""} evasion or energy shield instead. That is a mix, not an error.`);
  if (tooMany.length) notes.push(...tooMany.map((t) => `${t.pieces.length} pieces were sent for the ${SLOT_LABEL[t.slot]} slot (${t.pieces.join(", ")}): only ${SLOT_COUNT[t.slot]} can be worn, so one is probably a comparison.`));

  const path = buildPath({ live, shortEls, resistance, sockets, runeUpgrades, candidates, noLife, rc, o });
  const problems = rankProblems({ pieces: live, resistance, lifeFlat, noLife, dead, sockets, runeUpgrades, open, candidates, path, totals, tags, o });
  return {
    pieces,
    slots,
    tooMany,
    missing,
    totals,
    resistance,
    penalties,
    lifeFlat,
    sockets,
    runeUpgrades,
    open,
    dead,
    weak,
    noLife,
    keep,
    candidates,
    path,
    minor,
    inactive,
    problems,
    notes,
    ...(o.build ? { build: o.build } : {}),
    tags,
    ...(sheet ? { sheet } : {}),
    consumablesSkipped: pieces.filter((p) => CONSUMABLE.has(p.slot)).map((p) => p.label),
  };
}

/**
 * What a few named steps would bring towards the cap: runes first (cheap), then the pieces to replace. Each step goes to the element
 * with the most gap left, so the steps show how close they get, not just that each is worth something.
 */
function buildPath(i: { live: Piece[]; shortEls: Element[]; resistance: ResistanceReport; sockets: SocketInfo[]; runeUpgrades: RuneUpgrade[]; candidates: Candidate[]; noLife: string[]; rc: RuneContext; o: LoadoutOptions }): PathStep[] {
  if (!i.shortEls.length) return [];
  const left: Record<Element, number> = { ...i.resistance.gap };
  const steps: PathStep[] = [];
  const worst = (): Element => ELEMENTS.reduce((a, b) => (left[b] > left[a] ? b : a));
  const take = (el: Element, n: number): void => {
    left[el] = Math.max(0, left[el] - n);
  };
  const table = i.rc.table;
  // What new sockets will add is taken off first, so the swaps below go where the sockets leave the most missing.
  for (const s of i.sockets) if ((s.canAdd || (s.empty ?? 0) > 0) && s.adviceValue && s.adviceElement) take(s.adviceElement, s.adviceValue);
  // 1. A defence rune on armour that could be a resistance rune while resistances are far short.
  if (table) {
    for (const p of i.live) {
      if (!["helmet", "bodyArmour", "gloves", "boots"].includes(p.slot)) continue;
      const defence = p.report.item.mods.filter((m) => m.kind === "rune" && /increased Armour, Evasion and Energy Shield|increased Armour|increased Evasion|increased Energy Shield/i.test(m.text));
      for (const m of defence) {
        const el = worst();
        if (left[el] < 20) continue;
        const r = runeFor("Armour", table, i.rc.level, { short: [el[0]!.toUpperCase() + el.slice(1)], damage: [] });
        if (!r?.value) continue;
        steps.push({ phase: "cheap", text: `${p.label}: swap the "${m.text}" rune for ${r.rune} (${r.text}${r.level ? `, needs level ${r.level}` : ""}): +${r.value} ${el} resistance, and you lose that defence bonus. A socketed rune can be replaced by another (the old one is destroyed)${p.report.item.corrupted ? ", even on a corrupted item" : ""}.`, resistance: r.value, element: el, life: 0 });
        take(el, r.value);
      }
    }
  }
  // 2. New sockets with the best resistance rune the level allows.
  for (const s of i.sockets) {
    if (!(s.canAdd || (s.empty ?? 0) > 0) || !s.adviceValue || !s.adviceElement) continue;
    steps.push({ phase: "cheap", text: `${s.piece}: ${s.canAdd ? "add a socket with an Artificer's Orb, then socket " : "socket "}${s.advice}: +${s.adviceValue} ${s.adviceElement} resistance.`, resistance: s.adviceValue, element: s.adviceElement, life: 0 });
  }
  // 3. Resistance runes that a better one could replace.
  for (const u of i.runeUpgrades) {
    const m = /\+(\d+) (fire|cold|lightning) resistance/.exec(u.gain);
    if (!m) continue;
    steps.push({ phase: "cheap", text: `${u.text.split(": ")[0]}: ${u.gain} from a better rune (${u.text.replace(/^[^:]*: /, "").replace(/\. A socketed.*$/, "")}).`, resistance: Number(m[1]), element: m[2] as Element, life: 0 });
    take(m[2] as Element, Number(m[1]));
  }
  // 4. The pieces to replace, best first, each with what a mid-range one could add.
  for (const c of i.candidates.slice(0, REPLACE_FIRST)) {
    if (!c.could.life && !c.could.resistance) continue;
    const el = worst();
    const noLifeNow = i.noLife.includes(c.piece);
    steps.push({ phase: "replace", text: `${c.piece}${noLifeNow ? " (no life)" : ""}: a mid-range replacement could add about ${c.could.life ? `+${c.could.life} life and ` : ""}+${c.could.resistance} resistance on your two most short elements.`, resistance: c.could.resistance, element: el, life: c.could.life });
    take(el, c.could.resistance);
  }
  // Life, as one line of the plan: what lacks it, and that every replacement should roll it.
  if (i.noLife.length) steps.push({ phase: "replace", text: `Life: no life modifier on ${i.noLife.join(", ")}. Every replacement should roll maximum Life as well (a mid-range roll is about +${Math.max(...i.candidates.map((c) => c.could.life), 0)} each).`, resistance: 0, life: 0 });
  return steps;
}

interface RankInput {
  pieces: Piece[];
  resistance: ResistanceReport;
  lifeFlat: { value: number; source: "sheet" | "items" };
  noLife: string[];
  dead: DeadMod[];
  sockets: SocketInfo[];
  runeUpgrades: RuneUpgrade[];
  open: OpenAffixes[];
  candidates: Candidate[];
  path: PathStep[];
  totals: Record<StatKey, Total>;
  tags: BuildTags;
  o: LoadoutOptions;
}

/** What the cheapest way to more resistance is, from what can actually be crafted: open suffixes where resistance can roll, or none and so a new piece or runes. */
export function resistanceFix(open: readonly OpenAffixes[], path: readonly PathStep[]): string {
  const suffixes = open.filter((o) => o.suffixes > 0 && o.resistance).map((o) => o.piece);
  const parts: string[] = [];
  if (suffixes.length) parts.push(`resistance is a suffix: add it on ${suffixes.join(", ")} (open suffix, and it can roll there)`);
  else parts.push("no piece has an open suffix that can roll resistance, so resistance has to come from replacing a piece or from runes");
  if (path.length) parts.push(`the path: ${path.slice(0, 4).map((s, n) => `(${n + 1}) ${s.text}`).join(" ")}`);
  return `${parts.join("; ")}`;
}

/** The order is a rule, not a judgement: uncapped elemental resistance, missing life, what to replace first (by a score), sockets, runes to upgrade, then charms and flasks. */
function rankProblems(i: RankInput): Problem[] {
  const out: Problem[] = [];
  const r = i.resistance;
  const names = { fire: "fire", cold: "cold", lightning: "lightning" } as const;
  const short = ELEMENTS.filter((e) => r.gap[e] > 0).sort((a, b) => r.gap[b] - r.gap[a]);
  if (short.length) {
    const needs = short.map((e) => `${names[e][0]!.toUpperCase()}${names[e].slice(1)} Resistance`);
    const itemsOnly = short.some((e) => r.from[e] === "items");
    const gaps = short.map((e) => `${e} ${r.gap[e]}`).join(", ");
    const pathSum = i.path.reduce((n, s) => n + s.resistance, 0);
    const missing = short.reduce((n, e) => n + r.gap[e], 0);
    const cheap = i.path.filter((s) => s.phase === "cheap");
    const later = i.path.filter((s) => s.phase === "replace");
    const pathText = i.path.length ? ` The plan. Cheap now: ${cheap.map((s, n) => `(${n + 1}) ${s.text}`).join(" ") || "nothing"} Then replace, in this order: ${later.map((s, n) => `(${n + 1}) ${s.text}`).join(" ")} Together these bring about +${pathSum} of the ${missing} missing resistance points (${gaps}); passives and more pieces cover the rest.` : "";
    if (!itemsOnly) {
      out.push({
        kind: "resistance",
        title: `Elemental resistances are below the ${RESISTANCE_CAP}% cap: ${short.map((e) => `${names[e]} ${r.effective[e]}% (${r.gap[e]} short)`).join(", ")}`,
        reason: `The player's own numbers from the character sheet. Resistance cuts the elemental damage taken; the cap is ${RESISTANCE_CAP}%.${pathText}`,
        fix: resistanceFix(i.open, []),
        needs,
      });
    } else {
      // One sentence made by the app, about the element that is lowest after the penalty (never the best one).
      const lowest = ELEMENTS.reduce((a, b) => (r.effective[b] < r.effective[a] ? b : a));
      const far = r.gap[lowest] >= 25 ? "far " : "";
      const area = r.penaltyAssumed ? "endgame" : "this area";
      const headline = `Resistances look ${far}short of the ${RESISTANCE_CAP}% cap: ${lowest} is ${r.fromItems[lowest]}% from gear and ${area} takes ${r.penalty}% away (${r.effective[lowest] >= 0 ? `about ${r.effective[lowest]}%, ` : ""}${r.gap[lowest]} short of the cap)`;
      out.push({
        kind: "resistance",
        title: headline,
        reason: `Use exactly this sentence for the resistance part of the verdict. These are item sums, not the player's real numbers (passives add to them): from gear fire ${r.fromItems.fire}%, cold ${r.fromItems.cold}%, lightning ${r.fromItems.lightning}%, before the ${r.penalty}%. Ask for the three numbers from the character screen, and never headline a negative number.${pathText}`,
        fix: resistanceFix(i.open, []),
        needs,
      });
    }
  }
  const lifeable = i.pieces.filter((p) => LIFEABLE.includes(p.slot));
  if (i.noLife.length >= 2) {
    const lifeOpen = i.open.filter((o) => o.prefixes > 0 && o.life).map((o) => o.piece);
    out.push({
      kind: "life",
      title: `No life modifier on ${i.noLife.join(", ")}`,
      reason: `Flat life from gear is ${i.totals.lifeFlat.value}${i.totals.lifeFlat.parts.length ? ` (${i.totals.lifeFlat.parts.map((s) => `${s.piece} ${s.value}`).join(", ")})` : ""} across ${lifeable.length} pieces that can roll it.${i.lifeFlat.source === "sheet" ? ` The player's sheet says ${i.lifeFlat.value} life.` : ""}`,
      fix: lifeOpen.length ? `Life is a prefix: add it where a prefix is open and life can roll (${lifeOpen.join(", ")}), or on the next piece you replace.` : "No piece has an open prefix where life can roll, so life comes with the next piece you replace.",
      needs: ["maximum Life"],
    });
  }
  if (i.candidates.length) {
    const top = i.candidates.slice(0, 3);
    out.push({
      kind: "replace",
      title: `The first piece to replace is ${top[0]!.piece}; then, in this order: ${top.slice(1).map((c) => c.piece).join("; ") || "none"} (chosen by what each slot could give of what is missing against what the piece gives now)`,
      reason: top.map((c) => `${c.piece}: ${c.parts.join("; ")}`).join(" | "),
      fix: `The first piece to replace is ${top[0]!.piece}. Weapons are judged on damage, which this review can't compare, so they aren't ranked here${i.dead.length ? "; modifiers that do nothing for the build only break ties" : ""}.`,
      piece: top[0]!.piece,
    });
  }
  const noSocket = i.sockets.filter((s) => s.canAdd);
  const emptySocket = i.sockets.filter((s) => (s.empty ?? 0) > 0);
  if (noSocket.length || emptySocket.length) {
    const bits = [
      noSocket.length ? `no rune socket shown on ${noSocket.map((s) => s.piece).join(", ")}` : "",
      emptySocket.length ? `empty rune sockets on ${emptySocket.map((s) => `${s.piece} (${s.empty})`).join(", ")}` : "",
    ].filter(Boolean);
    const advice = [...noSocket, ...emptySocket].filter((s) => s.advice).map((s) => `${s.piece}: ${s.advice}`);
    const points = [...noSocket, ...emptySocket].reduce((n, s) => n + (s.adviceValue ?? 0), 0);
    const count = [...noSocket, ...emptySocket].filter((s) => s.adviceValue).length;
    out.push({
      kind: "sockets",
      title: `Sockets: ${bits.join("; ")}`,
      reason: `Runes in sockets add resistance, life or damage without using an affix.${points ? ` Size: about +${points} resistance in total across ${count} socket${count === 1 ? "" : "s"}.` : ""}`,
      fix: `An Artificer's Orb adds a socket (armour and martial weapons, not corrupted items).${advice.length ? ` What to socket, from the augments table: ${advice.join("; ")}.` : ""}`,
    });
  }
  if (i.runeUpgrades.length) {
    out.push({ kind: "runes", title: `Low runes that can be upgraded: ${i.runeUpgrades.map((u) => u.piece).join(", ")}`, reason: `Cheap, and replacing a rune needs no affix. Size: ${i.runeUpgrades.map((u) => `${u.piece} ${u.gain}`).join("; ")}. These are small next to new sockets and replacing pieces: do them after.`, fix: i.runeUpgrades.map((u) => u.text).join(" ") });
  }
  if (i.pieces.some((p) => CONSUMABLE.has(p.slot))) {
    out.push({ kind: "consumable", title: "Charms and flasks come last", reason: "Their item level hardly decides how good they are, and their modifiers don't count in the character's sums.", fix: "Leave them until everything above is dealt with." });
  }
  return out;
}
