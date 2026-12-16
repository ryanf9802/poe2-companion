import type { ModKind, ParsedItem, ParsedMod, Requirements } from "./types";

const SEPARATOR = /^-{6,}$/;
const NUMBER_WITH_RANGE = /(\d+(?:\.\d+)?)(?:\((-?\d+(?:\.\d+)?)[-–](-?\d+(?:\.\d+)?)\))?/g;
const ANNOTATION = /\s+\((implicit|rune|enchant|enchanted|desecrated|fractured|crafted|augmented|unmet|unique)\)$/i;
const ADVANCED_HEADER = /^\{(.*)\}$/;

/** Is this text a copied PoE2 item (Ctrl+C / Ctrl+Alt+C)? */
export function looksLikeItem(text: string): boolean {
  return /^Item Class: .+/m.test(text) && /^Rarity: .+/m.test(text);
}

/**
 * The same item always as the same text. PoE2 puts a warning above the name when the item isn't usable right now,
 * e.g. the weapon set that isn't active; it isn't part of the item.
 */
export function normalizeItemText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .trim()
    .replace(/^You cannot use this item\..*\n-{6,}\n/m, "");
}

export function parseItem(raw: string): ParsedItem {
  const text = normalizeItemText(raw);
  const sections = splitSections(text);
  const header = sections.shift() ?? [];

  const item: ParsedItem = {
    raw: text,
    itemClass: "",
    rarity: "",
    baseType: "",
    advanced: /^\{.*Modifier.*\}$/m.test(text),
    properties: {},
    requirements: {},
    mods: [],
    corrupted: false,
    unidentified: false,
    unknownLines: [],
  };

  parseHeader(header, item);

  // Gems have their own parser (src/engine/gem). Here only what every item has; the rest is kept, not read as mods.
  const isGem = /^Item Class:\s*.*\bGems?\s*$/m.test(text) || /^Rarity:\s*Gem\s*$/m.test(text);
  // What is printed above the requirements or the item level is the base's own properties, whatever it looks like.
  let gate: number | undefined;
  for (const section of sections) {
    if (gate === undefined && /^(Item Level:|Requires?:|Requirements:)/.test(section[0]!)) gate = item.mods.length;
    if (isGem && !/^(Requires?:|Requirements:|Sockets:)/.test(section[0]!)) item.unknownLines.push(...section);
    else parseSection(section, item);
  }

  if (gate) for (const m of item.mods.slice(0, gate)) if (m.kind === "explicit") m.property = true;

  return item;
}

function splitSections(text: string): string[][] {
  const sections: string[][] = [[]];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (SEPARATOR.test(line)) {
      sections.push([]);
      continue;
    }
    if (line) sections[sections.length - 1]!.push(line);
  }
  return sections.filter((s) => s.length > 0);
}

function parseHeader(lines: string[], item: ParsedItem): void {
  const names: string[] = [];
  for (const line of lines) {
    const kv = /^([^:]+):\s*(.*)$/.exec(line);
    if (kv && kv[1] === "Item Class") item.itemClass = kv[2]!.trim();
    else if (kv && kv[1] === "Rarity") item.rarity = kv[2]!.trim();
    else names.push(line);
  }
  if (names.length >= 2) {
    item.name = names[0];
    item.baseType = names[names.length - 1]!;
  } else if (names.length === 1) {
    item.baseType = names[0]!;
  }
}

function parseSection(lines: string[], item: ParsedItem): void {
  const first = lines[0]!;

  if (lines.length === 1 && /^Corrupted$/i.test(first)) {
    item.corrupted = true;
    return;
  }
  if (lines.length === 1 && /^Mirrored$/i.test(first)) {
    item.mirrored = true;
    return;
  }
  if (lines.length === 1 && /^Unidentified$/i.test(first)) {
    item.unidentified = true;
    return;
  }
  if (/^Item Level:/.test(first)) {
    item.itemLevel = toInt(first.split(":")[1]);
    item.unknownLines.push(...lines.slice(1));
    return;
  }
  if (/^Sockets:/.test(first)) {
    item.sockets = first.slice("Sockets:".length).trim();
    return;
  }
  if (/^Requires?:/.test(first) || /^Requirements:/.test(first)) {
    item.requirements = parseRequirements(lines);
    return;
  }
  if (/^Note:/.test(first)) return;

  if (lines.every(isPropertyLine) && !item.mods.length && !Object.keys(item.requirements).length) {
    for (const line of lines) {
      const idx = line.indexOf(":");
      const key = line.slice(0, idx).trim();
      const value = line.slice(idx + 1).replace(/\s*\((augmented|unmet)\)/gi, "").trim();
      item.properties[key] = value;
      if (key === "Quality") item.quality = toInt(value);
    }
    return;
  }

  parseModSection(lines, item);
}

