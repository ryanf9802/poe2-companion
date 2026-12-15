/**
 * Reading a support's name off the screen. The game can't copy a support that sits in a skill, so Record mode reads the
 * name from the tooltip under the cursor with Windows' text recognition, then matches it against the known supports.
 * This file is the pure part: the recogniser's lines in, a decision out.
 */

export interface ScreenLine {
  text: string;
  /** Screen coordinates of the line's box. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export type NameMatch =
  | { kind: "match"; name: string }
  /** The name exists in several tiers and no numeral was read. */
  | { kind: "tiers"; options: string[]; line: ScreenLine }
  /** Two different names fit about equally well. */
  | { kind: "ambiguous"; options: string[]; line: ScreenLine }
  | { kind: "none" };

const NUMERALS = ["I", "II", "III", "IV", "V"];

/** Lower case, letters and digits only, single spaces. Recognised text has stray marks ("CLARITY' II"). */
export function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

/** A trailing tier numeral as the recogniser writes it: "II", "11", "Il", "l1", "1". Returns the tier or undefined. */
function trailingTier(words: string[]): { base: string[]; tier: number } | undefined {
  const last = words[words.length - 1];
  if (!last || words.length < 2) return undefined;
  const t = last.replace(/[1l|!]/g, "i").replace(/[^iv]/g, "?");
  const idx = NUMERALS.findIndex((n) => n.toLowerCase() === t);
  return idx >= 0 ? { base: words.slice(0, -1), tier: idx + 1 } : undefined;
}

function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j]!;
      prev[j] = Math.min(up + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length]!;
}

/** Mistakes allowed for a name of this length. Short names have to be exact. */
const allowed = (len: number): number => (len <= 5 ? 0 : len <= 11 ? 1 : 2);

interface Known {
  name: string;
  /** Normalised base without the tier, no spaces. */
  base: string;
  tier?: number;
  /** Normalised full name without spaces. */
  full: string;
}

export function indexSupports(names: string[]): Known[] {
  const seen = new Set<string>();
  const out: Known[] = [];
  for (const name of names) {
    if (seen.has(name)) continue;
    seen.add(name);
    const words = normalizeName(name).split(" ");
    const t = trailingTier(words.map((w) => w.toLowerCase()));
    // Only real roman numerals count as a tier in the known list (no OCR confusions there).
    const real = /\s(I{1,3}|IV|V)$/.exec(name);
    const base = (real && t ? t.base : words).join("");
    out.push({ name, base, ...(real && t ? { tier: t.tier } : {}), full: words.join("") });
  }
  return out;
}

/**
 * Pick the support a line of text names. `lines` are what the recogniser read around the cursor; the matching line
 * nearest to `cursor` wins. A name read without its tier numeral, when the support has tiers, is not guessed:
 * the result lists the tiers. Two names that fit equally well are listed too.
 */
export function matchSupportName(lines: ScreenLine[], cursor: { x: number; y: number }, supports: string[] | Known[]): NameMatch {
  const known = typeof supports[0] === "string" || supports.length === 0 ? indexSupports(supports as string[]) : (supports as Known[]);
  const dist = (l: ScreenLine): number => {
    const dx = cursor.x < l.x ? l.x - cursor.x : cursor.x > l.x + l.w ? cursor.x - (l.x + l.w) : 0;
    const dy = cursor.y < l.y ? l.y - cursor.y : cursor.y > l.y + l.h ? cursor.y - (l.y + l.h) : 0;
    return Math.hypot(dx, dy);
  };
  let best: { line: ScreenLine; d: number; result: NameMatch } | undefined;
  for (const line of lines) {
    const result = matchLine(line, known);
    if (result.kind === "none") continue;
    const d = dist(line);
    if (!best || d < best.d) best = { line, d, result };
  }
  return best?.result ?? { kind: "none" };
}

function matchLine(line: ScreenLine, known: Known[]): NameMatch {
  const words = normalizeName(line.text).split(" ").filter(Boolean);
  if (!words.length || words.length > 7) return { kind: "none" };
  const joined = words.join("");
  // 1. The whole line against full names (tier included, or no tiers at all).
  // Names with tiers are matched below, by base and numeral: never by a near-miss on the whole text, which would guess a tier.
  const scored = known
    .filter((k) => k.tier === undefined)
    .map((k) => ({ k, d: distance(joined, k.full) }))
    .filter(({ k, d }) => d <= allowed(k.full.length));
  // 2. The line without its tier numeral, or with an unreadable one, against bases of tiered supports.
  const tier = trailingTier(words);
  const stem = tier ? tier.base.join("") : joined;
  const baseHits = known
    .filter((k) => k.tier !== undefined)
    .map((k) => ({ k, d: distance(stem, k.base) }))
    .filter(({ k, d }) => d <= allowed(k.base.length));

  if (tier) {
    // A numeral was read: take that tier of the matching base.
    const hit = baseHits.filter(({ k }) => k.tier === tier.tier);
    if (hit.length) return decide(closest(hit), line);
  }
  if (scored.length) return decide(closest(scored), line);
  if (baseHits.length) {
    // The name without a numeral: don't guess the tier.
    const options = closest(baseHits);
    if (new Set(options.map((k) => k.base)).size === 1) {
      return options.length === 1 ? { kind: "match", name: options[0]!.name } : { kind: "tiers", options: options.map((k) => k.name).sort(byTier(options)), line };
    }
    return { kind: "ambiguous", options: options.map((k) => k.name), line };
  }
  return { kind: "none" };
}

/** The entries with the smallest distance. */
const closest = (hits: Array<{ k: Known; d: number }>): Known[] => {
  const best = Math.min(...hits.map((h) => h.d));
  return hits.filter((h) => h.d === best).map((h) => h.k);
};

const byTier = (ks: Known[]) => (a: string, b: string): number => (ks.find((k) => k.name === a)?.tier ?? 0) - (ks.find((k) => k.name === b)?.tier ?? 0);

function decide(options: Known[], line: ScreenLine): NameMatch {
  if (options.length === 1) return { kind: "match", name: options[0]!.name };
  return { kind: "ambiguous", options: options.map((k) => k.name), line };
}

/** The part of the screen where the tooltip under the cursor is: reading only this is several times quicker. */
export function nearCursor(cursor: { x: number; y: number }, display: { x: number; y: number; w: number; h: number }): { x: number; y: number; w: number; h: number } {
  const w = Math.min(display.w, 1120);
  const h = Math.min(display.h, 960);
  const clamp = (v: number, lo: number, hi: number): number => Math.round(Math.min(Math.max(v, lo), hi));
  return { x: clamp(cursor.x - w / 2, display.x, display.x + display.w - w), y: clamp(cursor.y - h / 2, display.y, display.y + display.h - h), w, h };
}

/** A box around a line, grown for a second, larger look at it. Clamped to the screen. */
export function enlargeAround(line: ScreenLine, screen: { w: number; h: number }): { x: number; y: number; w: number; h: number } {
  const padX = Math.round(line.w * 0.6) + 40;
  const padY = Math.round(line.h * 1.2) + 12;
  const x = Math.max(0, line.x - padX);
  const y = Math.max(0, line.y - padY);
  return { x, y, w: Math.min(screen.w - x, line.w + 2 * padX), h: Math.min(screen.h - y, line.h + 2 * padY) };
}
