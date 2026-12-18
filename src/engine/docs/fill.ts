import type { GameDataIndex } from "../data/gamedata";
import type { BaseItem } from "../data/types";
import { OPS, type Condition, type GameTables } from "../data/tablesQuery";
import { TABLE_DEFS, type TableName } from "../data/tables";
import { dataClassOf, marketClasses } from "../market/market";
import { MAX_ROWS, type CellValue } from "./types";
import type { ColumnSpec, Fail } from "./docs";

// Rows built in code from the game data (decision 0030): the model says which, the app lists them all. The model never types a list of
// names it was given by a tool, so a list of 150 bases is 150 real bases, in the order asked for.

export interface Filled {
  columns: ColumnSpec[];
  rows: Array<Record<string, CellValue>>;
  /** The column a row's Copy button copies. */
  copyColumn: string;
  /** The column the rows are grouped by, when they are (the bases, by attribute). */
  groupColumn?: string;
  /** "Game data 1.0.0.4". */
  source: string;
  /** Said to the model: what the rows are and how they are ordered. */
  note: string;
}

export interface FillInput {
  source?: unknown;
  // bases
  item_class?: unknown;
  attributes?: unknown;
  first?: unknown;
  min_level?: unknown;
  max_level?: unknown;
  columns?: unknown;
  // a game data table
  table?: unknown;
  where?: unknown;
  fields?: unknown;
  sort?: unknown;
  limit?: unknown;
}

// ---------- attributes ----------

const ORDER = ["str", "str_dex", "dex", "str_int", "dex_int", "int", "str_dex_int", ""];
const LABEL: Record<string, string> = {
  str: "Strength",
  dex: "Dexterity",
  int: "Intelligence",
  str_dex: "Strength/Dexterity",
  str_int: "Strength/Intelligence",
  dex_int: "Dexterity/Intelligence",
  str_dex_int: "All three",
  "": "None",
};

/** "Strength/Dexterity", "str dex", "str_dex", "Str/Dex armour": the key of the pair or single attribute it means, or undefined. */
export function attributeKey(text: string): string | undefined {
  const words = text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const found = new Set<string>();
  for (const w of words) {
    if (w.startsWith("str")) found.add("str");
    else if (w.startsWith("dex")) found.add("dex");
    else if (w.startsWith("int")) found.add("int");
    else if (w === "all" || w === "three") return "str_dex_int";
    else if (w === "none" || w === "no") return "";
  }
  if (!found.size) return undefined;
  return ["str", "dex", "int"].filter((a) => found.has(a)).join("_");
}

/** The attributes a base asks for: its armour type when it has one, else what it requires, else none. */
export function attributesOf(b: BaseItem): string {
  const tag = b.tags.find((t) => /^(?:str|dex|int)(?:_(?:str|dex|int))*_armour$/.test(t));
  if (tag) return tag.replace(/_armour$/, "");
  const r = b.requirements;
  return [r.str > 0 ? "str" : "", r.dex > 0 ? "dex" : "", r.int > 0 ? "int" : ""].filter(Boolean).join("_");
}

const attributeList = (raw: unknown, what: string): string[] | Fail => {
  const list = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  const out: string[] = [];
  for (const x of list) {
    const key = attributeKey(String(x));
    if (key === undefined) return { error: `${what}: "${String(x)}" is not an attribute. Use Strength, Dexterity, Intelligence or a pair such as Strength/Dexterity.` };
    out.push(key);
  }
  return out;
};

// ---------- bases ----------

