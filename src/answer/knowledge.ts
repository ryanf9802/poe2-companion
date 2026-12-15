import { readFile } from "node:fs/promises";
import path from "node:path";
import { ExchangeRates } from "../engine/exchange";
import { buildWikiContext, type WikiContext } from "../engine/wiki/context";
import { WikiClient, wikiUserAgent } from "../engine/wiki/fetch";
import { WikiLookup } from "../engine/wiki/lookup";
import { WikiSearch, type WikiHit } from "../engine/wiki/search";
import { currentPatch, patchOf, type PatchInfo } from "./patch";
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
export function wikiContextFor(search: WikiSearch | undefined, question: string, terms: (string | undefined)[] = [], annotate?: (hit: WikiHit) => string | undefined): WikiContext | undefined {
  if (!search) return undefined;
  const hits = search.search(question, { extra: terms.filter((t): t is string => !!t), limit: 6 });
  return hits.length ? buildWikiContext(hits, undefined, annotate) : undefined;
}

export interface Lookups {
  wiki: WikiLookup;
  rates: ExchangeRates;
  /** The player's major patch and its release date, from the wiki's versions table. Kept after the first answer; a failure is not retried for a few minutes. */
  patch: (gameVersion: string | undefined) => Promise<PatchInfo | undefined>;
}

/** Longest a question waits for the patch date. Without it the answer just can't date its sources. */
const PATCH_WAIT_MS = 3000;
const PATCH_RETRY_MS = 10 * 60_000;

/** Lookups the model makes while answering. Someone is waiting, so no long retries and a short timeout. */
export function createLookups(search: WikiSearch | undefined, appVersion: string): Lookups {
  const userAgent = wikiUserAgent(appVersion);
  const client = new WikiClient({
    userAgent,
    minIntervalMs: 1000,
    retries: 0,
    fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(8000) }),
  });
  const wiki = new WikiLookup({
    search: (query) => search?.search(query, { limit: 5 }) ?? [],
    page: (title) => search?.page(title),
    client,
  });
  // Item names are matched through the wiki's item table, which carries the game's own ids.
  const rates = new ExchangeRates({ userAgent, findItem: (name) => wiki.itemId(name) });
  const patches = new Map<string, { info?: PatchInfo; failedAt?: number }>();
  const patch = async (gameVersion: string | undefined): Promise<PatchInfo | undefined> => {
    const key = patchOf(gameVersion);
    if (!key) return undefined;
    const kept = patches.get(key);
    if (kept?.info?.date || (kept?.failedAt !== undefined && Date.now() - kept.failedAt < PATCH_RETRY_MS)) return kept.info ?? { version: key };
    const found = await Promise.race([currentPatch(client, gameVersion), new Promise<undefined>((resolve) => setTimeout(resolve, PATCH_WAIT_MS))]);
    patches.set(key, found?.date ? { info: found } : { failedAt: Date.now() });
    return found ?? { version: key };
  };
  return { wiki, rates, patch };
}
