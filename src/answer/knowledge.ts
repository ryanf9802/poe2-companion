import { isRelevant } from "./followUp";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { TABLE_SCHEMA, type GameTablesFile } from "../engine/data/tables";
import { applyRemovals } from "../engine/data/removed";
import { applyGemLevels } from "../engine/data/gemLevels";
import { applyUncutGems } from "../engine/data/uncutGems";
import { applyWikiItems, WIKI_ITEMS_FILE, type WikiItemsFile } from "../engine/wiki/items";
import { extrasFromGameData } from "../engine/data/sources";
import type { GameData } from "../engine/data/types";
import { PATCH_NOTES_FILE, type PatchNotesFile } from "../engine/patchnotes/types";
import { GameTables, type GameContext } from "../engine/data/tablesQuery";
import { ExchangeRates } from "../engine/exchange";
import { buildWikiContext, type WikiContext } from "../engine/wiki/context";
import { WikiClient, wikiUserAgent } from "../engine/wiki/fetch";
import { WikiLookup } from "../engine/wiki/lookup";
import { WikiSearch, type WikiHit } from "../engine/wiki/search";
import { currentPatch, patchFromNotes, patchOf, type PatchInfo } from "./patch";
import type { PatchNotes } from "../engine/patchnotes/notes";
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
export function wikiContextFor(
  search: WikiSearch | undefined,
  question: string,
  terms: (string | undefined)[] = [],
  annotate?: (hit: WikiHit) => string | undefined,
  followUp = false,
): WikiContext | undefined {
  if (!search) return undefined;
  // Sections that barely match aren't attached at all (#98): nothing is better than noise.
  const hits = search.search(question, { extra: terms.filter((t): t is string => !!t), limit: 6 }).filter((h) => isRelevant(h, question, followUp));
  return hits.length ? buildWikiContext(hits, undefined, annotate) : undefined;
}

export const GAME_TABLES_FILE = "game-tables.json";

/** Read data/game-tables.json (built by `npm run data`). Undefined when it's missing, unreadable or from another schema: the app then answers from the wiki alone. */
export async function loadGameTables(dataDir: string): Promise<GameTables | undefined> {
  try {
    const file = JSON.parse(await readFile(path.join(dataDir, GAME_TABLES_FILE), "utf8")) as GameTablesFile;
    if (file.schema !== TABLE_SCHEMA || !file.tables) throw new Error("unsupported game tables version");
    // What can't be obtained any more is worked out here, from the patch notes and the wiki's version histories as they are now: the notes
    // gain a version after every patch, and the tables are only rebuilt when the game's export changes (decision 0022).
    const read = async <T>(name: string): Promise<T | undefined> => JSON.parse(await readFile(path.join(dataDir, name), "utf8")) as T;
    const notes = await read<PatchNotesFile>(PATCH_NOTES_FILE).catch(() => undefined);
    const wiki = await read<WikiIndexFile>(WIKI_INDEX_FILE).catch(() => undefined);
    applyRemovals(file, notes, wiki?.schema === 1 ? wiki : undefined);
    // The character level of a gem tier is only on the wiki, so it is filled here too.
    applyGemLevels(file, wiki?.schema === 1 ? wiki : undefined);
    applyUncutGems(file, wiki?.schema === 1 ? wiki : undefined);
    // Items of Path of Exile 1 that the game files still carry are dropped, and removed ones marked (src/engine/wiki/items.ts); without the file nothing is.
    const wikiItems = await read<WikiItemsFile>(WIKI_ITEMS_FILE).catch(() => undefined);
    file.tables.items = applyWikiItems(file.tables.items ?? [], wikiItems, wiki?.pages.map((p) => p.title)).rows;
    // Item data (weapon implicits, random modifiers) lets the lookup of an ailment say where it can still come from.
    const items = await read<GameData>("game-data.json").catch(() => undefined);
    return new GameTables(file, items?.bases && items.mods && items.implicits ? extrasFromGameData(items) : undefined);
  } catch {
    return undefined;
  }
}

/** Game data entries whose names appear in the question, for the first message. Undefined when the tables are missing or nothing matches. */
export function gameDataContextFor(tables: GameTables | undefined, question: string, prior: string[] = [], itemTexts: string[] = []): GameContext | undefined {
  return tables?.contextFor(question, { prior, itemTexts });
}

export interface Lookups {
  wiki: WikiLookup;
  rates: ExchangeRates;
  /** The player's major patch and its release date, from the patch notes, else the wiki's versions table. Kept after the first answer; a failure is not retried for a few minutes. */
  patch: (gameVersion: string | undefined) => Promise<PatchInfo | undefined>;
}

/** Longest a question waits for the patch date. Without it the answer just can't date its sources. */
const PATCH_WAIT_MS = 3000;
const PATCH_RETRY_MS = 10 * 60_000;

/** Lookups the model makes while answering. Someone is waiting, so no long retries and a short timeout. */
export function createLookups(search: WikiSearch | undefined, appVersion: string, notes?: () => PatchNotes | undefined): Lookups {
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
    removedIn: (title) => search?.removedIn(title),
    scrub: (heading, text) => search?.scrubSection(heading, text) ?? text,
    namesTitle: (title, text) => search?.namesTitle(title, text) ?? false,
    client,
  });
  // Item names are matched through the wiki's item table, which carries the game's own ids.
  const rates = new ExchangeRates({ userAgent, findItem: (name) => wiki.itemId(name), namesOf: (ids) => wiki.itemNames(ids) });
  const patches = new Map<string, { info?: PatchInfo; failedAt?: number }>();
  const patch = async (gameVersion: string | undefined): Promise<PatchInfo | undefined> => {
    const key = patchOf(gameVersion);
    if (!key) return undefined;
    // The patch notes first: no request, and they may arrive (or be updated) after the app started.
    const fromNotes = patchFromNotes(notes?.(), gameVersion);
    if (fromNotes) return fromNotes;
    const kept = patches.get(key);
    if (kept?.info?.date || (kept?.failedAt !== undefined && Date.now() - kept.failedAt < PATCH_RETRY_MS)) return kept.info ?? { version: key };
    const found = await Promise.race([currentPatch(client, gameVersion, notes?.()), new Promise<undefined>((resolve) => setTimeout(resolve, PATCH_WAIT_MS))]);
    patches.set(key, found?.date ? { info: found } : { failedAt: Date.now() });
    return found ?? { version: key };
  };
  return { wiki, rates, patch };
}
