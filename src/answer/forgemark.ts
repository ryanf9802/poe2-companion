import { analyzeItem, type ItemReport } from "../engine/analyze";
import { GameDataIndex, templateOf, textSlots } from "../engine/data/gamedata";
import type { ModDef } from "../engine/data/types";
import { nameKey, type GameTables } from "../engine/data/tablesQuery";
import { parseItem } from "../engine/item/parse";

// What a Forgemark could turn into on a held item (decision 0022). The game's text says a Forgemark becomes a new Fractured Modifier from the pool of
// modifiers that could normally appear on the item, at or above a minimum modifier level (35 for a Greater one, 50 for a Perfect one). The game data
// has the modifiers, their levels, groups and the tags they roll on, so the pool is worked out here, in code, and handed to the model as facts. It
// gives no advice and no odds: every weight in the data is the same, so how likely each is isn't known.

const MIN_LEVEL: Array<[RegExp, number]> = [
  [/\bPerfect Forgemarks?\b/i, 50],
  [/\bGreater Forgemarks?\b/i, 35],
];

const CAP = 14;

/** A modifier's stat line with the ranges of all its tiers merged: "+(31-45) to maximum Life" over tiers (31-45) and (46-60) reads "+(31-60) to maximum Life". */
function merged(mods: ModDef[]): string {
  const slots = mods.map((m) => textSlots(m.text));
  const first = mods[0]!.text;
  let i = 0;
  return first
    .split("\n")
    .join(" / ")
    .replace(/\(\s*-?\d+(?:\.\d+)?\s*[-–]\s*-?\d+(?:\.\d+)?\s*\)|\d+(?:\.\d+)?/g, () => {
      const lo = Math.min(...slots.map((s) => s[i]?.[0] ?? Infinity));
      const hi = Math.max(...slots.map((s) => s[i]?.[1] ?? -Infinity));
      i++;
      return Number.isFinite(lo) ? (lo === hi ? String(lo) : `(${lo}-${hi})`) : "#";
    });
}

function line(group: ModDef[]): string {
  const levels = group.map((m) => m.requiredLevel);
  const lo = Math.min(...levels);
  const hi = Math.max(...levels);
  return `${merged(group)} (${group.length} tier${group.length === 1 ? "" : "s"}, modifier level ${lo === hi ? lo : `${lo}-${hi}`})`;
}

function section(label: string, mods: ModDef[]): string {
  const byStat = new Map<string, ModDef[]>();
  for (const m of mods) byStat.set(templateOf(m.text), [...(byStat.get(templateOf(m.text)) ?? []), m]);
  const groups = [...byStat.values()].sort((a, b) => merged(a).localeCompare(merged(b)));
  const shown = groups.slice(0, CAP).map((g) => `  - ${line(g)}`);
  return `${label}: ${groups.length} stat${groups.length === 1 ? "" : "s"} in ${mods.length} modifiers${shown.length ? `\n${shown.join("\n")}` : ""}${groups.length > CAP ? `\n  - and ${groups.length - CAP} more stats (not listed)` : ""}`;
}

/**
 * The facts for a Forgemark applied to a rare or magic item: the modifier level of each of its modifiers, and the pool the Forgemark could become,
 * by stat, prefixes and suffixes apart. Undefined when there is no Forgemark item or no such item in the question.
 */
export function forgemarkFacts(o: { question: string; /** Earlier questions of the thread: the Forgemark item may have been named there. */ prior?: string[]; itemTexts: string[]; tables: GameTables | undefined; index: GameDataIndex | undefined }): string | undefined {
  const { tables, index } = o;
  if (!tables || !index) return undefined;
  const text = `${o.question}\n${(o.prior ?? []).join("\n")}\n${o.itemTexts.join("\n")}`;
  const key = ` ${nameKey(text)} `;
  const mark = tables.rows("items").find((r) => /Forgemark/i.test(String(r.description)) && key.includes(` ${nameKey(String(r.name))} `));
  if (!mark) return undefined;
  const level = MIN_LEVEL.find(([re]) => re.test(String(mark.description)))?.[1];
  let report: ItemReport | undefined;
  for (const t of o.itemTexts) {
    try {
      const r = analyzeItem(parseItem(t), index);
      if (r.base && /^(rare|magic)$/i.test(r.item.rarity)) {
        report = r;
        break;
      }
    } catch {
      /* not an item */
    }
  }
  if (!report?.base) return undefined;
  const ilvl = report.item.itemLevel;
  const minimum = level ?? 0;
  const onItem = report.mods.filter((m) => m.match);
  const held = new Set(onItem.flatMap((m) => m.match!.def.groups));
  const pool = index.eligibleMods(report.base).filter((m) => m.domain === "item" && m.requiredLevel >= minimum && (ilvl === undefined || m.requiredLevel <= ilvl));
  const open = pool.filter((m) => !m.groups.some((g) => held.has(g)));
  const blocked = pool.length - open.length;
  const own = onItem.map((m) => `  - ${m.match!.def.text.split("\n").join(" / ")}: yours is ${m.mod.text.trim()} (${m.affix ?? m.match!.def.generation}, modifier level ${m.match!.def.requiredLevel}, tier ${m.match!.tier} of ${m.match!.tierCount})`);
  return [
    `Forgemark facts, worked out by the app from the game's modifier data for ${report.base.name}${ilvl !== undefined ? `, item level ${ilvl}` : ""} (the game's text for ${mark.name}: ${String(mark.description)}):`,
    `The item's own modifiers and their modifier levels:\n${own.join("\n") || "  (none were matched)"}`,
    level
      ? `The Forgemark becomes a new Fractured Modifier from the modifiers that could normally appear on this item, with a modifier level of at least ${level}${ilvl !== undefined ? ` and no more than the item level (${ilvl})` : ""}. So whatever it becomes has a modifier level of ${level} or more, whatever the modifier it replaces had.`
      : `The Forgemark becomes a new Fractured Modifier from the modifiers that could normally appear on this item (its minimum modifier level isn't in the description).`,
    `${open.length} of ${pool.length} modifiers in that pool are possible. ${blocked ? `${blocked} are left out because the item already has a modifier of their group (such a group is allowed again only if the modifier being replaced is the one that holds it).` : ""} Every weight in the game data is the same, so how likely each result is isn't known: no odds are given. Whether a replaced prefix has to become a prefix isn't known either, so prefixes and suffixes are both listed.`,
    section("Prefixes", open.filter((m) => m.generation === "prefix")),
    section("Suffixes", open.filter((m) => m.generation === "suffix")),
    ...onItem.flatMap((m) => {
      const same = pool.filter((p) => p.groups.some((g) => m.match!.def.groups.includes(g)));
      return same.length ? [`If it replaces ${m.match!.def.text.split("\n").join(" / ").replace(/\(\d+-\d+\)/g, "#")} (and only then), its own stat becomes possible too: ${merged(same)} (${same.length} tier${same.length === 1 ? "" : "s"}, modifier level ${Math.min(...same.map((p) => p.requiredLevel))}-${Math.max(...same.map((p) => p.requiredLevel))})`] : [];
    }),
  ].join("\n");
}
