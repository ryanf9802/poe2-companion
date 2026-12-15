import { compareVersions } from "../wiki/fetch";
import { stem, tokenize } from "../wiki/search";
import { parseGameVersion } from "../version";
import type { PatchNotesFile, PatchNotesVersion } from "./types";

// Search over the official patch notes (decision 0024): BM25 over single entries, with exact name matching
// (tiers, apostrophes, plurals) for "what changed about X", a per-version summary, and the entries that
// correct an old wiki page. Kept apart from the wiki index so 270 KB of notes can't drown other results.

const K1 = 1.2;
const B = 0.75;
const SECTION_WEIGHT = 2;
/** An entry containing the whole query as a phrase counts this much more. */
const PHRASE_BONUS = 2;
/** Bug-fix entries rank lower unless the question is about bugs. */
const FIX_FACTOR = 0.5;
const GOOD_FRACTION = 0.55;
/** A name mentioned in more entries than this isn't "about" any of them unless the entry opens with it. */
const MAX_MENTIONS = 15;
const MAX_MENTION_ENTRY = 320;
const EARLY_TOKENS = 10;

/** Words that say "tell me about changes" and nothing about what changed. Stemmed, as tokenize() leaves them. */
const FLUFF = new Set(
  "nerf buff change patch note version still work anymore recent latest happen ever tell show get got game poe2 path exile mean thing".split(" ").map((w) => stem(w)),
);
const STOP = new Set(
  "a an the of to in on for and or is are was were be been being it its this that these those with as at by from do does did will would can could should how what when why which who if then than so not me my we you your they them their there here into per has have had get gets any where go going".split(" "),
);
const FIX_WORDS = /\b(bug|bugs|fix|fixed|fixes|crash|crashes|crashing)\b/i;

export interface NoteEntry {
  version: string;
  /** YYYY-MM-DD: the hotfix's own date, else the patch's. */
  date?: string;
  section: string;
  text: string;
  /** A bug fix, or a crash fix. */
  fix: boolean;
}

export interface NoteHit extends NoteEntry {
  score: number;
  /** The entry holds the whole query as a phrase. Only meaningful when the query has two words or more. */
  phrase: boolean;
}

export interface NoteFilter {
  /** Only these versions: from and to are inclusive, "1.0.0" or "0.5.5h". */
  from?: string;
  to?: string;
  /** One version, or a series ("0.5" is every 0.5.x). */
  version?: string;
}

interface Doc extends NoteEntry {
  /** When the entry was public: the hotfix's date, else the notes' publication, else the release. A wiki page edited after this describes the change. */
  pub?: string;
  tokens: string[];
  terms: Map<string, number>;
  length: number;
  /** The tokens before the first colon: the thing the entry is about, when it reads "Name: what changed". */
  lead: string[];
}

/** Version numbers typed into a question or query. */
const VERSION_RE = /\b(\d+\.\d+\.\d+[a-z]?)\b/g;

