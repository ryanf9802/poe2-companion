import { DEFAULT_SOCKET_ORBS, socketLineForSkill } from "../gem/sockets";
import type { TableExtras } from "./sources";
import { rollRanges } from "./pobUniques";
import { asksAboutAtlasTree, TreeRoutes, type TreeNode } from "./trees";
import { TABLE_DEFS, TABLE_NAMES, type Cell, type FieldDef, type GameTablesFile, type Row, type TableName } from "./tables";

// Asking the game tables questions in code (decision 0022): counting, listing, filtering and looking up by name, so the model
// never counts rows or reads a long list to find one. Every answer says which game version it comes from.

// ---------------------------------------------------------------- names

const ROMAN: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10" };

/** "ies" and a plain "s" off the end, so "stuns", "Zealot's" and "supports" meet "stun", "zealot" and "support". */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/**
 * A name as words that compare equal in the ways players differ: case, apostrophes and punctuation, plural, and roman against
 * arabic tier numbers ("Brutality II", "brutality 2" and "Brutalities ii" all become brutality 2... or close enough to meet).
 */
export function nameTokens(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[‘’ʼ`']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  return words.map((w, i) => (ROMAN[w] && (i > 0 || w.length > 1) ? ROMAN[w]! : stem(w)));
}

export const nameKey = (text: string): string => nameTokens(text).join(" ");

/** A tier number off the end of a name: "Brutality II" -> "brutality". Undefined when the name has no tier. */
function untiered(key: string): string | undefined {
  const parts = key.split(" ");
  return parts.length > 1 && /^\d{1,2}$/.test(parts[parts.length - 1]!) ? parts.slice(0, -1).join(" ") : undefined;
}

// ---------------------------------------------------------------- query input

export type Op = "equals" | "contains" | "atLeast" | "atMost" | "isTrue" | "isEmpty" | "hasValue";
export const OPS: readonly Op[] = ["equals", "contains", "atLeast", "atMost", "isTrue", "isEmpty", "hasValue"];

export interface Condition {
  field: string;
  op: Op;
  value?: string | number | boolean;
}

export interface QueryInput {
  table?: string;
  /** Exact lookup by name: returns one full entry and ignores the other settings. */
  name?: string;
  where?: Condition[];
  fields?: string[];
  /** A field name, "-field" for descending. */
  sort?: string;
  limit?: number;
  /** Only the number of matching rows. */
  count?: boolean;
  /** Count the rows per value of this field. */
  group_by?: string;
  /** The shortest route between two passives (or from a class start, or an atlas start): how many points and which passives on the way. */
  route?: { from?: string; to: string };
  /** The notables and keystones nearest to this passive, with the distance in passives. */
  near?: string;
  /** Which tree route and near mean: "passive" (the default) or "atlas". Worked out from the names when left out. */
  tree?: string;
}

export interface QueryContext {
  /** What the player's class is called: the class and ascendancy names the game log gave (it may give only one of them). */
  playerClasses?: string[];
  /** What the player has said in this conversation (the question and the earlier ones): supports they name are marked as already in use. */
  playerText?: string;
}

export const DEFAULT_LIMIT = 25;
export const MAX_LIMIT = 100;
/** Up to this many rows, a result shows long text (a definition) in full: it is what was asked for. */
const FEW_ROWS = 5;
export const MAX_CHARS = 6000;

const CELL_CAP = 220;

// ---------------------------------------------------------------- rendering

const isEmpty = (v: Cell | undefined): boolean => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

function cellText(v: Cell | undefined, cap = CELL_CAP): string {
  if (isEmpty(v)) return "-";
  const text = Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "yes" : "no") : String(v);
  return text.length > cap ? `${text.slice(0, cap).replace(/\s+\S*$/, "")}... (cut)` : text;
}

/** What each non-normal access of a passive says, in words a reader can't take for the normal tree (decision 0022). */
const ACCESS_TEXT: Record<string, string> = {
  "oracle only": "ORACLE ONLY (a hidden passive: only an Oracle with The Unseen Path can take it; no other class can)",
  "off the tree": "NOT ON THE TREE (an instil-exclusive notable: obtainable only by instilling an amulet. Ordinary tree notables can be instilled too)",
};
const ACCESS_SHORT: Record<string, string> = { "oracle only": "ORACLE ONLY (hidden, Oracle's Unseen Path)", "off the tree": "NOT ON THE TREE (instil-exclusive)" };

function show(table: TableName, field: string, v: Cell | undefined, cap: number): string {
  // A definition is shown whole (the game's wording is the answer), whatever the cap for other text.
  if (table === "keywords" && field === "definition") return cellText(v, Math.max(cap, 2000));
  if (table === "passives" && field === "access" && typeof v === "string" && ACCESS_SHORT[v]) return ACCESS_SHORT[v]!;
  return cellText(v, cap);
}

/** What a removed row says about itself, plainly and first (decision 0022): it is not an option, and the answer must say so. */
export function removedLine(row: Row): string {
  return row.removed ? `REMOVED FROM THE GAME: Removed from the game in ${row.removed}, can't be obtained. Say so first, and don't offer it as an option.${row.removedNote ? ` (${row.removedNote})` : ""}` : "";
}

/** Every filled field of a row, one per line. */
export function fullEntry(table: TableName, row: Row, skip: string[] = []): string {
  const out: string[] = [`${row.name} (${table}${row.parent ? `, option of ${String(row.parent)}` : ""})`];
  if (row.removed) out.push(removedLine(row));
  for (const key of Object.keys(TABLE_DEFS[table].fields)) {
    if (key === "name" || key === "removed" || key === "removedNote" || skip.includes(key) || isEmpty(row[key])) continue;
    const v = row[key]!;
    out.push(`${key}: ${table === "passives" && key === "access" && ACCESS_TEXT[String(v)] ? ACCESS_TEXT[String(v)] : Array.isArray(v) ? (key === "mods" || key === "implicits" ? `\n${v.map((x) => `  - ${x}`).join("\n")}` : v.join(", ")) : typeof v === "boolean" ? (v ? "yes" : "no") : v}`);
  }
  return out.join("\n");
}

function describeCondition(c: Condition): string {
  switch (c.op) {
    case "isTrue":
      return `${c.field} is true`;
    case "isEmpty":
      return `${c.field} is empty`;
    case "hasValue":
      return `${c.field} has a value`;
    case "equals":
      return `${c.field} = ${String(c.value)}`;
    case "contains":
      return `${c.field} contains "${String(c.value)}"`;
    case "atLeast":
      return `${c.field} >= ${String(c.value)}`;
    case "atMost":
      return `${c.field} <= ${String(c.value)}`;
  }
}

// ---------------------------------------------------------------- the index

interface Entry {
  table: TableName;
  row: Row;
}

export class GameTables {
  readonly gameVersion: string;
  readonly builtAt: string;
  /** The orbs that set a gem's support sockets, when the file has them (else the defaults in src/engine/gem/sockets.ts apply). */
  readonly socketOrbs?: Array<{ name: string; sockets: number }>;
  private readonly tables: Record<TableName, Row[]>;
  private readonly byName = new Map<string, Entry[]>();
  private readonly byBase = new Map<string, Entry[]>();
  /** The same for removed tiers: found only when nothing live has the name, so "Bleed" answers "all four tiers were removed" and not "no such thing". */
  private readonly byBaseRemoved = new Map<string, Entry[]>();
  /** First word of a name -> the names (as words) that start with it, longest first. For finding names in a sentence. */
  private readonly starts = new Map<string, Array<{ words: string[]; entries: Entry[]; alias: boolean; qualified?: boolean }>>();

  private readonly trees: { passive?: TreeRoutes; atlas?: TreeRoutes } = {};

  constructor(
    file: GameTablesFile,
    private readonly extras?: TableExtras,
  ) {
    this.gameVersion = file.gameVersion;
    this.builtAt = file.builtAt;
    this.socketOrbs = file.socketOrbs?.length ? file.socketOrbs : undefined;
    this.tables = Object.fromEntries(TABLE_NAMES.map((t) => [t, file.tables[t] ?? []])) as Record<TableName, Row[]>;
    // A removed gem is never recommended, whatever the export says (it still lists them): leave them out of every skill's list.
    // The export also lists "Coming Soon" placeholders and a developer-marked old name ("[DNT] Surprise Attack", a renamed gem): neither is a gem a player can pick.
    const gone = new Set(this.tables.skills.filter((r) => r.removed).map((r) => nameKey(String(r.name))));
    const tidy = (n: string): string => n.replace(/^\s*\[DNT\]\s*/i, "");
    this.tables.skills = this.tables.skills.map((r) => {
      if (!Array.isArray(r.recommendedSupports)) return r;
      const kept = r.recommendedSupports.map(tidy).filter((n) => !/^coming soon$/i.test(n) && !gone.has(nameKey(n)));
      return kept.length === r.recommendedSupports.length && kept.every((n, i) => n === (r.recommendedSupports as string[])[i]) ? r : { ...r, recommendedSupports: kept };
    });
    this.markDeadKeywords();
    if (file.trees?.passive) this.trees.passive = new TreeRoutes(file.trees.passive, nameKey);
    if (file.trees?.atlas) this.trees.atlas = new TreeRoutes(file.trees.atlas, nameKey, true);
    for (const table of TABLE_NAMES) {
      for (const row of this.tables[table]) {
        const key = nameKey(String(row.name));
        if (!key) continue;
        const entry: Entry = { table, row };
        this.byName.set(key, [...(this.byName.get(key) ?? []), entry]);
        const base = untiered(key);
        // "Bleed" is not the player naming Bleed III: tierless names never reach a removed tier.
        if (base) {
          const map = row.removed ? this.byBaseRemoved : this.byBase;
          map.set(base, [...(map.get(base) ?? []), entry]);
        }
      }
    }
    const add = (key: string, entries: Entry[], alias: boolean): void => {
      const words = key.split(" ");
      const list = this.starts.get(words[0]!) ?? [];
      list.push({ words, entries, alias });
      this.starts.set(words[0]!, list);
    };
    for (const [key, entries] of this.byName) add(key, entries, false);
    for (const [key, entries] of this.byBase) if (!this.byName.has(key)) add(key, entries, true);
    // "bleed" is how players say the keyword "Bleeding": a one-word keyword ending in -ing is also found by what is left without it.
    for (const [key, entries] of [...this.byName]) {
      const kws = entries.filter((e) => e.table === "keywords");
      const short = key.endsWith("ing") ? key.slice(0, -3) : "";
      if (kws.length && !key.includes(" ") && short.length >= 4 && !this.byName.has(short) && !this.byBase.has(short)) add(short, kws, true);
    }
    // A keyword with a leading qualifier ("Player Stun Threshold", "Enemy Stun Threshold") is also found by the term alone, which is how
    // players say it ("my stun threshold"). Only two or more words remain, so a single everyday word never triggers it.
    const qualified = new Map<string, Entry[]>();
    for (const [key, entries] of this.byName) {
      const [first, ...rest] = key.split(" ");
      if (!QUALIFIERS.has(first!) || rest.length < 2) continue;
      const kws = entries.filter((e) => e.table === "keywords");
      if (kws.length && !this.byName.has(rest.join(" "))) qualified.set(rest.join(" "), [...(qualified.get(rest.join(" ")) ?? []), ...kws]);
    }
    for (const [key, entries] of qualified) {
      const words = key.split(" ");
      const list = this.starts.get(words[0]!) ?? [];
      list.push({ words, entries, alias: true, qualified: true });
      this.starts.set(words[0]!, list);
    }
    for (const list of this.starts.values()) list.sort((a, b) => b.words.length - a.words.length);
  }

  /**
   * A keyword whose every source was removed (Incision: its gems went in 1.0.0 and no passive, skill or item in the tables gives it) is marked
   * removed too, with what removed it, so a lookup, the first search and the wiki page of the mechanic say so and nobody offers it as a source.
   * Worked out from the rows: a keyword counts when a removed row's text names it and no row that can still be had does.
   */
  private markDeadKeywords(): void {
    const mentions = (r: Row): string => [r.name, r.description, r.stats, r.text, r.effects, r.definition].filter((x) => typeof x === "string").join(" ");
    const pools: TableName[] = ["skills", "uniques", "augments", "passives", "ascendancies"];
    // The removed side counts only a gem's own effect text, with the keyword spelled as the game spells it ("inflict Incision"): a word in a
    // description ("accurate") or the name of a removed rune is not a source of anything.
    const gone = this.tables.skills.filter((r) => r.removed);
    if (!gone.length) return;
    const live = pools.flatMap((t) => this.tables[t].filter((r) => !r.removed)).map(mentions);
    this.tables.keywords = this.tables.keywords.map((kw) => {
      if (kw.removed) return kw;
      const word = String(kw.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(^|[^\\w])${word}([^\\w]|$)`, "i");
      const exact = new RegExp(`(^|[^\\w])${word}([^\\w]|$)`);
      const by = gone.filter((r) => exact.test(String(r.stats ?? "")));
      if (!by.length || live.some((t) => re.test(t))) return kw;
      const version = by.map((r) => String(r.removed)).reduce((a, b) => (a > b ? a : b));
      return { ...kw, removed: version, removedNote: `Every source of it was removed (${by.slice(0, 4).map((r) => `${r.name}, removed in ${r.removed}`).join("; ")}) and nothing in the game data that can still be had gives it` };
    });
  }

  count(table: TableName): number {
    return this.tables[table]?.length ?? 0;
  }

  rows(table: TableName): readonly Row[] {
    return this.tables[table] ?? [];
  }

  /** The passive tree or the atlas tree as a graph, when the file has it (for the build advice, src/engine/build). */
  treeRoutes(tree: "passive" | "atlas" = "passive"): TreeRoutes | undefined {
    return this.trees[tree];
  }

  /**
   * A unique's modifiers with their roll ranges, for pricing an unidentified unique by roll: each line as a template ("#% increased Armour") and the
   * [min, max] of each range in it. Undefined for a name that isn't a unique or has no modifier text.
   */
  uniqueRolls(name: string): Array<{ text: string; template: string; ranges: Array<[number, number]>; implicit: boolean }> | undefined {
    const row = this.find(name, "uniques")[0]?.row;
    if (!row) return undefined;
    const lines = [...((row.implicits as string[]) ?? []).map((text) => ({ text, implicit: true })), ...((row.mods as string[]) ?? []).map((text) => ({ text, implicit: false }))];
    return lines.length ? lines.map((l) => ({ ...l, ...rollRanges(l.text) })) : undefined;
  }

  /** The rows that can't be obtained any more, for the wiki search to hide the pages of (decision 0022). */
  removedEntries(): Array<{ table: TableName; name: string; version: string; note: string }> {
    return TABLE_NAMES.flatMap((t) => this.tables[t].filter((r) => r.removed).map((r) => ({ table: t, name: String(r.name), version: String(r.removed), note: String(r.removedNote ?? "") })));
  }

  /** Row counts, for the log. */
  sizes(): Record<string, number> {
    return Object.fromEntries(TABLE_NAMES.map((t) => [t, this.count(t)]));
  }

  // ------------------------------------------------------------ lookup by name

  /** The entries with exactly this name (forgiving about case, apostrophes, plural and tier numbers). */
  find(name: string, table?: TableName): Entry[] {
    const key = nameKey(name);
    return (this.byName.get(key) ?? []).filter((e) => !table || e.table === table);
  }

  /** The tiers of a gem when the name has none: "Brutality" finds Brutality I, II and III. */
  findTiers(name: string, table?: TableName): Entry[] {
    return (this.byBase.get(nameKey(name)) ?? []).filter((e) => !table || e.table === table);
  }

  /** The removed tiers of a gem when the name has none and nothing live has that name. */
  findRemovedTiers(name: string, table?: TableName): Entry[] {
    const key = nameKey(name);
    if (this.byBase.has(key) || this.byName.has(key)) return [];
    return (this.byBaseRemoved.get(key) ?? []).filter((e) => !table || e.table === table);
  }

  /** Names close to what was asked, for an error message. */
  suggest(name: string, table?: TableName, limit = 6): string[] {
    const want = nameTokens(name);
    if (!want.length) return [];
    const scored: Array<{ name: string; score: number }> = [];
    for (const t of table ? [table] : TABLE_NAMES) {
      for (const row of this.tables[t] ?? []) {
        if (row.removed) continue;
        const have = nameTokens(String(row.name));
        const shared = want.filter((w) => have.some((h) => h === w || (w.length > 3 && (h.startsWith(w) || w.startsWith(h))))).length;
        if (shared) scored.push({ name: String(row.name), score: shared / Math.max(have.length, want.length) });
      }
    }
    return [...new Set(scored.sort((a, b) => b.score - a.score || a.name.length - b.name.length).map((s) => s.name))].slice(0, limit);
  }

  /** How many rows match. For the evals, which compute their expected numbers from the data instead of writing them down. */
  countWhere(table: TableName, where: Condition[]): number {
    const conditions = where.map((c) => this.checkCondition(table, c));
    // Rows the game can't give any more aren't counted (the same as in a query), unless the condition asks for them.
    const found = this.tables[table].filter((row) => conditions.every((c) => this.matches(table, row, c)));
    const rows = this.leagueScope(table, this.removedScope(found, conditions).rows, conditions).rows;
    return table === "passives" ? this.mainPassives(rows, conditions).length : rows.length;
  }

  /**
   * The rows a where-list matches (checked and scoped as a query's are), sorted by a field ("-field" for descending), with the field names as the
   * table spells them. For building a document from the same data a query reads (decision 0031). Throws a message the model can read.
   */
  select(table: string, where: Condition[] = [], sort?: string): { rows: Row[]; fields: string[] } {
    const t = this.checkTable(table);
    const conditions = where.map((c) => this.checkCondition(t, c));
    const { rows } = this.removedScope(this.tables[t].filter((row) => conditions.every((c) => this.matches(t, row, c))), conditions);
    let out = t === "passives" ? this.mainPassives(rows, conditions) : rows;
    if (sort) {
      const desc = sort.startsWith("-") || /\sdesc$/i.test(sort);
      const field = this.checkField(t, sort.replace(/^-/, "").replace(/\s+(asc|desc)$/i, "").trim());
      out = [...out].sort((a, b) => {
        const x = a[field];
        const y = b[field];
        if (isEmpty(x) && isEmpty(y)) return 0;
        if (isEmpty(x)) return 1;
        if (isEmpty(y)) return -1;
        const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
        return desc ? -c : c;
      });
    }
    return { rows: out, fields: Object.keys(TABLE_DEFS[t].fields) };
  }

  /** One field of the entry with this name. */
  fieldOf(table: TableName, name: string, field: string): Cell | undefined {
    const entry = this.find(name, table)[0];
    return entry?.row[this.checkField(table, field)];
  }

  // ------------------------------------------------------------ the tool

  header(): string {
    return `Game data ${this.gameVersion}`;
  }

  /** Run a query and say the result in text. Throws a message the model can act on when the input is wrong. */
  query(input: QueryInput, ctx: QueryContext = {}): string {
    if (input.route || input.near) return this.routeQuery(input, ctx);
    // A name with no table is looked up in every table (a model rarely knows which one holds a thing).
    if (!String(input.table ?? "").trim() && input.name !== undefined && String(input.name).trim()) return this.lookupAnywhere(String(input.name), ctx);
    const table = this.checkTable(input.table ?? "");
    if (input.name !== undefined && String(input.name).trim()) return this.lookup(table, String(input.name), ctx);
    const def = TABLE_DEFS[table];
    const conditions = (input.where ?? []).map((c) => this.checkCondition(table, c));
    const everything = this.tables[table].filter((row) => conditions.every((c) => this.matches(table, row, c)));
    const { rows: live, note: goneNote } = this.removedScope(everything, conditions);
    const { rows: all, note: leagueNote } = this.leagueScope(table, live, conditions);
    const { matched, notes } = table === "passives" ? this.passiveScope(all, conditions, ctx, !!input.count || !!input.group_by) : { matched: all, notes: [] as string[] };
    if (goneNote) notes.push(goneNote);
    if (leagueNote) notes.push(leagueNote);
    const filterText = conditions.length ? ` where ${conditions.map(describeCondition).join(" and ")}` : "";
    const head = `${this.header()} - ${table}${filterText}`;

    if (input.group_by !== undefined && input.group_by !== "") {
      const field = this.checkField(table, input.group_by);
      const groups = new Map<string, number>();
      for (const row of matched) {
        const v = row[field];
        const values = Array.isArray(v) ? (v.length ? v : ["(none)"]) : [isEmpty(v) && typeof v !== "boolean" && v !== 0 ? "(none)" : cellText(v, 80)];
        for (const value of new Set(values)) groups.set(value, (groups.get(value) ?? 0) + 1);
      }
      const numeric = def.fields[field as keyof typeof def.fields].type === "number";
      const sorted = [...groups].sort(([a, x], [b, y]) => (numeric ? Number(a) - Number(b) || a.localeCompare(b) : y - x || a.localeCompare(b)));
      const shown = sorted.slice(0, MAX_LIMIT);
      return `${head}, counted by ${field}: ${matched.length} rows in ${sorted.length} groups\n${shown.map(([k, n]) => `${k}: ${n}`).join("\n")}${sorted.length > shown.length ? `\n(${sorted.length - shown.length} more groups not shown)` : ""}${notes.map((n) => `\n${n}`).join("")}`;
    }
    if (input.count) return `${head}: ${matched.length} rows (of ${this.tables[table].length} in the table)${notes.map((n) => `\n${n}`).join("")}`;

    const fields = input.fields?.length
      ? input.fields.map((f) => this.checkField(table, f))
      : [
          "name",
          ...(table === "passives" && conditions.some((c) => c.field === "ascendancy" && c.op === "equals")
            ? ["kind", "parent", "text"]
            : // A choice option always shows its choice: "which one is it part of" must never be left to guess.
              table === "passives" && matched.some((r) => r.parent)
              ? [...def.summary, "parent"]
              : def.summary),
        ];
    const explicit = !!input.fields?.length;
    let sorted = matched;
    if (input.sort) {
      const desc = input.sort.startsWith("-") || /\sdesc$/i.test(input.sort);
      const field = this.checkField(table, input.sort.replace(/^-/, "").replace(/\s+(asc|desc)$/i, "").trim());
      sorted = [...matched].sort((a, b) => {
        const x = a[field];
        const y = b[field];
        if (isEmpty(x) && isEmpty(y)) return 0;
        if (isEmpty(x)) return 1;
        if (isEmpty(y)) return -1;
        const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
        return desc ? -c : c;
      });
    }
    // All of an ascendancy's passives, never cut at the usual 25: a list that stops short made a model say a real passive didn't exist.
    const wholeAscendancy = table === "passives" && conditions.some((c) => c.field === "ascendancy" && c.op === "equals");
    const limit = Math.min(Math.max(1, Math.round(Number(input.limit ?? (wholeAscendancy ? MAX_LIMIT : DEFAULT_LIMIT))) || DEFAULT_LIMIT), MAX_LIMIT);
    const charCap = wholeAscendancy ? 16000 : MAX_CHARS;
    const lines: string[] = [];
    let used = 0;
    let shown = 0;
    for (const row of sorted.slice(0, limit)) {
      const line = `${row.removed ? `[REMOVED in ${row.removed}, can't be obtained] ` : ""}${fields.map((f) => `${show(table, f, row[f], explicit || sorted.slice(0, limit).length <= FEW_ROWS ? 600 : 120)}${f === "name" && row.parent && !fields.includes("parent") ? ` (option of ${String(row.parent)})` : ""}`).join(" | ")}`;
      if (used + line.length > charCap && shown > 0) break;
      lines.push(line);
      used += line.length + 1;
      shown++;
    }
    const why = shown < Math.min(limit, sorted.length) ? "output size" : shown < sorted.length ? `limit ${limit}` : "";
    // Nothing matched in this table: a row with exactly that name may be in another one (a passive asked for in the atlas table, an item in skills).
    const asked = conditions.filter((c) => c.field === "name" && (c.op === "equals" || c.op === "contains") && String(c.value ?? "").trim());
    const elsewhere = !matched.length && asked.length ? asked.flatMap((c) => TABLE_NAMES.filter((t) => t !== table).flatMap((t) => this.find(String(c.value), t).slice(0, 2).map((e) => `${e.row.name} (in ${t})`))) : [];
    return [
      `${head}: ${matched.length} rows${shown < matched.length ? `, showing the first ${shown} (cut by ${why})` : ""}`,
      fields.join(" | "),
      ...lines,
      ...(shown < matched.length
        ? [`INCOMPLETE LIST: ${shown} of ${matched.length} rows are shown and ${matched.length - shown} more exist that you have not seen. Do NOT conclude that something is missing or doesn't exist because it isn't in these rows: look it up by exact name (name), add a filter, choose fewer fields, or raise limit up to 100. Don't count the rows shown: use count or group_by for totals.`]
        : []),
      ...notes,
      ...(elsewhere.length ? [`No row in ${table} has that name, but exactly that name exists elsewhere: ${[...new Set(elsewhere)].join("; ")}. Look it up with name (and no table) before saying it can't be found.`] : []),
      ...(!matched.length && !elsewhere.length && asked.length ? [this.oldNodeNote(table, String(asked[0]!.value)).trim()].filter(Boolean) : []),
    ].join("\n");
  }

  /**
   * Removed rows (gems, uniques, runes the game can't give any more) are left out of a list unless the question is about them: a filter on
   * `removed`, or a name given in full. The result says how many were left out, and when nothing else matched it says so, so the answer is
   * "that was removed" and not "there is no such thing" or a list of options the player can't have.
   */
  private removedScope(rows: Row[], conditions: Condition[]): { rows: Row[]; note: string } {
    const asked = conditions.some((c) => c.field === "removed" || c.field === "removedNote");
    const named = new Set(conditions.filter((c) => c.field === "name" && (c.op === "equals" || c.op === "contains")).map((c) => nameKey(String(c.value))));
    if (asked) return { rows, note: "" };
    const gone = rows.filter((r) => r.removed && !named.has(nameKey(String(r.name))));
    if (!gone.length) return { rows, note: "" };
    const kept = rows.filter((r) => !gone.includes(r));
    const list = `${gone.slice(0, 8).map((r) => `${r.name} (removed in ${r.removed})`).join(", ")}${gone.length > 8 ? `, and ${gone.length - 8} more` : ""}`;
    return {
      rows: kept,
      note: kept.length
        ? `Left out: ${gone.length} that match${gone.length === 1 ? "es" : ""} but ${gone.length === 1 ? "was" : "were"} removed from the game and can't be obtained: ${list}. Don't suggest them. To see them, filter removed hasValue.`
        : `Nothing that can be obtained matches. ${gone.length === 1 ? "The one match was" : `All ${gone.length} matches were`} removed from the game and can't be obtained: ${list}. Tell the player that, first; don't list them as options. To see them, filter removed hasValue.`,
    };
  }

  /**
   * League mechanic areas are left out of a list or count of areas, so an act's areas are the campaign's own. A filter on `kind`,
   * `mechanic`, `name` or `id` is asking about them. The result says which were left out.
   */
  private leagueScope(table: TableName, rows: Row[], conditions: Condition[]): { rows: Row[]; note: string } {
    if (table !== "areas" || conditions.some((c) => ["kind", "mechanic", "name", "id"].includes(c.field))) return { rows, note: "" };
    const out = rows.filter((r) => r.kind === "league");
    if (!out.length) return { rows, note: "" };
    const list = `${out.slice(0, 8).map((r) => String(r.name)).join(", ")}${out.length > 8 ? `, and ${out.length - 8} more` : ""}`;
    return {
      rows: rows.filter((r) => r.kind !== "league"),
      note: `Left out: ${out.length} league mechanic area${out.length === 1 ? "" : "s"} (not campaign areas): ${list}. To see them, filter kind equals league.`,
    };
  }

  /**
   * Passive lists (decision 0022): Oracle-only passives are left out unless the question is about them (a filter on `access`) or
   * the player is an Oracle, and the result says how many were left out and why. A filter on `text` can't see passives that have
   * no effect text, and the result says how many those are.
   */
  /** Keystones and notables, unless the filter asks for something else by naming a kind, a name, a choice or an ascendancy. */
  private mainPassives(rows: Row[], conditions: Condition[]): Row[] {
    const everyKind = conditions.some((c) => ["kind", "name", "options", "parent", "ascendancy", "copies"].includes(c.field));
    return everyKind ? rows : rows.filter((r) => r.kind === "notable" || r.kind === "keystone");
  }

  private passiveScope(everything: Row[], conditions: Condition[], ctx: QueryContext, quiet = false): { matched: Row[]; notes: string[] } {
    const notes: string[] = [];
    let all = everything;
    // Lists, counts and searches mean keystones and notables unless the filter names a kind, a name or an ascendancy (which has all of its passives, small ones too).
    {
      const main = this.mainPassives(all, conditions);
      const left = all.length - main.length;
      if (left > 0 && !quiet) notes.push(`Left out: ${left} small passive${left === 1 ? "" : "s"}, choice option${left === 1 ? "" : "s"} or jewel socket${left === 1 ? "" : "s"} that also match (lists and counts mean keystones and notables). To see them, filter kind equals "small", "choice option" or "jewel socket", or filter by ascendancy or name.`);
      all = main;
    }
    const asked = conditions.some((c) => c.field === "access");
    const isOracle = (ctx.playerClasses ?? []).some((c) => nameKey(c) === "oracle");
    let matched = all;
    if (!asked && !isOracle) {
      matched = all.filter((r) => r.access !== "oracle only");
      const left = all.length - matched.length;
      if (left > 0) {
        notes.push(
          `Left out: ${left} Oracle-only passive${left === 1 ? "" : "s"} that match${left === 1 ? "es" : ""} (hidden passives only an Oracle with The Unseen Path can take, so they aren't options for ${ctx.playerClasses?.length ? `this ${ctx.playerClasses.join("/")}` : "a player whose class isn't known to be Oracle"}). To see them, filter access equals "oracle only".`,
        );
      }
    }
    if (conditions.some((c) => c.field === "access" && c.op === "equals" && nameKey(String(c.value)) === nameKey("off the tree"))) {
      notes.push(
        "Note: these are only the notables that exist nowhere but through instilling. Most ordinary passive-tree notables can be instilled onto an amulet as well (the wiki: instilling allocates a notable passive from the passive skill tree; the tree's CanInstill search highlights them). For a question about the best notable to instil, search the normal notables too (access normal), not just these.",
      );
    }
    if (conditions.some((c) => c.field === "text")) {
      // Jewel sockets have no effect text by nature: only the kinds that should have some are counted as missing it.
      const scope = this.mainPassives(this.tables.passives, conditions).filter((row) => row.kind !== "jewel socket" && conditions.filter((c) => c.field !== "text").every((c) => this.matches("passives", row, c)) && (asked || isOracle || row.access !== "oracle only"));
      const blank = scope.filter((r) => isEmpty(r.text)).length;
      if (blank > 0) {
        notes.push(`Incomplete: ${blank} of the ${scope.length} passives in scope have no effect text in the game data, so this text search couldn't match them. The list may be missing passives; the wiki's passive_skills table has their text.`);
      }
    }
    return { matched, notes };
  }

  private lookup(table: TableName, name: string, ctx: QueryContext = {}): string {
    const exact = this.find(name, table);
    if (exact.length) {
      const entry = exact[0]!;
      const isSkill = table === "skills" && entry.row.kind !== "support";
      const note = table === "skills" ? this.buffSupports(entry.row) : "";
      // Passives that share a name but do different things are different passives: all of them are shown.
      if (table === "passives" && exact.length > 1) {
        return `${this.header()}\n${exact.length} passives are named "${name}", with different effects:\n\n${exact.slice(0, 4).map((e) => fullEntry(table, e.row)).join("\n\n")}`;
      }
      const more = exact.length > 1 ? `\n(${exact.length - 1} more ${table} rows share this name.)` : "";
      const extra = isSkill ? `\n${this.recommendedBlock(entry.row, ctx)}\n${socketLineForSkill(this.socketOrbs ?? DEFAULT_SOCKET_ORBS)}` : "";
      const sources = table === "keywords" ? this.sourcesBlock(entry.row) : this.costLine(table, entry.row, ctx);
      return `${this.header()}\n${fullEntry(table, entry.row, isSkill ? ["recommendedSupports"] : [])}${extra}${sources ? `\n${sources}` : ""}${note}${more}`;
    }
    const tiers = this.findTiers(name, table);
    if (tiers.length) {
      const names = tiers.map((e) => String(e.row.name));
      return `${this.header()}\n"${name}" has tiers: ${names.join(", ")}. All of them:\n\n${tiers
        .slice(0, 5)
        .map((e) => fullEntry(table, e.row))
        .join("\n\n")}`;
    }
    const gone = this.findRemovedTiers(name, table);
    if (gone.length) {
      const live = this.suggest(name, table, 4);
      return `${this.header()}\n"${name}" has tiers, and every one was removed from the game and can't be obtained. Say so first; don't offer any of them${live.length ? `. Things that can still be had with a similar name: ${live.join("; ")}` : ""}:\n\n${gone
        .slice(0, 5)
        .map((e) => fullEntry(table, e.row))
        .join("\n\n")}`;
    }
    const near = this.suggest(name, table);
    throw new Error(`No ${table} entry is named "${name}".${near.length ? ` Close names: ${near.join("; ")}.` : ""} The name must match one entry; to search, use where with contains on name.${this.oldNodeNote(table, name)}`);
  }

  /**
   * The supports the game recommends for a skill, each with what it does and what it costs, so a pick fits the build. The game's
   * order is kept and said not to be a ranking. Supports the player has named in the conversation are marked as already in use.
   */
  private recommendedBlock(row: Row, ctx: QueryContext): string {
    const names = Array.isArray(row.recommendedSupports) ? (row.recommendedSupports as string[]) : [];
    if (!names.length) return "";
    const said = ` ${nameKey(ctx.playerText ?? "")} `;
    const shown = names.slice(0, RECOMMENDED_SHOWN);
    const lines = shown.map((n) => {
      const support = this.find(n, "skills").find((e) => e.row.kind === "support")?.row;
      const inUse = said.includes(` ${nameKey(n)} `);
      return `- ${n}${inUse ? " [ALREADY IN USE: the player named it, don't suggest it again]" : ""}${support ? `: ${supportSummary(support)}` : ""}`;
    });
    return `Recommended supports: the game's own list for this skill, in the game's order. The order is not a ranking for this player's build; pick by what each does and costs. ${shown.length} of ${names.length} shown:\n${lines.join("\n")}`;
  }

  /** What a name that is no passive or atlas node of the current tree means: the wiki and guides still describe the tree before 1.0.0. */
  private oldNodeNote(table: TableName, name: string): string {
    if (table !== "atlas_passives" && table !== "passives") return "";
    const tree = table === "atlas_passives" ? "atlas tree" : "passive tree";
    return ` The current ${tree} has no node named "${name}" (this table holds every one of them). A wiki page or guide that names it describes an older version of the tree: say so, don't invent where it is or what it does. To find a current node with the effect it had, search the text with contains on text.`;
  }

  /**
   * What taking a passive costs from its own start, in a name lookup: from the ascendancy's start for an ascendancy passive, from the player's class
   * for a notable or keystone of the main tree (when the class is known), from the subtree's start for an atlas node. Counted by the routes.
   */
  private costLine(table: TableName, row: Row, ctx: QueryContext): string {
    if (table !== "passives" && table !== "atlas_passives") return "";
    if (row.kind === "small" || row.kind === "jewel socket") return "";
    // A pick that isn't placed in the tree (a warband at Lessons in War) costs what its choice costs.
    const routed = (tree: TreeRoutes | undefined): string => (row.parent && !tree?.find(String(row.name)).length ? String(row.parent) : String(row.name));
    const name = routed(table === "atlas_passives" ? this.trees.atlas : this.trees.passive);
    const caveat = "a fresh route: the player's own allocated passives aren't known";
    const steps = (r: NonNullable<ReturnType<TreeRoutes["route"]>["route"]>): string => r.steps.map((n) => `${n.name}${n.free ? " (free)" : ""}`).join(", ");
    if (table === "atlas_passives") {
      const routes = this.trees.atlas;
      const from = String(row.subtree) === "main" ? "Main" : String(row.subtree);
      const r = routes?.route(from, name).route;
      return r ? `Cost: ${r.points} atlas point${r.points === 1 ? "" : "s"} from the ${from} start (${caveat}), via ${steps(r)}.` : "";
    }
    const routes = this.trees.passive;
    if (!routes) return "";
    const oracle = (ctx.playerClasses ?? []).some((c) => nameKey(c) === "oracle");
    if (row.ascendancy) {
      const r = routes.route(String(row.ascendancy), name, { oracle }).route;
      return r ? `Cost: ${r.points} ascendancy point${r.points === 1 ? "" : "s"} from the ${row.ascendancy} start (${caveat}), via ${steps(r)}.${r.steps.some((n) => n.free) ? " Free passives cost no point." : ""}` : "";
    }
    const cls = (ctx.playerClasses ?? []).find((c) => routes.rootNamed(c));
    if (!cls) return "";
    const r = routes.route(cls, name, { oracle }).route;
    return r ? `Cost: ${r.points} passive point${r.points === 1 ? "" : "s"} from the ${r.from} start (${caveat}).` : "";
  }

  /** Routes and distances over the passive tree or the atlas, counted in code (src/engine/data/trees.ts). */
  private routeQuery(input: QueryInput, ctx: QueryContext): string {
    const asked = [input.route?.from, input.route?.to, input.near].filter((x): x is string => !!x);
    const known = (r: TreeRoutes | undefined): boolean => !!r && asked.every((n) => r.find(n).length > 0 || r.rootNamed(n));
    const wanted = String(input.tree ?? "").toLowerCase();
    const tree: "passive" | "atlas" = wanted === "atlas" || wanted === "passive" ? wanted : known(this.trees.passive) || !known(this.trees.atlas) ? "passive" : "atlas";
    const routes = this.trees[tree];
    const label = tree === "atlas" ? "atlas tree" : "passive tree";
    if (!routes) throw new Error(`The ${label} isn't in the game data on this PC.`);
    const oracle = (ctx.playerClasses ?? []).some((c) => nameKey(c) === "oracle");
    const caveat = `This counts a fresh route from the start: the player's own allocated passives aren't known, so passives they already have would shorten it.${tree === "passive" ? ` Ascendancy passives can't be walked through from the main tree${oracle ? "" : ", and Oracle-only passives are left out for a player who isn't an Oracle"}.` : ""}`;
    const describe = (n: TreeNode): string => {
      const row = this.tables[tree === "atlas" ? "atlas_passives" : "passives"].find((r) => nameKey(String(r.name)) === nameKey(n.name) && (tree === "atlas" || String(r.ascendancy ?? "") === n.area || (!r.ascendancy && !n.area)));
      const text = row?.text ? `: ${clip(String(row.text), 90)}` : "";
      return `${n.name || "(connecting passive)"} (${n.kind}${n.area ? `, ${n.area}` : ""}${n.free ? ", free: costs no point" : ""})${n.kind === "notable" || n.kind === "keystone" ? text : ""}`;
    };
    if (input.route) {
      // A pick of a choice can be one that isn't placed in the tree: taking it is taking its choice.
      const pick = routes.find(input.route.to).length ? undefined : this.tables[tree === "atlas" ? "atlas_passives" : "passives"].find((r) => r.parent && nameKey(String(r.name)) === nameKey(input.route!.to));
      const to = pick ? String(pick.parent) : input.route.to;
      // Each atlas subtree has its own start: a route to one of its passives begins there unless the player says otherwise.
      const target = routes.find(to)[0];
      // An ascendancy passive is reached from its ascendancy's start, whatever the class; an atlas node from its subtree's start.
      const from = input.route.from?.trim() || (tree === "atlas" ? target?.area || "Main" : target?.area || (ctx.playerClasses ?? []).find((c) => routes.rootNamed(c)) || "");
      if (!from) throw new Error('route needs "from": a class (Witch, Duelist...), a passive the player has, or for the atlas "Main" or a subtree such as "Breach".');
      const { route, why, instances } = routes.route(from, to, { oracle });
      if (!route) return `${this.header()} - ${label} route
No route: ${why}${/is named/.test(why ?? "") ? this.oldNodeNote(tree === "atlas" ? "atlas_passives" : "passives", to) : ""}
${caveat}`;
      const asc = route.ascendancy;
      return [
        `${this.header()} - ${label} route from ${route.from} to ${route.to}`,
        `${asc ? `Ascendancy points to spend in ${asc}` : tree === "atlas" ? "Atlas passive points to spend" : "Passive points to spend"}, counting the target: ${route.points}${route.points !== route.steps.length ? ` (${route.steps.length} passives, ${route.steps.length - route.points} of them free)` : ""}${asc ? ` (from ${route.from}, the ascendancy's start)` : ""}`,
        ...(pick ? [`${pick.name} is picked at ${pick.parent}: the route and its cost are to ${pick.parent}.`] : []),
        `Along the way, in order:`,
        ...route.steps.map((n, i) => `${i + 1}. ${describe(n)}`),
        ...(instances > 1 ? [`"${to}" exists in ${instances} places; this is the nearest one.`] : []),
        caveat,
      ].join("\n");
    }
    const { from, found, why, instances } = routes.nearest(input.near!, 10, { oracle });
    if (!from) return `${this.header()} - ${label}\n${why}`;
    return [
      `${this.header()} - ${label}: notables and keystones nearest to ${from.name}`,
      ...found.map((f) => `${f.distance} point${f.distance === 1 ? "" : "s"}: ${describe(f.node)}`),
      ...(instances > 1 ? [`"${input.near}" exists in ${instances} places; distances are from the first.`] : []),
      caveat,
    ].join("\n");
  }

  /** A name with no table: every table's exact entries, each saying which table it came from. */
  private lookupAnywhere(name: string, ctx: QueryContext): string {
    const hits = TABLE_NAMES.flatMap((t) => this.find(name, t).slice(0, 2).map((e) => ({ table: t, row: e.row })));
    const tiers = hits.length ? [] : TABLE_NAMES.flatMap((t) => this.findTiers(name, t).slice(0, 4).map((e) => ({ table: t, row: e.row })));
    const found = hits.length ? hits : tiers;
    const gone = found.length ? [] : TABLE_NAMES.flatMap((t) => this.findRemovedTiers(name, t).slice(0, 4).map((e) => ({ table: t, row: e.row })));
    if (gone.length) {
      const live = this.suggest(name, undefined, 4);
      return `${this.header()}\n"${name}" has tiers, and every one was removed from the game and can't be obtained. Say so first; don't offer any of them${live.length ? `. Things that can still be had with a similar name (look them up too): ${live.join("; ")}` : ""}:\n\n${gone
        .slice(0, 5)
        .map((h) => `[table: ${h.table}]\n${fullEntry(h.table, h.row)}`)
        .join("\n\n")}`;
    }
    if (!found.length) {
      const near = this.suggest(name);
      throw new Error(`Nothing in any table is named "${name}".${near.length ? ` Close names: ${near.join("; ")}.` : ""} To search, use a table with where and contains on name.`);
    }
    const tables = [...new Set(found.map((h) => h.table))];
    const head = `${this.header()}\n"${name}" found in ${tables.length === 1 ? `the ${tables[0]} table` : `${tables.length} tables (${tables.join(", ")})`}${tiers.length ? ", as tiers" : ""}:`;
    const parts = found.slice(0, 5).map((h) => `[table: ${h.table}]\n${this.lookup(h.table, String(h.row.name), ctx).replace(/^Game data [^\n]*\n/, "")}`);
    return `${head}\n\n${parts.join("\n\n")}${found.length > 5 ? `\n(${found.length - 5} more not shown)` : ""}`;
  }

  /**
   * Where Bleeding can come from today, worked out from the rows that can still be had, so an answer doesn't name a source that is gone or
   * hint at one that never existed (a support that "adds" bleed). Only for the Bleeding keyword. `compact` is the short form for the first search.
   */
  private sourcesBlock(row: Row, compact = false): string {
    if (row.removed || nameKey(String(row.name)) !== "bleeding") return "";
    const segments = (r: Row): string[] => String(r.stats ?? r.text ?? "").split(/;|\||\n/);
    const gives = (r: Row): boolean => !/cannot inflict Bleeding/i.test(String(r.stats ?? "")) && segments(r).some((s) => /\b(inflicts? Bleeding|Aggravate Bleeding on Hit\b|chance to (inflict )?Bleed)/i.test(s) && !/cannot|increased chance|more chance|calculated/i.test(s) && (r.kind !== "support" || !/\bwhen\b|\bif\b/i.test(s)));
    const scales = (r: Row): boolean => !gives(r) && segments(r).some((s) => /bleed/i.test(s) && !/immune|cannot inflict/i.test(s));
    const live = (t: TableName): Row[] => this.tables[t].filter((r) => !r.removed);
    const list = (names: string[], n: number): string => `${names.slice(0, n).join(", ")}${names.length > n ? ` and ${names.length - n} more` : ""}`;
    // A skill whose stats give Bleeding in one part ("Blood Wave: ...; Inflicts Bleeding"): say which part, and the stance the description names for it.
    const where = (r: Row): string => {
      const group = String(r.stats ?? "").split(" | ").find((g) => gives({ ...r, stats: g, kind: "skill" }));
      const part = group && /^([^:;]+):/.exec(group)?.[1]?.trim();
      if (!part || part === "Base") return String(r.name);
      const stance = new RegExp(`${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} from (?:the |your )?([A-Z][a-z]+ Stance)`, "i").exec(String(r.description ?? ""))?.[1];
      return `${r.name} (${part}${stance ? `, from ${stance}` : ""})`;
    };
    const active = live("skills").filter((r) => r.kind !== "support" && gives(r));
    const byGem = active.filter((r) => r.source === "gem").map((r) => String(r.name));
    const other = active.filter((r) => r.source !== "gem").map((r) => `${where(r)}, ${r.source === "weapon" ? "granted by the weapon" : r.source === "ascendancy" ? "an ascendancy skill" : `a ${r.source} skill`}`);
    const supports = live("skills").filter((r) => r.kind === "support");
    const giving = supports.filter(gives).map((r) => String(r.name));
    const passives = live("passives").filter((r) => r.access !== "oracle only");
    const passGiving = passives.filter(gives).map((r) => String(r.name));
    const n = compact ? 6 : 10;
    const removedGems = this.tables.skills.filter((r) => r.removed && r.kind === "support" && /bleed|incision/i.test(String(r.stats ?? ""))).map((r) => String(r.name));
    const lines = [`Where Bleeding can come from today (from the game data's rows that can still be had${removedGems.length ? `; these removed gems can't be obtained: ${list(removedGems, 6)}` : ""}):`];
    lines.push(`- Skill gems that inflict it: ${byGem.length ? list(byGem, n) : "none"}. Granted by something else: ${other.length ? other.join("; ") : "none"}.`);
    lines.push(
      giving.length
        ? `- Support gems that give it: ${list(giving, n)}.`
        : `- Support gems: none that can still be obtained gives Bleeding or a chance to inflict it. Don't suggest a support to "add" bleed${compact ? "" : `. Ones that only scale bleed that is already there: ${list(supports.filter(scales).map((r) => String(r.name)), n)}`}.`,
    );
    lines.push(passGiving.length ? `- Passives that give it: ${list(passGiving, n)}.` : `- Passives: none gives it${compact ? "" : `. Ones that only scale it: ${list(passives.filter(scales).map((r) => String(r.name)), n)}`}.`);
    if (this.extras) {
      const impl = this.extras.implicits.filter((x) => /chance to inflict bleed|inflict bleeding/i.test(x.text)).map((i) => `${i.classes.join("/")} (${i.text})`);
      lines.push(`- Weapon implicits: ${impl.length ? impl.join("; ") : "none"}.`);
      lines.push(this.extras.bleedChanceMods ? `- Random item modifiers with a chance to inflict it: ${this.extras.bleedChanceMods}.` : "- Random item modifiers (prefixes, suffixes, desecrated): none gives a chance to inflict it.");
    }
    return lines.join("\n");
  }

  /**
   * For a persistent buff the game recommends nothing for (most ascendancy buffs): the supports made for such skills. Each adds
   * an effect of its own while the buff is on and reserves Spirit, which is easy to miss when looking for "more damage".
   */
  private buffSupports(row: Row): string {
    const has = (r: Row, field: string): string[] => (Array.isArray(r[field]) ? (r[field] as string[]) : []);
    const tags = has(row, "tags");
    if (row.kind === "support" || has(row, "recommendedSupports").length || !tags.includes("Buff") || !tags.includes("Persistent")) return "";
    const fits = this.rows("skills").filter((s) => !s.removed && s.kind === "support" && typeof s.spirit === "number" && has(s, "appliesTo").join() === "Persistent,Buff,AND");
    if (!fits.length) return "";
    const what = (s: Row): string => String(s.description ?? "").replace(/^Supports Persistent Buff Skills, /i, "").replace(/\s+while the (Supported )?Skill is active\.?/i, "").split(/(?<=\.)\s/)[0]!.slice(0, 120);
    return `\nThe game recommends no supports for it, but these are made for Persistent Buff Skills like this one, and each reserves extra Spirit. Suggest from these what fits the player's build and spare Spirit:\n${fits.map((s) => `- ${s.name} (${s.spirit} Spirit): ${what(s)}`).join("\n")}`;
  }

  // ------------------------------------------------------------ checks

  private checkTable(name: string): TableName {
    const key = String(name ?? "").toLowerCase();
    const table = TABLE_NAMES.find((t) => t === key);
    if (!table) throw new Error(`Unknown table "${name}". Tables: ${TABLE_NAMES.join(", ")}.`);
    return table;
  }

  private checkField(table: TableName, field: string): string {
    const fields = TABLE_DEFS[table].fields;
    const key = String(field ?? "");
    const found = Object.keys(fields).find((f) => f.toLowerCase() === key.toLowerCase());
    if (!found) throw new Error(`Table ${table} has no field "${field}". Fields: ${Object.keys(fields).join(", ")}.`);
    return found;
  }

  private checkCondition(table: TableName, c: Condition): Condition {
    if (!c || typeof c !== "object") throw new Error("Each where entry needs field, op and value.");
    const op = OPS.find((o) => o.toLowerCase() === String(c.op ?? "").toLowerCase());
    if (!op) throw new Error(`Unknown op "${String(c.op)}". Ops: ${OPS.join(", ")}.`);
    const field = this.checkField(table, c.field);
    const def: FieldDef = (TABLE_DEFS[table].fields as Record<string, FieldDef>)[field]!;
    if (op === "isEmpty" || op === "hasValue") return { field, op };
    // "equals" with nothing (a model's way of asking for "no ascendancy") means the field is empty.
    if (op === "equals" && (c.value === undefined || c.value === null || c.value === "") && def.type !== "boolean" && def.type !== "number") return { field, op: "isEmpty" };
    if (op === "isTrue") {
      if (def.type !== "boolean") throw new Error(`isTrue needs a yes/no field, and ${field} is ${def.type}. Use equals or contains.`);
      return { field, op };
    }
    if (c.value === undefined || c.value === null || c.value === "") throw new Error(`The condition on ${field} needs a value.`);
    if ((op === "atLeast" || op === "atMost") && (def.type !== "number" || Number.isNaN(Number(c.value)))) {
      throw new Error(`${op} needs a number field and a number: ${field} is ${def.type}${def.type === "number" ? ` and ${String(c.value)} isn't a number` : ""}.`);
    }
    if (op === "contains" && (def.type === "number" || def.type === "boolean")) throw new Error(`contains works on text and list fields; ${field} is ${def.type}. Use equals.`);
    return { field, op, value: c.value };
  }

  private matches(table: TableName, row: Row, c: Condition): boolean {
    const def = (TABLE_DEFS[table].fields as Record<string, FieldDef>)[c.field]!;
    const v = row[c.field];
    switch (c.op) {
      case "isTrue":
        return v === true;
      case "isEmpty":
        return isEmpty(v);
      case "hasValue":
        return !isEmpty(v);
      case "atLeast":
        return typeof v === "number" && v >= Number(c.value);
      case "atMost":
        return typeof v === "number" && v <= Number(c.value);
      case "equals": {
        if (def.type === "boolean") return v === (c.value === true || String(c.value).toLowerCase() === "true" || String(c.value).toLowerCase() === "yes");
        if (def.type === "number") return typeof v === "number" && v === Number(c.value);
        if (Array.isArray(v)) return v.some((x) => nameKey(x) === nameKey(String(c.value)));
        return typeof v === "string" && nameKey(v) === nameKey(String(c.value));
      }
      case "contains": {
        const want = String(c.value).toLowerCase();
        const wantKey = nameKey(String(c.value));
        const has = (s: string): boolean => s.toLowerCase().includes(want) || (wantKey !== "" && nameKey(s).includes(wantKey));
        return Array.isArray(v) ? v.some(has) : typeof v === "string" && has(v);
      }
    }
  }

  // ------------------------------------------------------------ the first search

  /** The names of the tables' entries found in a text, longest first where they overlap, strong ones (not everyday words) first. */
  private hitsIn(question: string, strongOnly = false): Array<{ start: number; end: number; entries: Entry[]; alias: boolean; strong: boolean }> {
    const words = nameTokens(question);
    const asksWhat = /\b(what('s| is| are| does| do)|whats|define|meaning of|explain|how (does|do)|tell me about)\b/i.test(question);
    type Hit = { start: number; end: number; entries: Entry[]; alias: boolean; strong: boolean };
    // "my stun threshold" is the player's; "enemy stun threshold" is the monster's; with neither, both are shown.
    const mine = /\b(my|me|mine|i|i'm|im|our)\b/i.test(question);
    const theirs = /\b(enemy|enemies|monster|monsters|boss|bosses|mob|mobs)\b/i.test(question);
    const hits: Hit[] = [];
    for (let i = 0; i < words.length; i++) {
      for (const cand of this.starts.get(words[i]!) ?? []) {
        if (!cand.words.every((w, k) => words[i + k] === w)) continue;
        // Affix names ("Runner's", "of the Brute") are everyday words: they are looked up by name or searched, never found in a question.
        let entries = cand.entries.filter((e) => e.table !== "mods");
        if (!entries.length) continue;
        // A removed gem that shares its name with something live is not the thing the player means; one that stands alone is named.
        if (entries.some((e) => e.row.removed)) {
          const live = entries.filter((e) => !e.row.removed);
          if (live.length) entries = live;
          else if (cand.words.length === 1 && !asksWhat && !/\b(gem|gems|support|supports|socket|sockets)\b/i.test(question)) continue;
        }
        // Small passives ("Attack Speed", "Armour and Evasion") are named in passing far more than asked about.
        if (entries.every((e) => e.table === "passives" && (e.row.kind === "small" || e.row.kind === "jewel socket")) && !asksWhat) continue;
        if (cand.qualified && (mine || theirs)) {
          // Enemy words win over "I": "how do I lower a boss's stun threshold" is about the boss.
          const wanted = entries.filter((e) => QUALIFIERS_PLAYER.has(nameTokens(String(e.row.name))[0]!) === !theirs);
          if (wanted.length) entries = wanted;
        }
        hits.push({ start: i, end: i + cand.words.length, entries, alias: cand.alias, strong: !isEveryday(cand.words) });
      }
    }
    // The longest name wins where names overlap ("War Banner" over "banner"; "Brutality II" over "brutality").
    hits.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
    const taken: Hit[] = [];
    for (const h of hits) {
      if (taken.some((t) => h.start < t.end && t.start < h.end)) continue;
      if (!h.strong && (strongOnly || !asksWhat)) continue;
      taken.push(h);
    }
    taken.sort((a, b) => Number(b.strong) - Number(a.strong) || a.start - b.start);
    return taken;
  }

  /** The uncut gem rows a "where / what area level does level N drop" question is about: every kind unless it names one. */
  private uncutRows(question: string): Row[] {
    if (!/\buncut\b/i.test(question) || !/\b(drop\w*|areas?|zones?|where|when|start\w*|farm\w*)\b/i.test(question)) return [];
    const m = /\b(?:level|lvl)\s*(\d{1,2})\b|\b(\d{1,2})\s+uncut\b/i.exec(question);
    if (!m) return [];
    const level = Number(m[1] ?? m[2]);
    const kinds = ["skill", "spirit", "support"].filter((k) => new RegExp(`\\b${k}\\b`, "i").test(question));
    return this.tables.uncut_gems.filter((r) => r.gemLevel === level && (!kinds.length || kinds.includes(String(r.gem))));
  }

  /**
   * Entries whose names appear in the question, as short text for the model's first message (decision 0022).
   * A name made only of everyday words ("Pin", "Deep Cuts", "Spirit") counts only when the question asks what it is.
   */
  contextFor(question: string, o: { maxEntries?: number; maxChars?: number; prior?: string[]; itemTexts?: string[] } = {}): GameContext | undefined {
    const words = nameTokens(question);
    const taken = this.hitsIn(question);
    const maxEntries = o.maxEntries ?? 4;
    const maxChars = o.maxChars ?? 1800;
    const parts: string[] = [];
    const names: Array<{ table: TableName; name: string }> = [];
    /** Keyword definitions already in the context (an item brings the ones its description links to). */
    const shown = new Set<string>();
    let used = 0;
    for (const h of taken) {
      for (const e of h.entries.slice(0, h.alias ? 3 : 2)) {
        if (names.length >= maxEntries) break;
        const sources = e.table === "keywords" ? this.sourcesBlock(e.row, true) : "";
        if (e.table === "keywords") shown.add(String(e.row.name));
        const text = `${compactEntry(e.table, e.row)}${sources ? `\n${sources}` : ""}${e.table === "items" ? this.itemTerms(e.row, shown) : ""}${e.table === "skills" && /support/i.test(question) ? this.buffSupports(e.row) : ""}`;
        // A keyword's definition is what the answer stands on: it is never left out for room, and never cut.
        if (used + text.length > maxChars && parts.length && e.table !== "keywords") continue;
        parts.push(text);
        names.push({ table: e.table, name: String(e.row.name) });
        used += text.length;
      }
    }
    // Items the player holds (an attached currency item, say): the item itself with the definitions of the terms it links to, and the keywords its own text names.
    // These come from what is held, not from the question: a follow-up keeps them because the held items stay in the conversation.
    let fromItems = 0;
    for (const raw of o.itemTexts ?? []) {
      // The header lines ("Rarity: Currency", "Stack Size: 1/20") name keywords of their own that say nothing about this item.
      const text = raw
        .split(/\r?\n/)
        .filter((l) => !/^\s*(Item Class|Rarity|Stack Size|Requires?|Item Level|Quality|Sockets?|Level|Limited to|Area Level|Waystone Tier):/i.test(l))
        .join("\n");
      for (const h of this.hitsIn(text, true)) {
        const e = h.entries.find((x) => x.table === "items" || x.table === "keywords");
        if (!e || fromItems >= 4 || shown.has(String(e.row.name)) || names.some((n) => n.table === e.table && n.name === String(e.row.name))) continue;
        const entry = `${compactEntry(e.table, e.row)}${e.table === "items" ? this.itemTerms(e.row, shown) : ""}`;
        if (e.table === "keywords") shown.add(String(e.row.name));
        parts.push(entry);
        names.push({ table: e.table, name: String(e.row.name) });
        used += entry.length;
        fromItems++;
      }
    }
    // "Where do level 9 uncut gems drop": the question names no row, so the rows of that level are found here.
    for (const row of this.uncutRows(question)) {
      if (names.some((n) => n.table === "uncut_gems" && n.name === String(row.name))) continue;
      const entry = compactEntry("uncut_gems", row);
      parts.push(entry);
      names.push({ table: "uncut_gems", name: String(row.name) });
      used += entry.length;
    }
    // "What's the best route on the atlas tree": the whole tree in short, so the answer starts from what is there.
    if (asksAboutAtlasTree(question)) {
      const overview = this.atlasOverview(o.maxChars && o.maxChars > 3500 ? o.maxChars : 3500);
      if (overview) {
        parts.push(overview);
        names.push({ table: "atlas_passives", name: "Atlas tree overview" });
        used += overview.length;
      }
    }
    // A follow-up that leans on the conversation: the names of the earlier questions come after the question's own, one entry each.
    for (const text of o.prior ?? []) {
      for (const h of this.hitsIn(text, true)) {
        const e = h.entries[0];
        if (!e || names.length >= maxEntries + fromItems || names.some((n) => n.table === e.table && n.name === String(e.row.name))) continue;
        const entry = `${compactEntry(e.table, e.row)}${e.table === "items" ? this.itemTerms(e.row, shown) : ""}`;
        if (e.table === "keywords") shown.add(String(e.row.name));
        if (used + entry.length > maxChars && parts.length && e.table !== "keywords") continue;
        parts.push(entry);
        names.push({ table: e.table, name: String(e.row.name) });
        used += entry.length;
      }
    }
    // Rules have names players don't know ("Kalguuran Support Gem Limit"), so a keyword mostly covered by the question counts too.
    for (const row of this.nearKeywords(words)) {
      if (names.length >= maxEntries || names.some((n) => n.table === "keywords" && n.name === row.name)) continue;
      const text = compactEntry("keywords", row);
      if (used + text.length > maxChars) continue;
      parts.push(text);
      names.push({ table: "keywords", name: String(row.name) });
      used += text.length;
    }
    return parts.length ? { text: parts.join("\n"), entries: names, version: this.gameVersion } : undefined;
  }

  /**
   * The atlas tree in short: the notables and keystones of the main tree with what each does and what it costs to reach from the main start, and the
   * subtrees by name. Costs are counted from the start (the player's own nodes aren't known). Capped, with a count of what was left out.
   */
  atlasOverview(cap: number): string {
    const routes = this.trees.atlas;
    if (!routes) return "";
    const rows = new Map(this.tables.atlas_passives.map((r) => [nameKey(String(r.name)), r]));
    const reach = routes.reachFrom("Main");
    const main = reach
      .filter((r) => r.node.kind !== "small" && (r.node.area === "" || r.node.area === "main"))
      .sort((a, b) => Number(b.node.kind === "keystone") - Number(a.node.kind === "keystone") || a.cost - b.cost);
    const lines = [
      `Atlas tree overview (game data ${this.gameVersion}; the points are what it costs to reach each from the main start, counted by the tables: the player's own allocated nodes aren't known, so use route and near for exact routes between two nodes). Main tree: ${reach.filter((r) => !r.node.area).length + 1} nodes in all. Keystones first, then notables, nearest first:`,
    ];
    let used = lines[0]!.length;
    let shown = 0;
    for (const { node, cost } of main) {
      const text = String(rows.get(nameKey(node.name))?.text ?? "");
      const line = `- ${node.name} (${node.kind}, ${cost}): ${clip(text, 70)}`;
      if (used + line.length > cap - 600) break;
      lines.push(line);
      used += line.length + 1;
      shown++;
    }
    if (shown < main.length) lines.push(`(${main.length - shown} more notables and keystones in the main tree: query atlas_passives with subtree = main)`);
    const subtrees = [...new Set(this.tables.atlas_passives.map((r) => String(r.subtree)))].filter((s) => s !== "main");
    lines.push(`Subtrees, each with its own start: ${subtrees.map((s) => `${s} (${this.tables.atlas_passives.filter((r) => r.subtree === s).length} nodes)`).join(", ")}. Ask for one with atlas_passives where subtree equals its name, or route to a node in it.`);
    return lines.join("\n");
  }

  /** Whether a name is a row (or a choice option) of any table: for checking the names an answer used. */
  hasName(name: string): boolean {
    const key = nameKey(name);
    if (!key) return false;
    if (this.byName.has(key)) return true;
    return this.tables.atlas_passives.some((r) => Array.isArray(r.options) && (r.options as string[]).some((o) => nameKey(o) === key)) || this.tables.passives.some((r) => Array.isArray(r.options) && (r.options as string[]).some((o) => nameKey(o) === key));
  }

  /** The definitions of the game terms an item's description links to, whole (a definition is what the answer stands on), for those not shown yet. */
  private itemTerms(row: Row, shown: Set<string>): string {
    const terms = (Array.isArray(row.keywords) ? (row.keywords as string[]) : []).filter((k) => !shown.has(k));
    const defs = terms.map((k) => this.find(k, "keywords")[0]?.row).filter((r): r is Row => !!r);
    for (const r of defs) shown.add(String(r.name));
    return defs.length
      ? `\nThe game's own definitions of the terms it uses (the game's text is right where a wiki page differs):\n${defs.map((r) => `- ${r.name}: ${String(r.definition)}`).join("\n")}`
      : "";
  }

  /** Keywords of three or more words, most of them in the question and at least one of those not an everyday word. Best two. */
  private nearKeywords(question: string[]): Row[] {
    const asked = new Set(question);
    return this.tables.keywords
      .map((row) => {
        const term = [...new Set(nameTokens(String(row.name)))];
        const found = term.filter((w) => asked.has(w));
        const share = found.length / term.length;
        return { row, score: term.length >= 3 && share >= 0.7 && found.some((w) => w.length > 3 && !EVERYDAY.has(w)) ? share : 0 };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2)
      .map((x) => x.row);
  }
}

/** Leading words of keyword names that players leave out. */
const QUALIFIERS = new Set(["player", "monster", "enemy"]);
const QUALIFIERS_PLAYER = new Set(["player"]);

/** How many of a skill's recommended supports a lookup describes. */
const RECOMMENDED_SHOWN = 10;

const DRAWBACK = /\b(less|reduced|slower|fewer|lower|longer delay|cannot|can't)\b/i;
const BENEFIT = /\b(cost|cooldown|reservation|recovery|requirement|delay|time)\b/i;

/**
 * One short line about a support: what it does, what it costs (its drawbacks and its cost multiplier), from the game's own
 * level-independent text. A "less" or "reduced" effect is a drawback, unless it is on a cost, which is a benefit.
 */
export function supportSummary(support: Row): string {
  const parts = String(support.stats ?? "")
    .split(/;\s*/)
    .map((p) => p.trim().replace(/^Supported Skills\s+(?:have\s+|deal\s+)?/i, ""))
    .filter(Boolean);
  const bad = parts.filter((p) => DRAWBACK.test(p) && !BENEFIT.test(p));
  const good = parts.filter((p) => !bad.includes(p));
  const cost = typeof support.costMultiplier === "number" && support.costMultiplier !== 100 ? `cost multiplier ${support.costMultiplier}%` : "";
  const text = good.length ? good.join("; ") : String(support.description ?? "").replace(/^Supports\s+/i, "").split(/(?<=\.)\s/)[0]!.slice(0, 140);
  return `${text || "no description"}${bad.length ? `. Drawback: ${bad.join("; ")}` : ""}${cost ? `. ${cost}` : ""}`.slice(0, 260);
}

export interface GameContext {
  text: string;
  entries: Array<{ table: TableName; name: string }>;
  version: string;
}

// ---------------------------------------------------------------- compact entries for the first search

const clip = (text: string, n: number): string => (text.length > n ? `${text.slice(0, n).replace(/\s+\S*$/, "")}...` : text);

/** One short line or two about a row: what the model most likely needs to answer a question that names it. */
export function compactEntry(table: TableName, row: Row): string {
  const name = String(row.name);
  const list = (v: Cell | undefined): string => (Array.isArray(v) ? v.join(", ") : "");
  switch (table) {
    case "skills": {
      const kind = row.kind === "support" ? "support gem" : row.kind === "spirit" ? "spirit gem" : "skill gem";
      const head = `- ${name}${row.removed ? ` [REMOVED FROM THE GAME in ${row.removed}, can't be obtained: say so first, don't offer it]` : ""} (${kind}, ${row.color}, needs ${String(row.attribute)}${list(row.tags) ? `; ${list(row.tags)}` : ""}): ${clip(String(row.description ?? ""), 200)}`;
      const facts = [
        row.stats ? `Effect: ${clip(String(row.stats), 260)}` : "",
        row.cost ? `Cost: ${row.cost}` : "",
        row.reservation ? `Reserves: ${row.reservation}` : "",
        row.costMultiplier ? `Cost multiplier ${row.costMultiplier}%` : "",
        list(row.appliesTo) ? `Supports: ${list(row.appliesTo)}` : "",
        list(row.recommendedSupports) ? `Recommended supports: ${(row.recommendedSupports as string[]).slice(0, 8).join(", ")}${(row.recommendedSupports as string[]).length > 8 ? ", ..." : ""}` : "",
      ].filter(Boolean);
      return facts.length ? `${head} ${facts.join(". ")}.` : head;
    }
    case "areas":
      return `- ${name} (${row.kind === "league" ? `league mechanic area${row.mechanic ? ` of ${String(row.mechanic)}` : ""}, not a campaign area` : `${row.kind} area`}${row.act ? `, act ${row.act}` : ""}, level ${row.level}${row.waypoint ? ", has a waypoint" : ""}${row.town ? ", town" : ""})${list(row.connections) ? `: connects to ${list(row.connections)}` : ""}`;
    case "keywords":
      return `- ${name}${row.removed ? ` [REMOVED FROM THE GAME in ${row.removed}, can't be obtained: ${row.removedNote ?? ""}. Say so first, and don't offer it as a source]` : ""} (game keyword): ${clip(String(row.definition), 2000)}`;
    case "uniques":
      return `- ${name}${row.removed ? ` [REMOVED FROM THE GAME in ${row.removed}, can't be obtained: say so first]` : ""} (unique ${String(row.class)}${row.base ? `, ${String(row.base)}` : ""}${row.source ? `; ${String(row.source)}` : ""})${list(row.implicits) || list(row.mods) ? `: ${[...((row.implicits as string[]) ?? []), ...((row.mods as string[]) ?? [])].join("; ")}` : "; the game data has no modifiers for it"}`;
    case "emotions":
      return `- ${name} (liquid emotion, ${row.tier} tier, drops from level ${row.dropLevel ?? "?"}${row.ancientName ? `; Time-Lost version: ${row.ancientName}` : ""}): ${clip(String(row.effect ?? ""), 200)}`;
    case "passives":
      return `- ${name} (${row.ascendancy ? `${row.ascendancy} ascendancy ` : ""}${row.kind}${row.parent ? ` of ${String(row.parent)}` : ""}${row.access === "oracle only" ? ", ORACLE ONLY: a hidden passive only an Oracle with The Unseen Path can take" : row.access === "off the tree" ? ", NOT ON THE TREE: an instil-exclusive notable (ordinary tree notables can be instilled too)" : ""})${row.text ? `: ${clip(String(row.text), 220)}` : ": effect text not in the game data"}`;
    case "ascendancies":
      return `- ${name} (${row.class} ascendancy; ${row.passiveCount ?? row.notableCount} passives: ${clip(list(row.passives ?? row.notables), 900)}. Look up its passives by filtering passives on ascendancy = ${name}: the list there is complete)`;
    case "atlas_passives":
      return `- ${name} (atlas ${row.kind}, ${row.subtree === "main" ? "main tree" : `${row.subtree} subtree`})${row.text ? `: ${clip(String(row.text), 400)}` : ": no effect text in the game data"}${list(row.options) ? `. Options: ${list(row.options)}` : ""}`;
    case "items":
      return `- ${name} (item, ${row.class}; the game's own text, which is right where a wiki page differs): ${clip(String(row.description ?? ""), 500)}${row.directions ? ` How to use it: ${row.directions}` : ""}`;
    case "mods":
      return `- ${name} (${row.kind === "desecrated" ? "desecrated " : ""}${row.generation}, modifier level ${row.level}): ${row.text}. Rolls on ${list(row.classes)}`;
    case "uncut_gems": {
      const first = list(row.firstAreas);
      return `- ${name}: starts dropping at area level ${row.areaLevel} (dropped at area levels ${row.areaLevels})${row.earliestLeagueArea ? `; earlier: ${String(row.earliestLeagueArea)}, say it too, with its mechanic` : ""}${first ? `; first campaign areas that high: ${first}` : ""}${row.note ? `. ${row.note}` : ""}`;
    }
    case "classes":
      return `- ${name} (class; starts with ${row.strength} Str, ${row.dexterity} Dex, ${row.intelligence} Int; ascendancies: ${list(row.ascendancies)})`;
    case "augments":
      return `- ${name}${row.removed ? ` [REMOVED FROM THE GAME in ${row.removed}, can't be obtained: say so first]` : ""} (${String(row.type)}${row.requiredLevel ? `, level ${row.requiredLevel}` : ""}): ${clip(String(row.effects ?? ""), 260)}`;
  }
}

/**
 * Everyday English words and the game's most common ones. A name made only of these ("Pin", "Deep Cuts", "Armour Break") is
 * mentioned by accident often enough that it is shown only when the question asks what the thing is.
 */
const EVERYDAY = new Set(
  (
    "a about above across add after again against all also always am an and any are around as at away back bad base be because been before being below best better big bit both break burn but by call can cast chance charge " +
    "chaos check class clear close cold come cost could count cut damage dark deep did do does done down drop each early easy end enough even ever every evasion fast few find fire first fix for found free from full gain game gem get give go good got " +
    "great ground had has have he heal heavy her here high hit hits hold how i if in into is it its jump just keep kill know large last late less let life light like little long look lose lot love low made make man many mana may me " +
    "mean might mind more most move much must my near need never new next no not now of off often old on once one only open or other our out over own pack pass perfect pick pin place play point power pull push put quick rage rapid rare " +
    "ready real right rise run said same save say see set she should show side since skill slow small so some soul spell spirit stack start stay step still stone stop storm strike strong such support sure swing take tell than that the their " +
    "them then there these they thing think this those through time to too top total touch try turn two under until up us use used very want was water way we well were what when where which while who why will wind with without work would " +
    "year yes yet you your stun freeze shock ignite armour ward shield flask charm ring amulet belt boots gloves helmet sword bow staff axe mace dagger spear wand flame frost bolt orb nova blast wave arrow shot trap totem mark curse aura buff herald " +
    "banner link guard mastery blessing ancestor ancestral sacrifice grace rush surge empower infuse infusion barrier ward rune core idol"
  )
    .split(/\s+/)
    .map(stem),
);

function isEveryday(words: string[]): boolean {
  if (words.length === 1 && words[0]!.length < 4) return true;
  return words.every((w) => EVERYDAY.has(w) || /^\d+$/.test(w));
}