type Col = { key: string; label: string; type: "text" | "number"; of: (b: BaseItem, index: GameDataIndex) => CellValue };
const COLS: Col[] = [
  { key: "name", label: "Name", type: "text", of: (b) => b.name },
  { key: "level", label: "Level", type: "number", of: (b) => b.requirements.level },
  { key: "type", label: "Type", type: "text", of: (b) => LABEL[attributesOf(b)] ?? "None" },
  { key: "str", label: "Str", type: "number", of: (b) => b.requirements.str },
  { key: "dex", label: "Dex", type: "number", of: (b) => b.requirements.dex },
  { key: "int", label: "Int", type: "number", of: (b) => b.requirements.int },
  { key: "armour", label: "Armour", type: "number", of: (b) => b.props.armour || null },
  { key: "evasion", label: "Evasion", type: "number", of: (b) => b.props.evasion || null },
  { key: "energy_shield", label: "ES", type: "number", of: (b) => b.props.energyShield || null },
  { key: "block", label: "Block %", type: "number", of: (b) => b.props.block || null },
  { key: "damage", label: "Damage", type: "text", of: (b) => (b.props.physMax ? `${b.props.physMin}-${b.props.physMax}` : "") },
  { key: "speed", label: "Attacks/s", type: "number", of: (b) => (b.props.attackTime ? Math.round(100000 / b.props.attackTime) / 100 : 0) },
  { key: "crit", label: "Crit %", type: "number", of: (b) => (b.props.crit ? b.props.crit / 100 : 0) },
  { key: "implicit", label: "Implicit", type: "text", of: (b, i) => b.implicits.map((id) => i.data.implicits[id] ?? "").filter(Boolean).join(" / ").slice(0, 160) },
];

const ARMOUR_COLS = ["name", "level", "type", "armour", "evasion", "energy_shield"];
const WEAPON_COLS = ["name", "level", "type", "damage", "speed", "crit"];
const PLAIN_COLS = ["name", "level", "type"];

/** Every base of a class (not the runeforged ones: they are special drops), with what is asked for. Any base can drop as Normal, so there is no rarity to filter on. */
export function fillBases(index: GameDataIndex, input: FillInput): Filled | Fail {
  const named = typeof input.item_class === "string" ? input.item_class.trim() : "";
  const cls = named ? dataClassOf(index, named) : undefined;
  if (!cls) return { error: `${named ? `Unknown item_class "${named}". ` : "item_class is required. "}Classes: ${marketClasses(index).join(", ")}.` };
  const only = attributeList(input.attributes, "attributes");
  if ("error" in only) return only;
  const first = attributeList(input.first, "first");
  if ("error" in first) return first;
  const min = typeof input.min_level === "number" ? input.min_level : undefined;
  const max = typeof input.max_level === "number" ? input.max_level : undefined;
  let bases = index.data.bases.filter((b) => b.itemClass === cls && !b.tags.includes("runeforged"));
  const total = bases.length;
  if (only.length) bases = bases.filter((b) => only.includes(attributesOf(b)));
  if (min !== undefined) bases = bases.filter((b) => b.requirements.level >= min);
  if (max !== undefined) bases = bases.filter((b) => b.requirements.level <= max);
  if (!bases.length) return { error: `No ${cls} base matches (the game data has ${total} ${cls} bases).` };
  // Groups in the asked order, then the rest in the usual one; inside a group by level, then name.
  const order = [...first, ...ORDER.filter((k) => !first.includes(k))];
  bases = [...bases].sort((a, b) => order.indexOf(attributesOf(a)) - order.indexOf(attributesOf(b)) || a.requirements.level - b.requirements.level || a.name.localeCompare(b.name));
  if (bases.length > MAX_ROWS) return { error: `${bases.length} bases match; a document holds at most ${MAX_ROWS}. Narrow it with attributes, min_level or max_level.` };
  const shape = bases.some((b) => b.props.physMax) ? WEAPON_COLS : bases.some((b) => b.props.armour || b.props.evasion || b.props.energyShield) ? ARMOUR_COLS : PLAIN_COLS;
  const wanted = Array.isArray(input.columns) && input.columns.length ? input.columns.map((c) => String(c).toLowerCase().replace(/[^a-z]+/g, "_")) : shape;
  const unknown = wanted.find((k) => !COLS.some((c) => c.key === k));
  if (unknown) return { error: `Unknown base column "${unknown}". Columns: ${COLS.map((c) => c.key).join(", ")}.` };
  const cols = ["name", ...wanted.filter((k) => k !== "name")].map((k) => COLS.find((c) => c.key === k)!);
  const groups = [...new Set(bases.map(attributesOf))].map((k) => `${LABEL[k] ?? k} ${bases.filter((b) => attributesOf(b) === k).length}`);
  return {
    columns: cols.map((c) => ({ name: c.label, type: c.type })),
    rows: bases.map((b) => Object.fromEntries(cols.map((c) => [c.label, c.of(b, index)]))),
    copyColumn: "Name",
    ...(groups.length > 1 && cols.some((c) => c.key === "type") ? { groupColumn: "Type" } : {}),
    source: `Game data ${index.data.gameVersion}`,
    note: `${bases.length} ${cls} bases (runeforged left out; every one can drop as Normal), in this order: ${groups.join(", ")}; inside a group by level.`,
  };
}

