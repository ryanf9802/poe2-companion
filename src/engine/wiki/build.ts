import { wikitextToSections } from "./clean";
import type { WikiClient } from "./fetch";
import { attributionFor, pageUrl, WIKI_BASE, WIKI_LICENSE, type WikiIndexFile, type WikiPage } from "./types";

export interface ScopeCategory {
  category: string;
  /** How many levels of subcategories to include (0 = just this category). */
  depth: number;
}

/** What goes in the index: mechanics and keyword pages, plus skill gems, support gems and core item pages. */
export const SCOPE: ScopeCategory[] = [
  // Mechanics and terminology
  { category: "Game mechanics", depth: 0 },
  { category: "Combat mechanics", depth: 0 },
  { category: "Item mechanics", depth: 0 },
  { category: "Keywords", depth: 1 },
  { category: "Terminology", depth: 0 },
  { category: "Resources", depth: 0 },
  { category: "Ailments", depth: 0 },
  { category: "Buffs", depth: 0 },
  { category: "Debuffs", depth: 0 },
  { category: "Damage", depth: 1 },
  { category: "Guides", depth: 0 },
  { category: "Interface", depth: 0 },
  { category: "Defences", depth: 0 },
  { category: "Crafting", depth: 0 },
  { category: "Skills", depth: 0 },
  { category: "Flasks", depth: 0 },
  { category: "Charms", depth: 0 },
  { category: "Abyss", depth: 0 },
  // Items
  { category: "Item classes", depth: 0 },
  { category: "Currency items", depth: 0 },
  { category: "Omens", depth: 0 },
  { category: "Soul cores", depth: 0 },
  // Gems (the individual skill and support gems come from GEM_QUERY, which is far fewer requests than walking subcategories)
  { category: "Gems", depth: 0 },
  { category: "Uncut gems", depth: 0 },
  { category: "Spirit gems", depth: 0 },
];

/** Core pages that aren't in a category we include (rune pages are otherwise only item stat tables). */
export const EXTRA_TITLES = ["Rune"];

/** Every skill, support and meta gem page, via the wiki's Cargo database. */
export const GEM_QUERY = 'class_id IN ("Active Skill Gem","Support Skill Gem","Meta Skill Gem")';

export interface BuildStats {
  listed: number;
  fetched: number;
  reused: number;
  removed: number;
  skipped: number;
}

export interface BuildOptions {
  scope?: ScopeCategory[];
  /** Cargo `where` conditions on the items table whose pages are included. Defaults to all gems. */
  cargoWhere?: string[];
  /** Extra titles to include regardless of category. Defaults to EXTRA_TITLES. */
  extraTitles?: string[];
  /** Re-fetch every page even if its revision timestamp hasn't changed. */
  full?: boolean;
  log?: (message: string) => void;
  now?: () => Date;
}

/** A stored page from raw wikitext, or undefined for redirects and pages with no readable text. */
export function makePage(title: string, revisionTimestamp: string, wikitext: string): WikiPage | undefined {
  const sections = wikitextToSections(wikitext);
  if (!sections.length) return undefined;
  return {
    title,
    url: pageUrl(title),
    revisionTimestamp,
    license: WIKI_LICENSE.name,
    attribution: attributionFor(title),
    sections,
  };
}

/** Titles that look like pages in scope but aren't content (user pages, sandboxes, templates). */
function wanted(title: string): boolean {
  return !/^(User|Template|Module|Category|File|Help|Talk|Project|MediaWiki):/i.test(title) && !/sandbox/i.test(title);
}

/**
 * Build (or incrementally update) the wiki index. Pages whose last-revision timestamp matches the
 * previous index are reused; only new and edited pages are downloaded.
 */
export async function buildWikiIndex(
  client: WikiClient,
  previous: WikiIndexFile | undefined,
  opts: BuildOptions = {},
): Promise<{ index: WikiIndexFile; stats: BuildStats }> {
  const log = opts.log ?? (() => undefined);
  const titles = new Set<string>(opts.extraTitles ?? EXTRA_TITLES);
  for (const { category, depth } of opts.scope ?? SCOPE) {
    const found = await client.categoryMembers(category, depth);
    log(`  ${category}: ${found.length} pages`);
    for (const t of found) titles.add(t);
  }
  for (const where of opts.cargoWhere ?? [GEM_QUERY]) {
    const found = await client.cargoPages(where);
    log(`  ${where}: ${found.length} pages`);
    for (const t of found) titles.add(t);
  }
  const list = [...titles].filter(wanted).sort();
  log(`${list.length} pages in scope.`);

  const old = new Map((previous?.pages ?? []).map((p) => [p.title, p]));
  let toFetch = list;
  const reused: WikiPage[] = [];
  if (old.size && !opts.full) {
    const stamps = await client.revisionTimestamps(list.filter((t) => old.has(t)));
    toFetch = list.filter((t) => {
      const prev = old.get(t);
      if (prev && stamps.get(t) === prev.revisionTimestamp) {
        reused.push(prev);
        return false;
      }
      return true;
    });
    log(`${reused.length} unchanged, ${toFetch.length} new or edited.`);
  }

  const fetched = await client.pageContents(toFetch, (done) => log(`  downloaded ${done}/${toFetch.length}`));
  let skipped = 0;
  const fresh: WikiPage[] = [];
  for (const f of fetched) {
    const page = makePage(f.title, f.timestamp, f.content);
    if (page) fresh.push(page);
    else skipped++;
  }

  const pages = [...reused, ...fresh].sort((a, b) => a.title.localeCompare(b.title));
  const kept = new Set(pages.map((p) => p.title));
  const removed = [...old.keys()].filter((t) => !kept.has(t) && !list.includes(t)).length;
  const latestVersion = await client.latestVersion().catch(() => previous?.latestVersion);
  const index: WikiIndexFile = {
    schema: 1,
    builtAt: (opts.now?.() ?? new Date()).toISOString(),
    source: WIKI_BASE,
    ...(latestVersion ? { latestVersion } : {}),
    license: WIKI_LICENSE,
    pages,
  };
  return { index, stats: { listed: list.length, fetched: fetched.length, reused: reused.length, removed, skipped } };
}
