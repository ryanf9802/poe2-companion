import { makePage } from "./build";
import type { WikiClient } from "./fetch";
import type { WikiHit } from "./search";
import { EXCHANGE_DOCS } from "../exchange";
import { removedNotice } from "./search";
import { pageUrl, type WikiPage } from "./types";

/**
 * Wiki lookups the model can make while answering (decision 0015): search, read a page, and query the wiki's
 * structured (Cargo) tables. The local index answers first; pages and tables it doesn't hold are read live.
 * Only the search words, page titles and table queries leave the PC.
 */

/** Tables worth querying, with the fields that matter most. Every table also has _pageName, its wiki page. */
export const WIKI_TABLES: Record<string, string> = {
  areas: "zones: name, id, act, area_level, has_waypoint, is_town_area, is_map_area, is_hideout_area, is_unique_map_area, boss_monster_ids, connection_ids, release_version",
  items: "every item, gem and currency: name, class_id, rarity_id, base_item, required_level, tags, description, stat_text, drop_level, removal_version",
  weapons: "weapon stats by _pageName: damage_avg, dps_range_average, physical_dps_range_average, attack_speed",
  armours: "armour stats by _pageName: armour_max, evasion_max, energy_shield_max, ward_max, movement_speed",
  shields: "shield stats by _pageName: block",
  skill_gems: "gems by _pageName: gem_tags, gem_tier, gem_description, primary_attribute",
  skill: "skill details: active_skill_name, description, stat_text",
  passive_skills: "passive tree: name, stat_text, is_notable, is_keystone, ascendancy_class",
  ascendancy_classes: "ascendancies: name, character_id",
  mods: "item modifiers: name, stat_text, required_level, generation_type, domain, mod_groups",
  monsters: "monsters: name, rarity, is_boss, tags, skill_ids",
  quest_rewards: "quest rewards by _pageName: quest, act, classes, rarity",
  vendor_rewards: "vendor rewards by _pageName: quest, act, classes, npc",
  acquisition_recipes: "recipes by _pageName: description, result_amount",
  augments: "runes and soul cores by _pageName: type_name, stat_text, stat_text_bonded",
  essences: "essences by _pageName: type, category, level",
  liquid_emotions: "distilled emotions by _pageName: tier, modifier, stat_text",
  versions: "patches: version, release_date",
};

const MAX_OUTPUT = 7000;
const MAX_ROWS = 200;

export interface LookupInput {
  search: (query: string) => WikiHit[] & { leftOut?: string[] };
  page: (title: string) => WikiPage | undefined;
  /** The version a page's subject was removed in (a gem the game can't give any more), when it was. */
  removedIn?: (title: string) => string | undefined;
  /** A section's text with the removed gems taken out of its recommended-supports list. */
  scrub?: (heading: string, text: string) => string;
  /** Whether the text names the page by its full title. */
  namesTitle?: (title: string, text: string) => boolean;
  client: WikiClient;
}

export interface TableQuery {
  table: string;
  fields: string;
  where?: string;
  group_by?: string;
  order_by?: string;
  limit?: number;
}