/** Query words without the filler, in order, for phrase matching. "i" survives as a tier ("Efficiency I") only at the end of the phrase. */
export function phraseTokens(text: string, keepNumerals = false): string[] {
  const words = text.replace(VERSION_RE, " ").toLowerCase().replace(/['’]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  const out: string[] = [];
  words.forEach((w, i) => {
    const token = tokenize(w, false)[0]!;
    // "i" is a tier ("Efficiency I") only at the end of a name; elsewhere it is the pronoun.
    if (w === "i") {
      if (!keepNumerals && i === words.length - 1 && out.length && out.at(-1) !== "i") out.push(token);
      return;
    }
    if (STOP.has(w) || FLUFF.has(token)) return;
    out.push(token);
  });
  return out;
}

function containsPhrase(tokens: readonly string[], phrase: readonly string[]): boolean {
  if (!phrase.length || phrase.length > tokens.length) return false;
  outer: for (let i = 0; i <= tokens.length - phrase.length; i++) {
    for (let j = 0; j < phrase.length; j++) if (tokens[i + j] !== phrase[j]) continue outer;
    return true;
  }
  return false;
}

const leadOf = (text: string): string[] => {
  const first = text.split("\n")[0]!;
  const colon = first.indexOf(":");
  return colon > 0 && colon <= 70 ? tokenize(first.slice(0, colon), false) : [];
};

/** Exact version, or a series prefix like "0.5" (every 0.5.x). */
function versionMatches(version: string, wanted: string): boolean {
  return version === wanted || (/^\d+\.\d+$/.test(wanted) && version.startsWith(`${wanted}.`));
}

export class PatchNotes {
  private readonly docs: Doc[] = [];
  private readonly postings = new Map<string, number[]>();
  private avg = 1;
  readonly versions: readonly PatchNotesVersion[];

  constructor(private readonly file: PatchNotesFile) {
    this.versions = [...file.versions].sort((a, b) => compareVersions(a.version, b.version));
    let total = 0;
    for (const v of this.versions) {
      for (const section of v.sections) {
        const fix = /bug fix/i.test(section.path);
        const sectionTokens = tokenize(section.path);
        for (const text of section.entries) {
          const tokens = tokenize(text, false);
          const terms = new Map<string, number>();
          for (const t of tokenize(text)) terms.set(t, (terms.get(t) ?? 0) + 1);
          for (const t of sectionTokens) terms.set(t, (terms.get(t) ?? 0) + SECTION_WEIGHT);
          const date = section.date ?? v.date;
          const pub = section.date ?? v.published ?? v.date;
          const isFix = fix || /^(fixed|fixes)\b/i.test(text);
          const doc: Doc = { version: v.version, ...(date ? { date } : {}), ...(pub ? { pub } : {}), section: section.path, text, fix: isFix, tokens, terms, length: tokens.length + 1, lead: leadOf(text) };
          const index = this.docs.length;
          this.docs.push(doc);
          total += doc.length;
          for (const term of terms.keys()) {
            const list = this.postings.get(term);
            if (list) list.push(index);
            else this.postings.set(term, [index]);
          }
        }
      }
    }
    this.avg = this.docs.length ? total / this.docs.length : 1;
  }

  get entryCount(): number {
    return this.docs.length;
  }

  get builtAt(): string {
    return this.file.builtAt;
  }

  get data(): PatchNotesFile {
    return this.file;
  }

  version(version: string): PatchNotesVersion | undefined {
    return this.versions.find((v) => v.version === version);
  }

  /** The newest version page we hold. */
  get latest(): PatchNotesVersion | undefined {
    return this.versions.at(-1);
  }

  /** When a version's notes became public (release date unless the notes came earlier). */
  publishedOf(version: string): string | undefined {
    const v = this.version(version);
    return v?.published ?? v?.date;
  }

  private idf(term: string): number {
    const df = this.postings.get(term)?.length ?? 0;
    return Math.log(1 + (this.docs.length - df + 0.5) / (df + 0.5));
  }

  private inRange(d: Doc, f: NoteFilter): boolean {
    if (f.version && !versionMatches(d.version, f.version)) return false;
    if (f.from && compareVersions(d.version, f.from) < 0) return false;
    if (f.to && compareVersions(d.version, f.to) > 0) return false;
    return true;
  }

  /** Newest first, the entry order inside a version kept. */
  private newestFirst<T extends NoteEntry>(items: T[]): T[] {
    return [...items].sort((a, b) => compareVersions(b.version, a.version));
  }

  /**
   * Keyword search. The best matches by BM25, in newest-first order. An entry that holds the whole query as a phrase
   * ("Efficiency II", "Gas Arrow") counts double, so a tier or a name isn't answered with its neighbours.
   */
  search(query: string, filter: NoteFilter = {}, limit = 10): NoteHit[] {
    const mentioned = [...query.matchAll(VERSION_RE)].map((m) => m[1]!);
    const effective: NoteFilter = { ...filter };
    if (!effective.version && !effective.from && !effective.to && mentioned.length === 1 && this.version(mentioned[0]!)) effective.version = mentioned[0];
    const weights = new Map<string, number>();
    for (const t of phraseTokens(query, true)) weights.set(t, 1);
    if (!weights.size) return [];
    const phrase = phraseTokens(query);
    const aboutFixes = FIX_WORDS.test(query);

    const scores = new Map<number, number>();
    const matched = new Map<number, number>();
    for (const [term] of weights) {
      const list = this.postings.get(term);
      if (!list) continue;
      const idf = this.idf(term);
      for (const di of list) {
        const d = this.docs[di]!;
        if (!this.inRange(d, effective)) continue;
        const tf = d.terms.get(term)!;
        matched.set(di, (matched.get(di) ?? 0) + 1);
        scores.set(di, (scores.get(di) ?? 0) + (idf * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * d.length) / this.avg)));
      }
    }
    const ranked = [...scores.entries()]
      .map(([di, raw]) => {
        const d = this.docs[di]!;
        // An entry with every word of the query beats one with a single rare word.
        let score = raw * (weights.size > 1 ? ((matched.get(di) ?? 1) / weights.size) ** 2 : 1);
        if (phrase.length >= 2 && containsPhrase(d.tokens, phrase)) score *= PHRASE_BONUS;
        if (d.fix && !aboutFixes) score *= FIX_FACTOR;
        return { d, score, phrase: phrase.length >= 2 && containsPhrase(d.tokens, phrase) };
      })
      .sort((a, b) => b.score - a.score);
    if (!ranked.length) return [];
    const cutoff = ranked[0]!.score * GOOD_FRACTION;
    const good = ranked.filter((r) => r.score >= cutoff).slice(0, limit);
    return this.newestFirst(good.map((r): NoteHit => ({ ...toEntry(r.d), score: Math.round(r.score * 100) / 100, phrase: r.phrase })));
  }

  /**
   * Everything that changed about a named thing, oldest to newest. The whole name must appear as words, so
   * "Efficiency II" isn't "Efficiency I", an apostrophe or a plural doesn't matter, and "Ice Shot" isn't "Ice Shotgun".
   */
  history(name: string, filter: NoteFilter = {}): NoteEntry[] {
    const phrase = phraseTokens(name);
    if (!phrase.length) return [];
    return this.docs.filter((d) => this.inRange(d, filter) && containsPhrase(d.tokens, phrase)).map(toEntry);
  }

  /** Counts by section for one version or series, in the order the page lists them. */
  summary(version: string): { version: PatchNotesVersion; groups: { section: string; count: number; sub: { section: string; count: number }[] }[] }[] {
    return this.versions
      .filter((v) => versionMatches(v.version, version))
      .map((v) => {
        const groups: { section: string; count: number; sub: Map<string, number> }[] = [];
        for (const s of v.sections) {
          const parts = s.path.split(" > ");
          const top = parts[0] === "Hotfixes" && parts[1] ? `Hotfixes > ${parts[1]}` : parts[0] || "(unsectioned)";
          let g = groups.find((x) => x.section === top);
          if (!g) groups.push((g = { section: top, count: 0, sub: new Map() }));
          g.count += s.entries.length;
          const rest = parts.slice(top.includes(">") ? 2 : 1).join(" > ");
          if (rest) g.sub.set(rest, (g.sub.get(rest) ?? 0) + s.entries.length);
        }
        return { version: v, groups: groups.map((g) => ({ section: g.section, count: g.count, sub: [...g.sub].map(([section, count]) => ({ section, count })) })) };
      });
  }

  /** The entries of one section (a substring of its heading path, ignoring case) of a version or series. */
  section(version: string, section: string): NoteEntry[] {
    const wanted = section.toLowerCase();
    return this.docs.filter((d) => versionMatches(d.version, version) && d.section.toLowerCase().includes(wanted)).map(toEntry);
  }

  /**
   * Entries made public after `since` that are about `title`, for putting next to a wiki page last edited before then (decision 0024).
   * Careful with common words: an entry counts when it opens with the name ("Gas Arrow: ...") or sits in a section named after it, or when
   * the name is rare enough in the notes that a mention means something. "Spirit" or "Armour" alone match only the first two.
   */
  about(title: string, o: { since: string; limit?: number }): NoteEntry[] {
    const name = tokenize(title.replace(/\s*\([^)]*\)\s*$/, ""), false);
    if (!name.length || name.join("").length < 4) return [];
    let mentions = 0;
    const found: { d: Doc; lead: boolean }[] = [];
    for (const d of this.docs) {
      if (d.fix) continue;
      const section = tokenize(d.section.split(" > ").at(-1) ?? "", false);
      const inSection = section.length === name.length && name.every((t, i) => section[i] === t);
      const mentioned = containsPhrase(d.tokens, name);
      if (mentioned) mentions++;
      if ((!mentioned && !inSection) || !d.pub || d.pub <= o.since) continue;
      const leads = d.lead.length >= name.length && name.every((t, i) => d.lead[i] === t) && d.lead.slice(name.length).every((t) => /^(i|[2-9])$/.test(t));
      found.push({ d, lead: leads || inSection });
    }
    const rare = mentions <= MAX_MENTIONS && (name.length > 1 || name[0]!.length >= 5);
    // A passing mention (late in a long entry, a skill in a list of fifty) isn't about the page: the name has to be near the start.
    // The word itself, not a stem cousin ("Unleash" is not "Unleashed").
    const words = title.replace(/\s*\([^)]*\)\s*$/, "").replace(/['’]/g, "").trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\    const picked = found.filter((x) => x.lead || (rare && x.d.text.length <= MAX_MENTION_ENTRY && containsPhrase(x.d.tokens.slice(0, EARLY_TOKENS + name.length), name)));"));
    const literal = new RegExp(`\\b${words.join("[^a-z0-9]+")}(?:e?s)?\\b`, "i");
    const picked = found.filter((x) => x.lead || (rare && x.d.text.length <= MAX_MENTION_ENTRY && containsPhrase(x.d.tokens.slice(0, EARLY_TOKENS + name.length), name) && literal.test(x.d.text.replace(/['’]/g, ""))));
    picked.sort((a, b) => Number(b.lead) - Number(a.lead) || compareVersions(b.d.version, a.d.version));
    return this.newestFirst(picked.slice(0, o.limit ?? 3).map((x) => x.d)).map(toEntry);
  }

  /**
   * What the model must know about the notes' coverage of the player's version, or undefined when their exact version is covered.
   * A hotfix page can lag the game, and "no notes" must not read as "no changes".
   */
  statusFor(gameVersion: string | undefined): string | undefined {
    const game = parseGameVersion(gameVersion);
    if (!game) return undefined;
    const exact = `${game.major}.${game.minor}.${game.patch}${game.hotfix ?? ""}`;
    if (this.version(exact)) return undefined;
    const major = this.version(`${game.major}.${game.minor}.${game.patch}`);
    const newest = this.latest;
    const hotfixes = major?.sections.filter((s) => /^Hotfixes > Hotfix \d+$/.test(s.path)) ?? [];
    const lastHotfix = hotfixes.map((s) => s.date).filter((d): d is string => !!d).sort().at(-1);
    if (major && game.hotfix) {
      return `No patch notes for the player's version ${exact} are available yet (the wiki has no page for it). The notes for ${major.version} (released ${major.date ?? "date unknown"}) list ${hotfixes.length} hotfix${hotfixes.length === 1 ? "" : "es"}${lastHotfix ? `, the last on ${lastHotfix}` : ""}. What ${exact} itself changed is not known.`;
    }
    if (!major) {
      return `No patch notes for the player's version ${exact} are available yet. The newest notes are for ${newest?.version ?? "nothing"}${newest?.date ? ` (${newest.date})` : ""}. What ${exact} changed is not known.`;
    }
    return undefined;
  }
}

const toEntry = ({ version, date, section, text, fix }: NoteEntry): NoteEntry => ({ version, ...(date ? { date } : {}), section, text, fix });
