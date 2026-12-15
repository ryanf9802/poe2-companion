import { normalizeItemText } from "../item/parse";
import type { GemKind, GemRequirements, ParsedGem } from "./types";

const SEPARATOR = /^-{6,}$/;
const PROSE_END = /^Skills can be managed|^Place into an allocated|^Right click|^Shift click/i;

/** Does this copy look like a skill or support gem? Any one of the class, the rarity or a gem-only line is enough. */
export function looksLikeGem(text: string): boolean {
  const cls = /^Item Class:\s*(.+)$/m.exec(text)?.[1] ?? "";
  const rarity = /^Rarity:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? "";
  return /\bGems?\s*$/i.test(cls.trim()) || /^Gem$/i.test(rarity) || /^Skills can be managed in the Skills Panel/m.test(text);
}

function sections(text: string): string[][] {
  const out: string[][] = [[]];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (SEPARATOR.test(line)) out.push([]);
    else if (line) out[out.length - 1]!.push(line);
  }
  return out.filter((s) => s.length);
}

const stripNotes = (s: string): string => s.replace(/\s*\((?:augmented|unmet|Max|max)\)/g, "").trim();

function requirementParts(line: string): { reqs: GemRequirements; rest: string[] } {
  const reqs: GemRequirements = {};
  const rest: string[] = [];
  const body = stripNotes(line).replace(/^Requires?:?\s*/i, "");
  for (const part of body.split(",").map((p) => p.trim()).filter(Boolean)) {
    let m = /^Level:?\s*(\d+)/i.exec(part);
    if (m) {
      reqs.level = Number(m[1]);
      continue;
    }
    m = /^(\d+)\s*(Str|Dex|Int)/i.exec(part) ?? /^(Str|Dex|Int)\w*:?\s*(\d+)/i.exec(part);
    if (m) {
      const numberFirst = /^\d/.test(m[1]!);
      const value = Number(numberFirst ? m[1] : m[2]);
      reqs[(numberFirst ? m[2]! : m[1]!).toLowerCase().slice(0, 3) as "str" | "dex" | "int"] = value;
      continue;
    }
    rest.push(part);
  }
  return { reqs, rest };
}

