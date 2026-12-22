import type { Row } from "../data/tables";
import type { WikiClient } from "./fetch";

// Which of the export's items exist in Path of Exile 2 (decision 0022). The export holds items of Path of Exile 1 that the game files still carry
// (Fossils, Sextants, Incubators, Breachstones, Scarabs, Delve Resonators), all marked "released". The PoE2 wiki's item table lists the items
// the game really has, with the version each was removed in. `npm run wiki` saves the names of the classes the app reads into data/wiki-items.json,
// and the tables load drops the items that aren't in it and marks the ones it says were removed. No file: nothing is dropped.

export const WIKI_ITEMS_FILE = "wiki-items.json";

/** The classes of the items table (`item_class` in the export, with the wiki's spelling of the same names). */
export const ITEM_CLASSES = [
  "StackableCurrency", "Omen", "ConventionTreasure", "Incubator", "IncubatorStackable", "Breachstone", "UncutSkillGemStackable", "UncutReservationGemStackable",
  "UncutSupportGemStackable", "DelveSocketableCurrency", "DelveStackableSocketableCurrency", "AtlasCurrency", "DivinationCard", "Expedition2Logbooks",
  "InstanceLocalItem", "MapFragment", "VaultKey",
];

export interface WikiItemsFile {
  schema: 1;
  builtAt: string;
  source: string;
  /** name, class id, and the version it was removed in. */
  items: Array<{ n: string; c: string; r?: string }>;
}

const decode = (s: string): string => s.replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

/** An item name as the two sources spell it alike: no entities, no "(Level 12)" on uncut gems, lower case. */
export const itemKey = (name: string): string =>
  decode(name)
    .replace(/\s*\(Level \d+\)\s*$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export async function buildWikiItems(client: WikiClient): Promise<WikiItemsFile> {
  const items: WikiItemsFile["items"] = [];
  const where = `class_id IN (${ITEM_CLASSES.map((c) => `"${c}"`).join(",")})`;
  for (let offset = 0; ; offset += 500) {
    const body = await client.query({ action: "cargoquery", tables: "items", fields: "name,class_id=cls,removal_version=rem", where, limit: "500", offset: String(offset) });
    const rows = ((body.cargoquery ?? []) as Array<{ title: { name: string; cls: string; rem: string | null } }>).map((r) => r.title);
    for (const r of rows) items.push({ n: decode(r.name), c: r.cls, ...(r.rem ? { r: r.rem } : {}) });
    if (rows.length < 500) break;
  }
  return { schema: 1, builtAt: new Date().toISOString(), source: "https://www.poe2wiki.net (items table)", items };
}

export interface LegacyReport {
  kept: number;
  /** Dropped items by class. */
  dropped: Record<string, string[]>;
  /** Kept items the wiki says were removed, with the version. */
  removed: Array<{ name: string; version: string }>;
}

/**
 * Drops the rows whose name the wiki's item table doesn't have (items of Path of Exile 1) and marks the rows it says were removed. Mutates rows it keeps.
 * With no wiki items, or too few to be a real list, nothing is dropped.
 */
export function applyWikiItems(rows: Row[], wiki: WikiItemsFile | undefined, pageTitles: Iterable<string> = []): { rows: Row[]; report: LegacyReport } {
  const report: LegacyReport = { kept: rows.length, dropped: {}, removed: [] };
  if (!wiki || wiki.schema !== 1 || wiki.items.length < 100) return { rows, report };
  const known = new Map(wiki.items.map((i) => [itemKey(i.n), i]));
  // An item the item table lacks but the wiki has a page of ("Expedition Logbook" is under another class there) is a PoE2 item too.
  const pages = new Set([...pageTitles].map(itemKey));
  const kept: Row[] = [];
  for (const row of rows) {
    const hit = known.get(itemKey(String(row.name)));
    if (!hit && pages.has(itemKey(String(row.name)))) {
      kept.push(row);
      continue;
    }
    if (!hit) {
      (report.dropped[String(row.class)] ??= []).push(String(row.name));
      continue;
    }
    if (hit.r) {
      row.removed = hit.r;
      row.removedNote = `The wiki's item table: removed in ${hit.r}`;
      report.removed.push({ name: String(row.name), version: hit.r });
    }
    kept.push(row);
  }
  report.kept = kept.length;
  return { rows: kept, report };
}
