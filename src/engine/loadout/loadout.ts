import type { ItemReport } from "../analyze";
import { buildTags, deadReason, type BuildTags } from "./buildTags";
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
  /** The name of a rare or unique, else its base type. */
  label: string;
  slot: Slot;
  report: ItemReport;
  gain: Gain;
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

export type ProblemKind = "resistance" | "life" | "dead" | "sockets" | "runes" | "tier" | "consumable";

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
  /** Pieces worth keeping and why. */
  keep: Array<{ piece: string; why: string }>;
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
  /** How many suggestions were made, to spread the elements over the pieces: the second socket gets the second element short. */
  made: number;
}

function socketsOf(p: Piece, rc: RuneContext): { info?: SocketInfo; upgrades: RuneUpgrade[] } {
  if (!SOCKETABLE_SLOTS.has(p.slot)) return { upgrades: [] };
  const item = p.report.item;
  const sockets = item.sockets ? item.sockets.split(/\s+/).filter(Boolean).length : 0;
  const runeLines = item.mods.filter((m) => m.kind === "rune").reduce((n, m) => n + 1 + (m.extraLines?.length ?? 0), 0);
  const corrupted = !!item.corrupted || !!item.mirrored;
  const canAdd = sockets === 0 && !corrupted && item.rarity !== "Unique";
  const category = categoryOf(p.slot, item);
  const upgrades: RuneUpgrade[] = [];
  let filled: number | undefined = runeLines === 0 ? 0 : undefined;
  if (runeLines > 0 && category && rc.table) {
    const fill = fillOf(item, category, rc.table, sockets);
    filled = fill.filled;
    for (const l of fill.lines) {
      const better = l.rune ? upgradeFor(l, category, rc.table, rc.level) : undefined;
      if (l.rune && l.count && better) {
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
  if (category && rc.table && (canAdd || (empty ?? 0) > 0)) {
    const turn = rc.short.length ? rc.made % rc.short.length : 0;
    const r = runeFor(category, rc.table, rc.level, { short: [...rc.short.slice(turn), ...rc.short.slice(0, turn)], damage: rc.damage });
    if (r) rc.made++;
    if (r) {
      advice = `${r.rune} (${r.text}${r.level ? `, needs level ${r.level}` : ""})`;
      adviceValue = category === "Armour" ? r.value : undefined;
    }
  }
  return { info: { piece: p.label, slot: p.slot, sockets, ...(filled !== undefined ? { filled } : {}), ...(empty !== undefined ? { empty } : {}), ...(advice ? { advice } : {}), ...(adviceValue !== undefined ? { adviceValue } : {}), canAdd, corrupted }, upgrades };
}

/** "+8 cold resistance", "+8 on '#% increased Physical Damage'": what a rune line adds when it gains `by`. */
function gain(line: string, by: number): string {
  const res = /to (Fire|Cold|Lightning) Resistance/i.exec(line);
  if (res) return `+${by} ${res[1]!.toLowerCase()} resistance`;
  const pct = /^\+?\d+(?:\.\d+)?% (.*)$/.exec(line);
  return pct ? `+${by}% ${pct[1]}` : `+${by} on "${line.replace(/\d+(?:\.\d+)?/, "#")}"`;
}

function openAffixes(p: Piece): OpenAffixes | undefined {
  const item = p.report.item;
  if (CONSUMABLE.has(p.slot) || item.corrupted || item.mirrored) return undefined;
  const max = item.rarity === "Rare" ? 3 : item.rarity === "Magic" ? 1 : 0;
  if (!max) return undefined;
  const count = (a: "prefix" | "suffix"): number => item.mods.filter((m) => m.affix === a && m.kind !== "implicit" && m.kind !== "rune").length;
  const prefixes = Math.max(0, max - count("prefix"));
  const suffixes = Math.max(0, max - count("suffix"));
  return prefixes || suffixes ? { piece: p.label, prefixes, suffixes } : undefined;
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

export function reviewLoadout(reports: ItemReport[], o: LoadoutOptions = {}): LoadoutReport {
  const pieces: Piece[] = reports
    .filter((r) => r.item.rarity !== "Gem")
    .map((r, i) => {
      const slot = slotOf(r.item);
      return { n: i + 1, label: labelOf(r), slot, report: r, gain: sumItem(r.item, slot === "ring" || slot === "amulet" || slot === "belt") };
    });
  const tags = buildTags(o.build, o.skills);
  const notes: string[] = [];

  // Slots: what is worn, what is doubled, what wasn't sent. A slot with nothing is "not among the items you sent", never "empty".
  const bySlot = new Map<Slot, Piece[]>();
  for (const p of pieces) bySlot.set(p.slot, [...(bySlot.get(p.slot) ?? []), p]);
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
  sumOf(totals, pieces);

  const itemRes = { fire: totals.fire.value, cold: totals.cold.value, lightning: totals.lightning.value };
  const sheet = o.sheet;
  const known = penaltyOf(o.area);
  const penalty = known ?? ENDGAME_PENALTY;
  const eff = (e: "fire" | "cold" | "lightning"): number => sheet?.[e] ?? itemRes[e] - penalty;
  const effective = { fire: eff("fire"), cold: eff("cold"), lightning: eff("lightning") };
  const from = (e: "fire" | "cold" | "lightning"): "sheet" | "items" => (sheet?.[e] !== undefined ? "sheet" : "items");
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
  for (const p of pieces) {
    if (CONSUMABLE.has(p.slot)) continue;
    const loses = { fire: Math.max(0, -(p.gain.fire ?? 0)), cold: Math.max(0, -(p.gain.cold ?? 0)), lightning: Math.max(0, -(p.gain.lightning ?? 0)) };
    if (!loses.fire && !loses.cold && !loses.lightning) continue;
    const takes = p.report.item.mods.flatMap((m) => [m.text, ...(m.extraLines ?? [])]).filter((l) => /^-\d+(\.\d+)?%? to .*resistance/i.test(l));
    const gives = p.report.item.mods.filter((m) => !m.property && !m.unrevealed && m.kind !== "rune").flatMap((m) => [m.text, ...(m.extraLines ?? [])]).filter((l) => !takes.includes(l) && /\d/.test(l)).slice(0, 6);
    penalties.push({ piece: p.label, takes, gives, loses, without: { fire: effective.fire + loses.fire, cold: effective.cold + loses.cold, lightning: effective.lightning + loses.lightning } });
  }
  const damage = [...(tags.physical ? ["physical"] : []), ...(tags.spell ? ["spell"] : []), ...(["fire", "cold", "lightning"] as const).filter((e) => tags[e]).map((e) => e[0]!.toUpperCase() + e.slice(1))];
  const short = (["fire", "cold", "lightning"] as const).filter((e) => resistance.gap[e] > 0).sort((a, b) => resistance.gap[b] - resistance.gap[a]).map((e) => e[0]!.toUpperCase() + e.slice(1));
  const rc: RuneContext = { table: o.runes, level: o.level, short, damage, made: 0 };
  const socketed = pieces.map((p) => socketsOf(p, rc));
  const sockets = socketed.flatMap((x) => (x.info ? [x.info] : []));
  const runeUpgrades = socketed.flatMap((x) => x.upgrades);
  const open = pieces.flatMap((p) => openAffixes(p) ?? []);
  const dead: DeadMod[] = [];
  for (const p of pieces) {
    if (CONSUMABLE.has(p.slot) || p.report.item.rarity === "Unique") continue;
    for (const m of p.report.item.mods) {
      if (m.kind === "implicit" || m.kind === "rune" || m.property || m.unrevealed) continue;
      for (const line of [m.text, ...(m.extraLines ?? [])]) {
        const why = deadReason(line, tags);
        if (why) dead.push({ piece: p.label, line, reason: why });
      }
    }
  }

  const weak: WeakPiece[] = [];
  for (const p of pieces) {
    if (CONSUMABLE.has(p.slot) || p.report.item.rarity !== "Rare") continue;
    const reasons: string[] = [];
    const { low, total } = lowTierShare(p.report);
    if (total >= 3 && low / total >= 0.5) reasons.push(`${low} of ${total} modifiers are three or more tiers below the best its item level allows`);
    const explicit = p.report.item.mods.filter((m) => m.kind === "explicit" || m.kind === "fractured" || m.kind === "desecrated" || m.kind === "crafted").filter((m) => m.affix).length;
    if (explicit > 0 && explicit <= 2) reasons.push(`only ${explicit} modifiers`);
    if (reasons.length) weak.push({ piece: p.label, reasons });
  }

  const noLife = pieces.filter((p) => LIFEABLE.includes(p.slot) && !hasLife(p)).map((p) => p.label);
  const keep: LoadoutReport["keep"] = [];
  for (const p of pieces) {
    if (CONSUMABLE.has(p.slot)) continue;
    const facts: string[] = [];
    if ((p.gain.lifeFlat ?? 0) >= 100) facts.push(`${p.gain.lifeFlat} life`);
    if ((p.gain.movement ?? 0) > 0) facts.push(`${p.gain.movement}% increased movement speed`);
    if (facts.length >= 2 || (facts.length === 1 && p.report.item.corrupted && p.slot === "boots")) {
      if (p.report.item.corrupted) facts.push("corrupted: its modifiers can't be changed (runes can)");
      keep.push({ piece: p.label, why: facts.join(", ") });
    }
  }

  // The defence kind a build leans on: noted, never condemned.
  const armourPieces = pieces.filter((p) => ["helmet", "bodyArmour", "gloves", "boots"].includes(p.slot));
  const withArmour = armourPieces.filter((p) => (p.gain.armour ?? 0) > 0);
  const others = armourPieces.filter((p) => !(p.gain.armour ?? 0) && ((p.gain.evasion ?? 0) > 0 || (p.gain.energyShield ?? 0) > 0));
  if (withArmour.length >= 2 && others.length) notes.push(`Most worn armour pieces give armour; ${others.map((p) => p.label).join(", ")} give${others.length === 1 ? "s" : ""} evasion or energy shield instead. That is a mix, not an error.`);
  if (tooMany.length) notes.push(...tooMany.map((t) => `${t.pieces.length} pieces were sent for the ${SLOT_LABEL[t.slot]} slot (${t.pieces.join(", ")}): only ${SLOT_COUNT[t.slot]} can be worn, so one is probably a comparison.`));

  const problems = rankProblems({ pieces, resistance, lifeFlat, noLife, dead, sockets, runeUpgrades, open, weak, totals, tags, o });
  return { pieces, slots, tooMany, missing, totals, resistance, penalties, lifeFlat, sockets, runeUpgrades, open, dead, weak, noLife, keep, problems, notes, ...(o.build ? { build: o.build } : {}), tags, ...(sheet ? { sheet } : {}), consumablesSkipped: pieces.filter((p) => CONSUMABLE.has(p.slot)).map((p) => p.label) };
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
  weak: WeakPiece[];
  totals: Record<StatKey, Total>;
  tags: BuildTags;
  o: LoadoutOptions;
}

/** What the cheapest way to more resistance is, from what can actually be crafted: open affixes, or none and so a new piece or runes. */
export function resistanceFix(open: readonly OpenAffixes[], sockets: readonly SocketInfo[]): string {
  const suffixes = open.filter((o) => o.suffixes > 0).map((o) => o.piece);
  const runes = sockets.filter((s) => s.advice).map((s) => `${s.piece}: ${s.advice}`);
  const parts: string[] = [];
  if (suffixes.length) parts.push(`resistance is a suffix: add it on ${suffixes.join(", ")} (open suffix)`);
  else parts.push("no piece has an open suffix (every uncorrupted rare is full), so resistance has to come from replacing a piece or from runes");
  if (runes.length) parts.push(`rune options: ${runes.join("; ")}`);
  return `${parts.join("; ")}.`;
}

/** The order is a rule, not a judgement: uncapped elemental resistance, missing life, dead modifiers, missing sockets, runes to upgrade, low-tier pieces, then charms and flasks. */
function rankProblems(i: RankInput): Problem[] {
  const out: Problem[] = [];
  const r = i.resistance;
  const names = { fire: "fire", cold: "cold", lightning: "lightning" } as const;
  const short = (["fire", "cold", "lightning"] as const).filter((e) => r.gap[e] > 0).sort((a, b) => r.gap[b] - r.gap[a]);
  if (short.length) {
    const needs = short.map((e) => `${names[e][0]!.toUpperCase()}${names[e].slice(1)} Resistance`);
    const itemsOnly = short.some((e) => r.from[e] === "items");
    if (!itemsOnly) {
      out.push({
        kind: "resistance",
        title: `Elemental resistances are below the ${RESISTANCE_CAP}% cap: ${short.map((e) => `${names[e]} ${r.effective[e]}% (${r.gap[e]} short)`).join(", ")}`,
        reason: `The player's own numbers from the character sheet. Resistance cuts the elemental damage taken; the cap is ${RESISTANCE_CAP}%.`,
        fix: resistanceFix(i.open, i.sockets),
        needs,
      });
    } else {
      // One sentence made by the app, about the element that is lowest after the penalty (never the best one).
      const lowest = (["fire", "cold", "lightning"] as const).reduce((a, b) => (r.effective[b] < r.effective[a] ? b : a));
      const far = r.gap[lowest] >= 25 ? "far " : "";
      const area = r.penaltyAssumed ? "endgame" : "this area";
      const headline = `Resistances look ${far}short of the ${RESISTANCE_CAP}% cap: ${lowest} is ${r.fromItems[lowest]}% from gear and ${area} takes ${r.penalty}% away (${r.effective[lowest] >= 0 ? `about ${r.effective[lowest]}%, ` : ""}${r.gap[lowest]} short of the cap)`;
      out.push({
        kind: "resistance",
        title: headline,
        reason: `Use exactly this sentence for the resistance part of the verdict. These are item sums, not the player's real numbers (passives add to them): from gear fire ${r.fromItems.fire}%, cold ${r.fromItems.cold}%, lightning ${r.fromItems.lightning}%, before the ${r.penalty}%. Ask for the three numbers from the character screen, and never headline a negative number.`,
        fix: resistanceFix(i.open, i.sockets),
        needs,
      });
    }
  }
  const lifeable = i.pieces.filter((p) => LIFEABLE.includes(p.slot));
  if (i.noLife.length >= 2) {
    out.push({
      kind: "life",
      title: `No life modifier on ${i.noLife.join(", ")}`,
      reason: `Flat life from gear is ${i.totals.lifeFlat.value}${i.totals.lifeFlat.parts.length ? ` (${i.totals.lifeFlat.parts.map((s) => `${s.piece} ${s.value}`).join(", ")})` : ""} across ${lifeable.length} pieces that can roll it.${i.lifeFlat.source === "sheet" ? ` The player's sheet says ${i.lifeFlat.value} life.` : ""}`,
      fix: i.open.some((o) => o.prefixes > 0) ? `Life is a prefix: add it where a prefix is open (${i.open.filter((o) => o.prefixes > 0).map((o) => o.piece).join(", ")}), or on the next piece you replace.` : "No piece has an open prefix, so life comes with the next piece you replace; every body armour, ring, helmet, glove and boots slot can roll it.",
      needs: ["maximum Life"],
    });
  }
  const worst = new Map<string, DeadMod[]>();
  for (const d of i.dead) worst.set(d.piece, [...(worst.get(d.piece) ?? []), d]);
  const ranked = [...worst.entries()].sort((a, b) => b[1].length - a[1].length);
  if (ranked.length) {
    const [piece, mods] = ranked[0]!;
    const others = ranked.slice(1);
    const list = (m: DeadMod[]): string => m.map((x) => `"${x.line}" (${x.reason})`).join("; ");
    out.push({
      kind: "dead",
      title: `${piece} does almost nothing for this build: ${list(mods)}${others.length ? `. The same problem on other pieces: ${others.map(([p, m]) => `${p}: ${list(m)}`).join(". ")}` : ""}`,
      reason: `${ranked.map(([p, m]) => `${p}: ${m.length}`).join("; ")} modifier${i.dead.length === 1 ? "" : "s"} that add no power for the stated build.`,
      fix: `Replace ${piece} first: it is the easiest piece to improve${others.length ? `; change ${others.map(([p]) => p).join(", ")} for the same reason when you get to them` : ""}.`,
      piece,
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
      reason: `Runes in sockets add resistance, life or damage without using an affix.${points ? ` Size: about +${points} resistance in total across ${count} socket${count === 1 ? "" : "s"}, which is far more than the runes already socketed can still gain.` : ""}`,
      fix: `An Artificer's Orb adds a socket (armour and martial weapons, not corrupted items).${advice.length ? ` What to socket, from the augments table: ${advice.join("; ")}.` : ""}`,
    });
  }
  if (i.runeUpgrades.length) {
    out.push({ kind: "runes", title: `Low runes that can be upgraded: ${i.runeUpgrades.map((u) => u.piece).join(", ")}`, reason: `Cheap, and replacing a rune needs no affix. Size: ${i.runeUpgrades.map((u) => `${u.piece} ${u.gain}`).join("; ")}. These are small next to new sockets with resistance runes: do them after.`, fix: i.runeUpgrades.map((u) => u.text).join(" ") });
  }
  if (i.weak.length) {
    out.push({ kind: "tier", title: `Weak pieces: ${i.weak.map((w) => `${w.piece} (${w.reasons.join("; ")})`).join("; ")}`, reason: "Low tiers for the item level, or few modifiers.", fix: "Replace or re-craft these after the problems above.", piece: i.weak[0]!.piece });
  }
  if (i.pieces.some((p) => CONSUMABLE.has(p.slot))) {
    out.push({ kind: "consumable", title: "Charms and flasks come last", reason: "Their item level hardly decides how good they are, and their modifiers don't count in the character's sums.", fix: "Leave them until everything above is dealt with." });
  }
  return out;
}
