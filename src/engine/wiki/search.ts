import { isGemPage } from "../data/removed";
import type { WikiIndexFile, WikiPage } from "./types";

// Pure-JS BM25 over wiki sections (decision: no native modules, see docs/decisions/0012-wiki-search.md).
// Title and heading matches count extra, a page whose title appears in the question gets a bonus,
// and version-history sections are ranked a little lower than the page's real text.

const K1 = 1.2;
const B = 0.75;
const TITLE_WEIGHT = 3;
const HEADING_WEIGHT = 2;
const EXTRA_TERM_WEIGHT = 0.4;
const HISTORY_FACTOR = 0.7;
const TITLE_BONUS = 2;
/** A title must be this distinctive (summed idf, as a fraction of the rarest possible term) to be guaranteed a place: "Glory" yes, "Skill" no. */
const NAMED_MIN_FRACTION = 0.45;
const MAX_NAMED = 3;
/** A second section from a page already in the results counts for this much less. */
const SAME_PAGE_FACTOR = 0.75;

const STOPWORDS = new Set(
  "a an the of to in on for and or is are was were be been it its this that these those with as at by from do does did will would can could should how what when why which who if then than so not i me my we you your they them there here into per".split(" "),
);

/** Light stemmer: enough to match plurals and verb endings (moving/moves/move, applies/apply). */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(?:s|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 6 && w.endsWith("ation")) w = `${w.slice(0, -5)}at`; // desecration -> desecrat, as desecrated does
  else if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed") && !w.endsWith("eed")) w = w.slice(0, -2); // "bleed" is not "bleeding" minus a tense
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

