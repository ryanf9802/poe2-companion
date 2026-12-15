import { readFile } from "node:fs/promises";
import path from "node:path";
import { ExchangeRates } from "../engine/exchange";
import { buildWikiContext, type WikiContext } from "../engine/wiki/context";
import { WikiClient, wikiUserAgent } from "../engine/wiki/fetch";
import { WikiLookup } from "../engine/wiki/lookup";
import { WikiSearch } from "../engine/wiki/search";
import type { WikiIndexFile } from "../engine/wiki/types";

// The wiki index and the lookups the model makes while answering, built the same way for the app and the eval runner.

export const WIKI_INDEX_FILE = "wiki-index.json";

/** Read data/wiki-index.json (built by `npm run wiki`). Undefined when it's missing or the wrong version. */
export async function loadWikiSearch(dataDir: string): Promise<WikiSearch | undefined> {
  try {
    const data = JSON.parse(await readFile(path.join(dataDir, WIKI_INDEX_FILE), "utf8")) as WikiIndexFile;
    if (data.schema !== 1) throw new Error("unsupported wiki index version");
    return new WikiSearch(data);
  } catch {
    return undefined;
  }
}

/** Top wiki sections for a question, plus the item's name and base type as weaker hints. */
export function wikiContextFor(search: WikiSearch | undefined, question: string, terms: (string | undefined)[] = []): WikiContext | undefined {
  if (!search) return undefined;
  const hits = search.search(question, { extra: terms.filter((t): t is string => !!t), limit: 6 });
  return hits.length ? buildWikiContext(hits) : undefined;
}

export interface Lookups {
  wiki: WikiLookup;
  rates: ExchangeRates;
}

/** Lookups the model makes while answering. Someone is waiting, so no long retries and a short timeout. */
export function createLookups(search: WikiSearch | undefined, appVersion: string): Lookups {
  const userAgent = wikiUserAgent(appVersion);
  const wiki = new WikiLookup({
    search: (query) => search?.search(query, { limit: 5 }) ?? [],
    page: (title) => search?.page(title),
    client: new WikiClient({
      userAgent,
      minIntervalMs: 1000,
      retries: 0,
      fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(8000) }),
    }),
  });
  // Item names are matched through the wiki's item table, which carries the game's own ids.
  const rates = new ExchangeRates({ userAgent, findItem: (name) => wiki.itemId(name) });
  return { wiki, rates };
}