// ---------- a game data table ----------

const conditions = (raw: unknown): Condition[] | Fail => {
  if (raw === undefined) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const out: Condition[] = [];
  for (const c of list) {
    const o = c as Partial<Condition>;
    if (!o || typeof o.field !== "string" || !OPS.includes(o.op as never)) return { error: 'where must be a list of {field, op, value}, as query_game_data takes it.' };
    out.push({ field: o.field, op: o.op!, ...(o.value !== undefined ? { value: o.value } : {}) });
  }
  return out;
};

export function fillTable(tables: GameTables, input: FillInput): Filled | Fail {
  const table = typeof input.table === "string" ? input.table.trim().toLowerCase() : "";
  const def = TABLE_DEFS[table as TableName];
  if (!def) return { error: `fill.table "${String(input.table ?? "")}" is unknown. Tables: ${Object.keys(TABLE_DEFS).join(", ")}.` };
  const where = conditions(input.where);
  if ("error" in where) return where;
  let picked: { rows: Array<Record<string, unknown>>; fields: string[] };
  try {
    picked = tables.select(table, where, typeof input.sort === "string" ? input.sort : undefined) as typeof picked;
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  const wanted = Array.isArray(input.fields) && input.fields.length ? input.fields.map(String) : ["name", ...(def.summary as readonly string[])];
  const fields: string[] = [];
  for (const w of wanted) {
    const f = picked.fields.find((x) => x.toLowerCase() === w.toLowerCase());
    if (!f) return { error: `Table ${table} has no field "${w}". Fields: ${picked.fields.join(", ")}.` };
    if (!fields.includes(f)) fields.push(f);
  }
  if (!fields.includes("name")) fields.unshift("name");
  const limit = typeof input.limit === "number" ? Math.max(1, Math.min(Math.trunc(input.limit), MAX_ROWS)) : MAX_ROWS;
  if (!picked.rows.length) return { error: `No row of ${table} matches.` };
  const label = (f: string): string => f.charAt(0).toUpperCase() + f.slice(1).replace(/([A-Z])/g, " $1");
  const cell = (v: unknown): CellValue => (Array.isArray(v) ? v.join(", ").slice(0, 200) : typeof v === "boolean" ? (v ? "yes" : "") : typeof v === "number" ? v : v === null || v === undefined ? null : String(v).slice(0, 200));
  const shown = picked.rows.slice(0, limit);
  const numeric = (f: string): boolean => (def.fields as Record<string, { type: string }>)[f]?.type === "number";
  return {
    columns: fields.map((f) => ({ name: label(f), type: numeric(f) ? "number" : "text" })),
    rows: shown.map((r) => Object.fromEntries(fields.map((f) => [label(f), cell(r[f])]))),
    copyColumn: "Name",
    source: `Game data ${tables.gameVersion}`,
    note: `${shown.length} of ${picked.rows.length} ${table} rows${shown.length < picked.rows.length ? ` (cut at ${limit})` : ""}, in the order of the query.`,
  };
}

export function fill(backends: { index?: GameDataIndex; tables?: GameTables }, input: unknown): Filled | Fail {
  const o = (input && typeof input === "object" ? input : {}) as FillInput;
  const source = typeof o.source === "string" ? o.source.toLowerCase() : "";
  if (source === "bases") return backends.index ? fillBases(backends.index, o) : { error: "The base item data isn't loaded on this PC." };
  if (source === "table") return backends.tables ? fillTable(backends.tables, o) : { error: "The game data tables aren't available on this PC." };
  return { error: 'fill.source must be "bases" (every base of an item class) or "table" (rows of a query_game_data table).' };
}
