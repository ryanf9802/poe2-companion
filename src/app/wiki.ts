import { app } from "electron";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { buildWikiContext, type WikiContext } from "../engine/wiki/context";
import { WikiClient, wikiUserAgent } from "../engine/wiki/fetch";
import { ExchangeRates } from "../engine/exchange";
import { supportNamesFromIndex } from "../engine/gem/supports";
import { WikiLookup } from "../engine/wiki/lookup";
import { WikiSearch } from "../engine/wiki/search";
import type { WikiIndexFile } from "../engine/wiki/types";
import { paths } from "./paths";

// Optional wiki index (data/wiki-index.json, built by `npm run wiki`). Without it everything else still works.

let search: WikiSearch | undefined;
let supports: string[] = [];

export async function loadWikiIndex(): Promise<void> {
  try {
    const data = JSON.parse(await readFile(path.join(paths.dataDir, "wiki-index.json"), "utf8")) as WikiIndexFile;
    if (data.schema !== 1) throw new Error("unsupported wiki index version");
    search = new WikiSearch(data);
    supports = supportNamesFromIndex(data.pages);
    console.log(`Wiki index: ${search.pageCount} pages (${search.meta.latestVersion ? `wiki at ${search.meta.latestVersion}, ` : ""}built ${search.meta.builtAt.slice(0, 10)})`);
  } catch {
    search = undefined;
    supports = [];
    console.log("No wiki index (run `npm run wiki` to build one). Answers won't cite the wiki.");
  }
}

/** Every support gem the wiki index knows, tiers included. Empty without the index. */
export function supportNames(): string[] {
  return supports;
}

export function wikiReady(): boolean {
  return search !== undefined;
}

/** Game version the wiki index reflects (newest version page when it was built), if known. */
export function wikiVersion(): string | undefined {
  return search?.meta.latestVersion;
}

/** Top wiki sections for a question, plus the item's name and base type as weaker hints. */
export function wikiContextFor(question: string, itemTerms: (string | undefined)[] = []): WikiContext | undefined {
  if (!search) return undefined;
  const hits = search.search(question, { extra: itemTerms.filter((t): t is string => !!t), limit: 6 });
  return hits.length ? buildWikiContext(hits) : undefined;
}

let lookup: WikiLookup | undefined;

/** Lookups the model makes while answering. Someone is waiting, so no long retries and a short timeout. */
export function wikiLookup(): WikiLookup {
  lookup ??= new WikiLookup({
    search: (query) => search?.search(query, { limit: 5 }) ?? [],
    page: (title) => search?.page(title),
    client: new WikiClient({
      userAgent: wikiUserAgent(app.getVersion()),
      minIntervalMs: 1000,
      retries: 0,
      fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(8000) }),
    }),
  });
  return lookup;
}

let rates: ExchangeRates | undefined;

/** Live currency rates. Item names are matched through the wiki's item table, which carries the game's own ids. */
export function exchangeRates(): ExchangeRates {
  rates ??= new ExchangeRates({
    userAgent: wikiUserAgent(app.getVersion()),
    findItem: (name) => wikiLookup().itemId(name),
  });
  return rates;
}