const clip = (text: string): string =>
  text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n[cut off here: narrow the request to see the rest]` : text;

const decode = (s: string): string =>
  s.replace(/<[^>]+>/g, " ").replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();

export class WikiLookup {
  private readonly cache = new Map<string, string>();

  constructor(private readonly input: LookupInput) {}

  /** The local index's best sections, plus page titles from the wiki's own search (which covers every page). */
  async search(query: string): Promise<string> {
    return this.cached(`s:${query}`, async () => {
      const found = this.input.search(query);
      const local = found.map((h) => `[${h.title}${h.heading ? ` > ${h.heading}` : ""}]\n${h.text}`);
      const left = new Set(found.leftOut ?? []);
      let live = "";
      try {
        const body = await this.input.client.query({ action: "query", list: "search", srsearch: query, srlimit: "8" });
        const hits = ((body.query as { search?: { title: string; snippet: string }[] })?.search ?? [])
          .filter((h) => {
            const version = this.input.removedIn?.(h.title);
            if (!version || this.input.namesTitle?.(h.title, query)) return true;
            left.add(h.title);
            return false;
          })
          .map((h) => {
            const version = this.input.removedIn?.(h.title);
            return `- ${h.title}${version ? ` [${removedNotice(version)}]` : ""}: ${decode(h.snippet)}`;
          });
        if (hits.length) live = `Pages from the wiki's own search (use read_wiki_page for the text):\n${hits.join("\n")}`;
      } catch (err) {
        if (!local.length && !left.size) throw err;
      }
      const note = left.size
        ? `${local.length || live ? "Left out" : "Nothing that can be obtained matches. The only matches were"}: pages about ${left.size === 1 ? "something" : "things"} removed from the game that can't be obtained (${[...left].slice(0, 8).join(", ")}). Don't suggest ${left.size === 1 ? "it" : "them"}; if the player asked about one, say it was removed. To read one, name it in full.`
        : "";
      return clip([live, ...local, note].filter(Boolean).join("\n\n")) || "Nothing found.";
    });
  }

  async page(title: string): Promise<string> {
    return this.cached(`p:${title.toLowerCase()}`, async () => {
      let page = this.input.page(title);
      if (!page) {
        const [found] = await this.input.client.pageContents([title]);
        page = found && makePage(found.title, found.timestamp, found.content);
      }
      if (!page) return `There is no page called "${title}". Use search_wiki to find the right title.`;
      const gone = this.input.removedIn?.(page.title);
      return clip(`${page.title}\n${gone ? `${removedNotice(gone)}\n` : ""}\n${page.sections.map((s) => { const text = this.input.scrub?.(s.heading, s.text) ?? s.text; return s.heading ? `## ${s.heading}\n${text}` : text; }).join("\n\n")}`);
    });
  }

  async tableFields(table: string): Promise<string> {
    this.checkTable(table);
    return this.cached(`f:${table}`, async () => {
      const body = await this.input.client.query({ action: "cargofields", table });
      return Object.entries((body.cargofields ?? {}) as Record<string, { type: string }>).map(([name, f]) => `${name} (${f.type})`).join(", ");
    });
  }

  async table(q: TableQuery): Promise<string> {
    this.checkTable(q.table);
    const limit = Math.min(Math.max(1, Math.round(q.limit ?? 100)), MAX_ROWS);
    return this.cached(`t:${JSON.stringify(q)}`, async () => {
      const body = await this.input.client.query({
        action: "cargoquery",
        tables: q.table,
        fields: q.fields,
        limit: String(limit),
        ...(q.where ? { where: q.where } : {}),
        ...(q.group_by ? { group_by: q.group_by } : {}),
        ...(q.order_by ? { order_by: q.order_by } : {}),
      });
      const rows = ((body.cargoquery ?? []) as { title: Record<string, string | number | null> }[]).map((r) => r.title);
      if (!rows.length) return "No rows.";
      const cols = Object.keys(rows[0]!).filter((c) => !c.endsWith("__precision"));
      const lines = rows.map((r) => cols.map((c) => decode(String(r[c] ?? ""))).join(" | "));
      const more = rows.length === limit ? " (the limit: there may be more)" : "";
      return clip(`${rows.length} rows${more}\n${cols.join(" | ")}\n${lines.join("\n")}`);
    });
  }

  /** An item's name and the game's own id for it, by name (singular or plural). */
  async itemId(name: string): Promise<{ id: string; name: string } | undefined> {
    const clean = name.replace(/["\\%_]/g, "").trim();
    if (!clean) return undefined;
    const names = [clean, clean.replace(/s$/i, ""), clean.replace(/^(\w+)s\b/, "$1")];
    const body = await this.input.client.query({
      action: "cargoquery",
      tables: "items",
      fields: "name,metadata_id=id",
      where: `metadata_id IS NOT NULL AND name IN (${[...new Set(names)].map((n) => `"${n}"`).join(",")})`,
      limit: "5",
    });
    const row = ((body.cargoquery ?? []) as { title: { name: string; id: string } }[])[0]?.title;
    return row?.id ? { id: row.id, name: decode(row.name) } : undefined;
  }

  /** Item names by the game's ids (the other way round from itemId). */
  async itemNames(ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const clean = [...new Set(ids)].filter((id) => /^[\w/]+$/.test(id));
    if (!clean.length) return out;
    const body = await this.input.client.query({
      action: "cargoquery",
      tables: "items",
      fields: "name,metadata_id=id",
      where: `metadata_id IN (${clean.map((id) => `"${id}"`).join(",")})`,
      limit: String(Math.min(500, clean.length * 2)),
    });
    for (const row of (body.cargoquery ?? []) as { title: { name: string; id: string } }[]) if (row.title.id && !out.has(row.title.id)) out.set(row.title.id, decode(row.title.name));
    return out;
  }

  private checkTable(table: string): void {
    if (!Object.hasOwn(WIKI_TABLES, table)) throw new Error(`Unknown table "${table}". Tables: ${Object.keys(WIKI_TABLES).join(", ")}`);
  }

  private async cached(key: string, load: () => Promise<string>): Promise<string> {
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const value = await load();
    this.cache.set(key, value);
    return value;
  }
}

/** Split a trailing "Sources: A; B" line off an answer. Titles starting "Data:" name a table. */
export function splitSources(answer: string): { text: string; sources: { title: string; url: string }[] } {
  // Usually one last line, but a model may put each kind of source on its own: "Sources: Combo", then "Game data".
  const SOURCE_LINE = /^[*_\s-]*(?:Sources?:[*_]*\s*(\S.*?)|(Data:.+?|Game data(?: [\d.]+)?))[*_.\s]*$/i;
  const lines = answer.trimEnd().split("\n");
  const named: string[] = [];
  while (lines.length > 1) {
    const last = lines[lines.length - 1]!;
    const m = SOURCE_LINE.exec(last);
    if (!m && last.trim()) break;
    if (m) named.unshift(m[1] ?? m[2]!);
    lines.pop();
  }
  const text = lines.join("\n").trim();
  if (!named.length) return { text: answer.trim(), sources: [] };
  const sources = named
    .join(";")
    .replace(/\.\s+(?=Game data\b)/gi, ";")
    .split(";")
    .map((t) => t.replace(/[*_[\]]/g, "").replace(/\.$/, "").trim())
    // "Patch notes 0.2.0, 0.3.0 and 1.0.0" is three pages.
    .flatMap((t) => (/^Patch notes \d/i.test(t) ? [...t.matchAll(/\d+\.\d+\.\d+[a-z]?/g)].map((m) => `Patch notes ${m[0]}`) : [t]))
    .filter((t) => t && !/^(none|n\/a|-|engine|your (saved )?(gear|profile|build))\b/i.test(t))
    // "Data:" must name a real table; anything else ("Data: engine facts") isn't something we can link to.
    .filter((t) => !/^Data:/i.test(t) || /^Data:\s*currency exchange$/i.test(t) || Object.hasOwn(WIKI_TABLES, t.replace(/^Data:\s*/i, "").trim()))
    .map((title) => {
      if (/^(Data:\s*)?(GGG )?Currency Exchange$/i.test(title)) return { title: "Currency Exchange (GGG)", url: EXCHANGE_DOCS };
      // "Patch notes 1.0.0" is the wiki's "Version 1.0.0" page (decision 0024).
      const notes = /^Patch notes (\d+\.\d+\.\d+[a-z]?)$/i.exec(title)?.[1];
      if (notes) return { title, url: pageUrl(`Version ${notes}`) };
      const table = /^Data:\s*(\w+)$/i.exec(title)?.[1];
      return { title, url: table ? pageUrl(`Special:CargoTables/${table}`) : pageUrl(title) };
    });
  return { text, sources };
}