/** "Buff, Attack, Persistent": a line of capitalised words and commas, with no colon and no digits. */
function isTagLine(line: string): boolean {
  return !line.includes(":") && !/\d/.test(line) && line.split(",").every((t) => /^[A-Z][A-Za-z' -]{1,24}$/.test(t.trim())) && line.length < 160;
}

/**
 * Read a copied gem. Never throws: whatever can't be read is left out and named in `problems`, and the raw text stays.
 * Skill or support is decided by several signals (class, tags, description), so a small format change doesn't flip it.
 */
export function parseGem(raw: string): ParsedGem {
  const text = normalizeItemText(raw);
  const parts = sections(text);
  const header = parts.shift() ?? [];
  const gem: ParsedGem = {
    raw: text,
    itemClass: "",
    name: "",
    kind: "unknown",
    tags: [],
    bonusLevels: 0,
    requirements: {},
    weapons: [],
    supportSockets: 0,
    details: [],
    properties: {},
    problems: [],
    signals: [],
  };
  const names: string[] = [];
  for (const line of header) {
    const kv = /^([^:]+):\s*(.*)$/.exec(line);
    if (kv?.[1] === "Item Class") gem.itemClass = kv[2]!.trim();
    else if (kv?.[1] === "Rarity") continue;
    else names.push(line);
  }
  gem.name = names[0] ?? "";
  if (!gem.name) gem.problems.push("no name");

  let sawSockets = false;
  let described = false;
  let propsDone = false;
  let sawDescriptionStart = false;
  for (const [i, lines] of parts.entries()) {
    const first = lines[0]!;
    if (i === 0 && isTagLine(first)) {
      gem.tags = first.split(",").map((t) => t.trim()).filter(Boolean);
      lines.shift();
    }
    // Property-like lines, wherever they sit.
    const prose: string[] = [];
    for (const line of lines) {
      let m: RegExpExecArray | null;
      if (/^Requires?\b/i.test(line)) {
        const { reqs, rest } = requirementParts(line);
        Object.assign(gem.requirements, reqs);
        gem.weapons.push(...rest);
        propsDone = true;
      } else if (/^Sockets?:/i.test(line)) {
        sawSockets = true;
        gem.supportSockets = line.slice(line.indexOf(":") + 1).split(/\s+/).filter((t) => /^[A-Za-z]$/.test(t)).length;
        propsDone = true;
      } else if ((m = /^Level:\s*(\d+)/i.exec(line))) {
        gem.level = Number(m[1]);
      } else if ((m = /^\+?(-?\d+) Levels? from Gem\b/i.exec(line))) {
        gem.gemLevel = Number(m[1]);
      } else if ((m = /^\+?(-?\d+) Levels? from (.+?)\s*(?:\(.*\))?$/i.exec(line))) {
        gem.bonusLevels += Number(m[1]);
      } else if ((m = /^Quality:\s*\+?(-?\d+)/i.exec(line))) {
        gem.quality = Number(m[1]);
      } else if ((m = /^Cost:\s*(.+)$/i.exec(line))) {
        gem.cost = stripNotes(m[1]!);
      } else if ((m = /^Reservation:\s*(.+)$/i.exec(line))) {
        gem.reservation = stripNotes(m[1]!);
      } else if (!propsDone && !sawDescriptionStart && (m = /^([A-Z][A-Za-z' ]{1,40}):\s*(\S.*)$/.exec(line))) {
        gem.properties[m[1]!] = stripNotes(m[2]!);
      } else prose.push(line);
    }
    if (!prose.length) continue;
    if (PROSE_END.test(prose[0]!)) continue;
    if (!described) {
      gem.description = prose.join(" ");
      described = true;
      sawDescriptionStart = true;
    } else gem.details.push(...prose.filter((l) => !PROSE_END.test(l)));
  }
  if (gem.level === undefined && gem.gemLevel !== undefined) gem.level = gem.gemLevel + gem.bonusLevels;
  if (gem.level !== undefined && gem.gemLevel === undefined) gem.gemLevel = gem.level - gem.bonusLevels;
  if (gem.level === undefined) gem.problems.push("no level");

  // Skill or support: several signals, so one odd line doesn't decide it.
  let support = 0;
  let skill = 0;
  const vote = (side: "support" | "skill", weight: number, why: string): void => {
    if (side === "support") support += weight;
    else skill += weight;
    gem.signals.push(why);
  };
  if (/support/i.test(gem.itemClass)) vote("support", 2, "class says support");
  else if (/skill/i.test(gem.itemClass)) vote("skill", 2, "class says skill");
  if (gem.tags.some((t) => /^support$/i.test(t))) vote("support", 2, "tag Support");
  if (gem.description && /^Supports?\b/.test(gem.description)) vote("support", 1, "description starts Supports");
  if (sawSockets) vote("skill", 1, "has sockets");
  if (gem.cost || gem.reservation) vote("skill", 1, "has cost or reservation");
  const kind: GemKind = support > skill ? "support" : skill > support ? "skill" : "unknown";
  gem.kind = kind;
  if (kind === "unknown") gem.problems.push("can't tell a skill gem from a support gem");
  return gem;
}

/** Class and first section of an unreadable gem, for the log (never the whole text). */
export function gemProblemLog(gem: ParsedGem): { itemClass: string; firstSection: string; problems: string[] } {
  const body = gem.raw.split("\n").slice(0, 8).join(" | ").slice(0, 300);
  return { itemClass: gem.itemClass, firstSection: body, problems: gem.problems };
}

/** The tier of a support's name ("Efficiency II" -> 2), when it has one. */
export function supportTier(name: string): { base: string; tier?: number } {
  const m = /^(.+?)\s+(I{1,3}|IV|V)$/.exec(name.trim());
  if (!m) return { base: name.trim() };
  return { base: m[1]!, tier: ["I", "II", "III", "IV", "V"].indexOf(m[2]!) + 1 };
}
