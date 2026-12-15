import { app } from "electron";
import { createLookups, loadWikiSearch, wikiContextFor as contextFor, type Lookups } from "../answer/knowledge";
import type { WikiContext } from "../engine/wiki/context";
import type { WikiHit, WikiSearch } from "../engine/wiki/search";
import { mergeSupportNames, supportNamesFromIndex } from "../engine/gem/supports";
import { paths } from "./paths";

// Optional wiki index (data/wiki-index.json, built by `npm run wiki`). Without it everything else still works.

let search: WikiSearch | undefined;
let lookups: Lookups | undefined;
let supports: string[] = [];
let dataSupports: string[] | undefined;

export async function loadWikiIndex(): Promise<void> {
  search = await loadWikiSearch(paths.dataDir);
  lookups = undefined;
  supports = search ? supportNamesFromIndex(search.pages) : [];
  if (search) console.log(`Wiki index: ${search.pageCount} pages (${search.meta.latestVersion ? `wiki at ${search.meta.latestVersion}, ` : ""}built ${search.meta.builtAt.slice(0, 10)})`);
  else console.log("No wiki index (run `npm run wiki` to build one). Answers won't cite the wiki.");
}

/** The support gems in the game data, when it has them. */
export function setDataSupports(names: string[] | undefined): void {
  dataSupports = names;
}

/** Every support gem we know, tiers included: from the game data and the wiki index. */
export function supportNames(): string[] {
  return mergeSupportNames(dataSupports, supports);
}

export function wikiReady(): boolean {
  return search !== undefined;
}

/** Game version the wiki index reflects (newest version page when it was built), if known. */
export function wikiVersion(): string | undefined {
  return search?.meta.latestVersion;
}

/** Top wiki sections for a question, plus the item's name and base type as weaker hints. */
export function wikiContextFor(question: string, itemTerms: (string | undefined)[] = [], annotate?: (hit: WikiHit) => string | undefined): WikiContext | undefined {
  return contextFor(search, question, itemTerms, annotate);
}

/** Lookups the model makes while answering, and live currency rates. */
export function lookupBackends(): Lookups {
  lookups ??= createLookups(search, app.getVersion());
  return lookups;
}