function isPropertyLine(line: string): boolean {
  // "Physical Damage: 54-106 (augmented)", "Quality: +20%", "Attacks per Second: 1.25"
  return /^[A-Z][A-Za-z' ]{1,40}: \S/.test(line) && !/^\{/.test(line);
}

function parseRequirements(lines: string[]): Requirements {
  const req: Requirements = {};
  const joined = lines
    .join(", ")
    .replace(/^Requires?:\s*/i, "")
    .replace(/^Requirements:\s*,?\s*/i, "")
    .replace(/\s*\((augmented|unmet)\)/gi, "");
  for (const part of joined.split(",").map((p) => p.trim()).filter(Boolean)) {
    let m = /^Level:?\s*(\d+)/i.exec(part);
    if (m) {
      req.level = Number(m[1]);
      continue;
    }
    m = /^(\d+)\s*(Str|Dex|Int)/i.exec(part) ?? /^(Str|Dex|Int)\w*:?\s*(\d+)/i.exec(part);
    if (m) {
      const [a, b] = [m[1]!, m[2]!];
      const isNumFirst = /^\d/.test(a);
      const value = Number(isNumFirst ? a : b);
      const stat = (isNumFirst ? b : a).toLowerCase().slice(0, 3) as "str" | "dex" | "int";
      req[stat] = value;
    }
  }
  return req;
}

function parseModSection(lines: string[], item: ParsedItem): void {
  let pending: Omit<ParsedMod, "text" | "values" | "ranges"> | null = null;
  let current: ParsedMod | null = null;

  for (const line of lines) {
    const header = ADVANCED_HEADER.exec(line);
    if (header) {
      pending = parseAdvancedHeader(header[1]!);
      current = null;
      continue;
    }

    if (/unrevealed/i.test(line)) {
      item.mods.push({
        text: line,
        values: [],
        ranges: [],
        kind: "desecrated",
        unrevealed: true,
        ...(pending?.affix ? { affix: pending.affix } : {}),
      });
      pending = null;
      current = null;
      continue;
    }

    const { text, annotation } = stripAnnotation(line);
    const { values, ranges } = extractValues(text);
    const displayText = text.replace(/(\d+(?:\.\d+)?)\((-?\d+(?:\.\d+)?)[-–](-?\d+(?:\.\d+)?)\)/g, "$1");

    if (pending && current) {
      // A second line under the same advanced header: hybrid mod.
      current.extraLines = [...(current.extraLines ?? []), displayText];
      current.values.push(...values);
      current.ranges.push(...ranges);
      continue;
    }

    const kind: ModKind = annotation
      ? annotationKind(annotation)
      : (pending?.kind ?? (item.rarity === "Unique" ? "unique" : "explicit"));

    current = {
      ...(pending ?? {}),
      text: displayText,
      values,
      ranges,
      kind,
    };
    item.mods.push(current);
    if (!pending) current = null;
  }
}

function parseAdvancedHeader(inner: string): Omit<ParsedMod, "text" | "values" | "ranges"> {
  const body = inner.trim();
  const result: Omit<ParsedMod, "text" | "values" | "ranges"> = { kind: "explicit" };
  if (/\bPrefix\b/i.test(body)) result.affix = "prefix";
  if (/\bSuffix\b/i.test(body)) result.affix = "suffix";
  if (/\bImplicit\b/i.test(body)) result.kind = "implicit";
  else if (/\bDesecrated\b/i.test(body)) result.kind = "desecrated";
  else if (/\bRune\b/i.test(body)) result.kind = "rune";
  else if (/\bEnchant/i.test(body)) result.kind = "enchant";
  else if (/\bUnique\b/i.test(body)) result.kind = "unique";
  else if (/\bFractured\b/i.test(body)) result.kind = "fractured";

  const name = /"([^"]+)"/.exec(body);
  if (name) result.affixName = name[1];
  const tier = /\((?:Tier|Rank):\s*(\d+)\)/i.exec(body);
  if (tier) result.tier = Number(tier[1]);
  const tags = /[—–-]\s*([^"(){}]+)$/.exec(body);
  if (tags && /,|^[A-Z][a-z]+$/.test(tags[1]!.trim())) {
    result.tags = tags[1]!.split(",").map((t) => t.trim()).filter(Boolean);
  }
  return result;
}

function stripAnnotation(line: string): { text: string; annotation?: string } {
  const m = ANNOTATION.exec(line);
  if (!m) return { text: line };
  return { text: line.slice(0, m.index), annotation: m[1]!.toLowerCase() };
}

function annotationKind(annotation: string): ModKind {
  switch (annotation) {
    case "implicit":
      return "implicit";
    case "rune":
      return "rune";
    case "enchant":
    case "enchanted":
      return "enchant";
    case "desecrated":
      return "desecrated";
    case "fractured":
      return "fractured";
    case "crafted":
      return "crafted";
    case "unique":
      return "unique";
    default:
      return "explicit";
  }
}

export function extractValues(text: string): { values: number[]; ranges: Array<[number, number] | null> } {
  const values: number[] = [];
  const ranges: Array<[number, number] | null> = [];
  for (const m of text.matchAll(NUMBER_WITH_RANGE)) {
    values.push(Number(m[1]));
    ranges.push(m[2] !== undefined ? [Number(m[2]), Number(m[3])] : null);
  }
  return { values, ranges };
}

function toInt(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const m = /-?\d+/.exec(s);
  return m ? Number(m[0]) : undefined;
}