/** Lower-cased word tokens, stemmed. Keeps stopwords unless asked (titles need them: "Rise of the Abyssal"). */
export function tokenize(text: string, dropStopwords = true): string[] {
  const words = text.toLowerCase().replace(/['’]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  return (dropStopwords ? words.filter((w) => !STOPWORDS.has(w)) : words).map((w) => NUMERALS[w] ?? stem(w));
}

/**
 * Players write "efficiency 2" for "Efficiency II": gem tiers match either way. Roman numerals become digits,
 * except "i", which stays (it's also the pronoun) and "1" maps to it. Applied after stopwords are dropped.
 */
const NUMERALS: Record<string, string> = { "1": "i", ii: "2", iii: "3", iv: "4", v: "5" };

export interface WikiHit {
  title: string;
  url: string;
  heading: string;
  /** Full text of the matching section (at most about 1200 characters). */
  text: string;
  /** Short excerpt around the best-matching sentences. */
  snippet: string;
  score: number;
  /** The share of the query's weight (idf times term weight) found in this section or its page title: 1 when every term is there. */
  coverage: number;
  /** The page's title is mostly (60% of its weight) made of words of the query. */
  titled: boolean;
  revisionTimestamp: string;
  license: string;
  attribution: string;
  /** Set when the page is about something the game can't give any more (a gem removed in this version): the text then starts with a notice. */
  removed?: string;
}

/** Hits, and the titles of removed pages the search left out because the question didn't name them. */
export type WikiHits = WikiHit[] & { leftOut?: string[] };

/** What a removed page's hit says first, so a model reading it can't take the gem for an option. */
export const removedNotice = (version: string): string => `REMOVED FROM THE GAME: Removed from the game in ${version}, can't be obtained. Say so first, and don't offer it as an option.`;

export interface SearchOptions {
  /** Extra context terms (an item's name and base type). They count for less than the question's own words. */
  extra?: string[];
  limit?: number;
  /** Drop hits scoring below this fraction of the best hit. */
  relativeCutoff?: number;
  /** Most sections to return from one page. */
  perPage?: number;
}

interface Chunk {
  page: number;
  section: number;
  length: number;
  terms: Map<string, number>;
  isLead: boolean;
  isHistory: boolean;
}

/** The "Quest item" page's line on dropping: players report it is false for the current league's quest items, so it is not passed on as a rule. */
const QUEST_DROP_LINE = /They can be dropped on the ground;[^\n]*?(?:obtain it again|again)\./;
const QUEST_DROP_CORRECTION = "[App note: whether a quest item can be dropped isn't known for the current league's quest items; players report some can't be. Don't pass on a drop rule for a particular quest item.]";

export class WikiSearch {
  private readonly chunks: Chunk[] = [];
  private readonly postings = new Map<string, number[]>();
  private readonly titlePostings = new Map<string, number[]>();
  private readonly titleTerms: string[][] = [];
  private avgLength = 1;
  /** Page title (as tokens) -> the version it was removed in, for pages about gems and items the game can't give any more. */
  private readonly removed = new Map<string, string>();
  /** The names of removed gems (as tokens), to leave out of the "Recommended support gems" lists on skill pages. */
  private readonly removedGems = new Set<string>();

  constructor(private readonly data: WikiIndexFile) {
    let total = 0;
    data.pages.forEach((page, p) => {
      const titleTokens = tokenize(page.title);
      const unique = [...new Set(titleTokens)];
      this.titleTerms.push(unique);
      for (const t of unique) {
        const list = this.titlePostings.get(t);
        if (list) list.push(p);
        else this.titlePostings.set(t, [p]);
      }
      page.sections.forEach((section, s) => {
        const terms = new Map<string, number>();
        const add = (tokens: string[], weight: number) => {
          for (const t of tokens) terms.set(t, (terms.get(t) ?? 0) + weight);
        };
        const body = tokenize(section.text);
        add(body, 1);
        add(titleTokens, TITLE_WEIGHT);
        add(tokenize(section.heading), HEADING_WEIGHT);
        const index = this.chunks.length;
        this.chunks.push({
          page: p,
          section: s,
          length: body.length + 1,
          terms,
          isLead: s === 0 || section.heading === "Summary",
          isHistory: /^version history/i.test(section.heading),
        });
        total += body.length + 1;
        for (const term of terms.keys()) {
          const list = this.postings.get(term);
          if (list) list.push(index);
          else this.postings.set(term, [index]);
        }
      });
    });
    this.avgLength = this.chunks.length ? total / this.chunks.length : 1;
  }

  get pageCount(): number {
    return this.data.pages.length;
  }

  get meta(): { builtAt: string; latestVersion?: string; license: { name: string; url: string } } {
    return { builtAt: this.data.builtAt, ...(this.data.latestVersion ? { latestVersion: this.data.latestVersion } : {}), license: this.data.license };
  }

  private idf(term: string): number {
    const df = this.postings.get(term)?.length ?? 0;
    const n = this.chunks.length;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  get pages(): readonly WikiPage[] {
    return this.data.pages;
  }

  /** A page by title, ignoring case. */
  page(title: string): WikiPage | undefined {
    const t = title.trim().toLowerCase();
    return this.data.pages.find((p) => p.title.toLowerCase() === t);
  }

  /**
   * Tell the search which gems, uniques and runes can't be obtained any more (from the game tables): their pages are left out of results
   * unless the question names them, and the ones that are returned say so first. A page that merely shares a gem's title (the debuff
   * "Incision", not the gem) is not touched.
   */
  setRemoved(entries: Array<{ table: string; name: string; version: string }>): void {
    this.removed.clear();
    this.removedGems.clear();
    // A removed gem with no tier in its row name ("Armour Break") is "Armour Break I" on the wiki.
    for (const e of entries) if (e.table === "skills") for (const n of [e.name, `${e.name} I`]) this.removedGems.add(tokenize(n, false).join(" "));
    const gem = new Set(this.data.pages.filter(isGemPage).map((p) => p.title));
    const byTitle = new Map(this.data.pages.map((p) => [tokenize(p.title, false).join(" "), p.title]));
    for (const e of entries) {
      const key = tokenize(e.name, false).join(" ");
      // The wiki page of a tierless row may be its first tier ("Armour Break" is "Armour Break I" there).
      for (const title of [byTitle.get(key), ...(e.table === "skills" ? [byTitle.get(`${key} i`), byTitle.get(`${key} support gem`), byTitle.get(`${key} skill gem`)] : [])]) {
        if (title && (e.table !== "skills" || gem.has(title))) this.removed.set(tokenize(title, false).join(" "), e.version);
      }
    }
  }

  /**
   * A skill page's "Recommended support gems: A, B, C" with the removed gems taken out (the wiki still lists them: Bleed I, Armour Break I).
   * Other text is returned as it is.
   */
  scrubSection(heading: string, text: string): string {
    text = text.replace(QUEST_DROP_LINE, QUEST_DROP_CORRECTION);
    if (!this.removedGems.size || !/recommended support/i.test(heading)) return text;
    return text
      .split("\n")
      .map((line) => {
        const m = /^(\W*Recommended support gems?:\s*)(.+)$/i.exec(line);
        if (!m) return line;
        const kept = m[2]!.split(/,\s*/).filter((n) => !this.removedGems.has(tokenize(n.replace(/[.\s]+$/, ""), false).join(" ")));
        return kept.length ? `${m[1]}${kept.join(", ")}` : `${m[1]}(none that can still be obtained)`;
      })
      .join("\n");
  }

  /** The version a page's subject was removed in, when it was. */
  removedIn(title: string): string | undefined {
    return this.removed.get(tokenize(title, false).join(" "));
  }

  /** Whether the text names the page: every word of its title is there (so "Bleed III" in the question, not "bleed"). */
  namesTitle(title: string, text: string): boolean {
    const words = new Set(tokenize(text, false));
    const want = tokenize(title, false);
    return want.length > 0 && want.every((w) => words.has(w));
  }

  search(question: string, opts: SearchOptions = {}): WikiHits {
    if (!this.removed.size) return this.rank(question, opts);
    const limit = opts.limit ?? 5;
    const kept: WikiHit[] = [];
    const left = new Set<string>();
    for (const h of this.rank(question, { ...opts, limit: limit + 6 })) {
      const version = this.removedIn(h.title);
      if (!version) kept.push(h);
      else if (this.namesTitle(h.title, question)) {
        const notice = removedNotice(version);
        kept.push({ ...h, removed: version, text: `${notice}\n${h.text}`, snippet: `${notice} ${h.snippet}` });
      } else left.add(h.title);
    }
    return Object.assign(kept.slice(0, limit), { leftOut: [...left] });
  }

  private rank(question: string, opts: SearchOptions = {}): WikiHit[] {
    const limit = opts.limit ?? 5;
    const weights = new Map<string, number>();
    for (const t of tokenize(question)) weights.set(t, 1);
    for (const extra of opts.extra ?? []) {
      for (const t of tokenize(extra)) if (!weights.has(t)) weights.set(t, EXTRA_TERM_WEIGHT);
    }
    if (!weights.size) return [];

    const scores = new Map<number, number>();
    for (const [term, weight] of weights) {
      const list = this.postings.get(term);
      if (!list) continue;
      const idf = this.idf(term);
      for (const ci of list) {
        const c = this.chunks[ci]!;
        const tf = c.terms.get(term)!;
        const norm = tf * (K1 + 1) / (tf + K1 * (1 - B + (B * c.length) / this.avgLength));
        scores.set(ci, (scores.get(ci) ?? 0) + weight * idf * norm);
      }
    }

    // Pages whose title is (mostly) in the question get a bonus on their text. "Mostly" is measured in idf,
    // so "desecration" finds "Desecrated modifier" but "armour" doesn't pull in every "Armour ..." page.
    const pageBonus = new Map<number, number>();
    const matched = new Map<number, number>();
    const named: { page: number; total: number }[] = [];
    for (const term of new Set(tokenize(question))) {
      for (const p of this.titlePostings.get(term) ?? []) matched.set(p, (matched.get(p) ?? 0) + this.idf(term));
    }
    for (const [p, m] of matched) {
      const total = this.titleTerms[p]!.reduce((sum, t) => sum + this.idf(t), 0);
      const fraction = m / total;
      if (fraction >= 0.6) pageBonus.set(p, TITLE_BONUS * total * fraction * fraction);
      if (fraction > 0.99 && total >= NAMED_MIN_FRACTION * Math.log(this.chunks.length + 1)) named.push({ page: p, total });
    }
    // "Banner" is covered by "War Banner" when both are named, so it doesn't take a slot of its own.
    const covered = (p: number) => named.some((o) => o.page !== p && this.titleTerms[p]!.every((t) => this.titleTerms[o.page]!.includes(t)) && this.titleTerms[o.page]!.length > this.titleTerms[p]!.length);
    named.splice(0, named.length, ...named.filter((n) => !covered(n.page)).sort((a, b) => b.total - a.total));
    if (pageBonus.size) {
      this.chunks.forEach((c, ci) => {
        const bonus = pageBonus.get(c.page);
        if (bonus) scores.set(ci, (scores.get(ci) ?? 0) + bonus * (c.isLead ? 1 : 0.5));
      });
    }

    const ranked = [...scores.entries()]
      .map(([ci, score]) => ({ ci, score: score * (this.chunks[ci]!.isHistory ? HISTORY_FACTOR : 1) }))
      .sort((a, b) => b.score - a.score);
    if (!ranked.length) return [];

    const best = ranked[0]!.score;
    const cutoff = best * (opts.relativeCutoff ?? 0.35);
    const perPage = opts.perPage ?? 2;
    const used = new Map<number, number>();
    const hits: WikiHit[] = [];
    // Greedy pick with a penalty for repeating a page, so one page can't fill the list with its own sections.
    let pool = ranked.slice(0, 200);
    while (hits.length < limit && pool.length) {
      let pick = 0;
      let pickScore = -1;
      pool.forEach(({ ci, score: raw }, i) => {
        const page = this.chunks[ci]!.page;
        const score = raw * SAME_PAGE_FACTOR ** (used.get(page) ?? 0);
        if (score > pickScore) {
          pick = i;
          pickScore = score;
        }
      });
      const { ci } = pool[pick]!;
      pool = pool.filter((_, i) => i !== pick);
      const score = pickScore;
      const c = this.chunks[ci]!;
      if (score < cutoff) break;
      if ((used.get(c.page) ?? 0) >= perPage) continue;
      used.set(c.page, (used.get(c.page) ?? 0) + 1);
      hits.push(this.toHit(ci, score, weights));
    }

    // A page the question names outright ("Glory", "War Banner") is always represented, even when other
    // pages' text matches more words: a question that combines several things needs each of them.
    const protectedTitles = new Set<string>();
    for (const { page } of named.slice(0, MAX_NAMED)) {
      protectedTitles.add(this.data.pages[page]!.title);
      if (hits.some((h) => h.title === this.data.pages[page]!.title)) continue;
      const top = ranked.find((r) => this.chunks[r.ci]!.page === page);
      if (!top) continue;
      hits.push(this.toHit(top.ci, top.score, weights));
    }
    while (hits.length > limit) {
      let drop = -1;
      hits.forEach((h, i) => {
        if (!protectedTitles.has(h.title) && (drop < 0 || h.score < hits[drop]!.score)) drop = i;
      });
      if (drop < 0) break;
      hits.splice(drop, 1);
    }
    return hits.sort((a, b) => b.score - a.score);
  }

  /**
   * Titles of pages the text names outright (as search() guarantees a place to), most distinctive first. Used to tell a question that
   * names its own subject from one that leans on the conversation.
   */
  named(text: string): string[] {
    const matched = new Map<number, number>();
    for (const term of new Set(tokenize(text))) {
      for (const p of this.titlePostings.get(term) ?? []) matched.set(p, (matched.get(p) ?? 0) + this.idf(term));
    }
    const out: Array<{ title: string; total: number }> = [];
    for (const [p, m] of matched) {
      const total = this.titleTerms[p]!.reduce((sum, t) => sum + this.idf(t), 0);
      if (m / total > 0.99 && total >= NAMED_MIN_FRACTION * Math.log(this.chunks.length + 1)) out.push({ title: this.data.pages[p]!.title, total });
    }
    return out.sort((a, b) => b.total - a.total).map((o) => o.title);
  }

  private toHit(ci: number, score: number, weights: Map<string, number>): WikiHit {
    const c = this.chunks[ci]!;
    const page = this.data.pages[c.page]!;
    const section = page.sections[c.section]!;
    let found = 0;
    let all = 0;
    let titleFound = 0;
    let titleAll = 0;
    const queryTitleTerms = this.titleTerms[c.page]!;
    for (const t of queryTitleTerms) {
      const w = this.idf(t);
      titleAll += w;
      if (weights.has(t)) titleFound += w;
    }
    for (const [term, weight] of weights) {
      const w = weight * this.idf(term);
      all += w;
      if (c.terms.has(term)) found += w;
    }
    const text = this.scrubSection(section.heading, section.text);
    return {
      title: page.title,
      url: page.url,
      heading: section.heading,
      text,
      snippet: makeSnippet(text, new Set(weights.keys())),
      score: Math.round(score * 100) / 100,
      titled: titleAll > 0 && titleFound / titleAll >= 0.6,
      coverage: all ? Math.round((found / all) * 100) / 100 : 0,
      revisionTimestamp: page.revisionTimestamp,
      license: page.license,
      attribution: page.attribution,
    };
  }
}

/** About 300 characters starting at the sentence that mentions the most query terms. */
export function makeSnippet(text: string, terms: Set<string>, max = 300): string {
  if (text.length <= max) return text;
  const sentences = text.match(/[^.!?\n]+(?:[.!?]+(?=\s|$)|\n|$)/g) ?? [text];
  let bestIndex = 0;
  let bestScore = -1;
  sentences.forEach((s, i) => {
    const score = new Set(tokenize(s).filter((t) => terms.has(t))).size;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  });
  let out = sentences.slice(bestIndex).join("").trim();
  if (out.length > max) out = `${out.slice(0, max).replace(/\s+\S*$/, "")}…`;
  return out;
}
