import type { ParsedItem } from "../item/types";

// Weapon sets (#106): a character has two, and only the one in use counts in the sums. The player says which is which in their build line
// ("weapon set one two-handed sword, weapon set two short sword (that I don't care about) and buckler"). Pure.

export interface WeaponSetNote {
  /** 1 or 2. */
  set: 1 | 2;
  /** The player said they don't use it or don't care about it. */
  ignored: boolean;
}

/** Words in the build line that name a kind of weapon or off-hand, most specific first. A piece takes the first kind that fits its item class. */
const KINDS: Array<{ words: RegExp; fits: (item: ParsedItem) => boolean }> = [
  { words: /\b(?:bucklers?)\b/i, fits: (i) => /buckler/i.test(i.itemClass) },
  { words: /\b(?:shields?|targes?)\b/i, fits: (i) => /shield|targe/i.test(i.itemClass) },
  { words: /\b(?:foci|focus|quivers?)\b/i, fits: (i) => /foc|quiver/i.test(i.itemClass) },
  { words: /\b(?:two[- ]?hand(?:ed)?|2[- ]?h(?:and(?:ed)?)?|greatsword)\b/i, fits: (i) => /^Two Hand|Quarterstav|Staves|Bows?$|Crossbows?/i.test(i.itemClass) },
  { words: /\b(?:short sword|one[- ]?hand(?:ed)?|1[- ]?h(?:and(?:ed)?)?)\b/i, fits: (i) => /^One Hand|Wands?$|Sceptres?|Daggers?|Claws?/i.test(i.itemClass) },
];
const GENERIC = /\b(?:sword|axe|mace|spear|wand|staff|bow|dagger|claw|flail|talisman|sceptre)s?\b/i;
const IGNORED = /don'?t care|do not care|doesn'?t matter|don'?t use|do not use|not using|unused|spare|ignore|backup|don'?t need/i;

/** Which weapon set each weapon-slot item is in, by the build line. Items the line doesn't name aren't in the result. */
export function weaponSetsOf(build: string | undefined, items: readonly ParsedItem[]): Map<ParsedItem, WeaponSetNote> {
  const out = new Map<ParsedItem, WeaponSetNote>();
  if (!build) return out;
  const parts = build.split(/weapon[- ]?set\s*(one|two|1|2)\b/i);
  // parts: [before, "one", text, "two", text]
  for (let i = 1; i < parts.length; i += 2) {
    const set: 1 | 2 = /^(one|1)$/i.test(parts[i]!) ? 1 : 2;
    // Comma-separated names and "and": each clause names one piece ("short sword (that I don't care about)", "buckler for parry").
    const clauses = (parts[i + 1] ?? "").split(/,|\band\b/i);
    for (const clause of clauses) {
      const kind = KINDS.find((k) => k.words.test(clause));
      const ignored = IGNORED.test(parts[i + 1] ?? "") && /\(|that i|which i|i don'?t|i do not/i.test(clause);
      const text = clause.replace(/\([^)]*\)/g, " ");
      const pool = items.filter((it) => !out.has(it));
      const hit = kind ? pool.find((it) => kind.fits(it)) : GENERIC.test(text) ? pool.find((it) => /sword|axe|mace|spear|wand|staff|bow|dagger|claw|flail|talisman|sceptre/i.test(it.itemClass + it.baseType)) : undefined;
      if (hit) out.set(hit, { set, ignored: ignored || IGNORED.test(clause) });
    }
    // "(that I don't care about)" can sit in a clause of its own after "and": the whole set is then the one not cared about.
    if (IGNORED.test(parts[i + 1] ?? "")) for (const [item, note] of out) if (note.set === set) out.set(item, { ...note, ignored: true });
  }
  return out;
}
