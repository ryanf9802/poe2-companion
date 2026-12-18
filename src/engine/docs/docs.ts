import { computeDoc, formatValue, formulaProblem, type Computed } from "./formula";
import { MAX_COLUMNS, MAX_DOCS, MAX_ROWS, MAX_TEXT, type CellValue, type ColumnType, type Doc, type DocColumn, type DocKind, type DocRow } from "./types";

// What can be done to a thread's documents (decision 0030): the model's operations (create, update, read) and the player's (ticking). Pure and
// total: a refusal is an `error` with a reason the model can act on, never an exception.

export type Fail = { error: string };
export const failed = <T>(r: T | Fail): r is Fail => typeof r === "object" && r !== null && "error" in r && typeof (r as Fail).error === "string";

export interface ColumnSpec {
  name: string;
  type?: ColumnType;
  formula?: string;
  footer?: string;
}

const clean = (s: unknown, max = MAX_TEXT): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** A column spec as the model may write it: a name, or an object. */
export function columnSpecs(raw: unknown): ColumnSpec[] | Fail {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return { error: "columns must be a list of column names or {name, type, formula, footer}." };
  const out: ColumnSpec[] = [];
  for (const c of raw) {
    const spec: ColumnSpec | undefined =
      typeof c === "string" ? { name: clean(c, 60) } : c && typeof c === "object" && typeof (c as ColumnSpec).name === "string" ? { ...(c as ColumnSpec), name: clean((c as ColumnSpec).name, 60) } : undefined;
    if (!spec?.name) return { error: "Every column needs a name." };
    if (spec.type !== undefined && !["text", "number", "check"].includes(spec.type)) return { error: `Column "${spec.name}": type must be text, number or check.` };
    out.push(spec);
  }
  return out;
}

const toColumn = (s: ColumnSpec): DocColumn => ({
  name: s.name,
  type: s.type ?? (s.formula ? "number" : "text"),
  ...(s.formula ? { formula: s.formula.slice(0, 400) } : {}),
  ...(s.footer ? { footer: s.footer.slice(0, 400) } : {}),
});

const findColumn = (doc: Doc, name: unknown): number => {
  const want = clean(name, 60).toLowerCase();
  return want ? doc.columns.findIndex((c) => c.name.toLowerCase() === want) : -1;
};

/** The column holding a row's main text: the first that isn't a checkbox. */
export const mainColumn = (doc: Doc): number => Math.max(0, doc.columns.findIndex((c) => c.type !== "check"));
export const checkColumns = (doc: Doc): number[] => doc.columns.flatMap((c, i) => (c.type === "check" ? [i] : []));

/** The text a row's Copy button copies, or undefined when the document has no Copy buttons. */
export function copyText(doc: Doc, row: DocRow): string | undefined {
  const col = doc.copyColumn ? findColumn(doc, doc.copyColumn) : -1;
  if (col < 0) return undefined;
  const v = row.cells[col];
  return v === null || v === undefined || v === "" ? undefined : String(v);
}

// ---------- rows ----------

/** A cell value from what the model sent for a column: numbers for number columns, booleans for check columns, text otherwise. */
function cellFor(col: DocColumn, v: unknown): CellValue | Fail {
  if (v === null || v === undefined) return null;
  if (col.type === "check") return v === true || v === "true" || v === "yes" || v === 1;
  if (typeof v === "string" && v.trim().startsWith("=")) return v.trim().slice(0, 400);
  if (col.type === "number") {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
    if (v === "") return null;
    return { error: `"${String(v).slice(0, 40)}" is not a number for the number column "${col.name}" (start a formula with =).` };
  }
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return clean(v);
}

/** Rows from objects keyed by column name (a name that isn't a column is refused, so a typo doesn't lose data). */
export function rowsFromObjects(doc: Doc, raw: unknown): { cells: CellValue[] }[] | Fail {
  if (!Array.isArray(raw)) return { error: "rows must be a list of objects keyed by column name." };
  const out: { cells: CellValue[] }[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object" || Array.isArray(r)) return { error: `A row must be an object keyed by column name, like {"${doc.columns[mainColumn(doc)]?.name ?? "Name"}": "..."}.` };
    const cells: CellValue[] = doc.columns.map((c) => (c.type === "check" ? false : null));
    for (const [k, v] of Object.entries(r)) {
      const i = findColumn(doc, k);
      if (i < 0) return { error: `No column "${k}". Columns: ${doc.columns.map((c) => c.name).join(", ")}.` };
      const cell = cellFor(doc.columns[i]!, v);
      if (typeof cell === "object" && cell !== null) return cell;
      cells[i] = cell;
    }
    out.push({ cells });
  }
  return out;
}

function addRows(doc: Doc, rows: { cells: CellValue[] }[]): Doc | Fail {
  if (doc.rows.length + rows.length > MAX_ROWS) return { error: `A document holds at most ${MAX_ROWS} rows.` };
  let next = doc.nextRow;
  const added = rows.map((r): DocRow => ({ id: `r${next++}`, cells: r.cells }));
  return { ...doc, rows: [...doc.rows, ...added], nextRow: next };
}

// ---------- create ----------

export interface CreateSpec {
  title: string;
  kind: DocKind;
  /** The columns beyond a checkbox column. */
  columns: ColumnSpec[];
  /** Rows the model typed, as objects keyed by column name. */
  rows?: unknown;
  /** Rows built in code (fill.ts), as objects keyed by column name. */
  built?: Array<Record<string, CellValue>>;
  /** A checkbox column first: its name. Default for a list ("Seen"); a sheet has none unless asked. */
  check?: string;
  copyColumn?: string;
  /** The column the rows are grouped by (consecutive equal values get one header line). */
  groupColumn?: string;
  source?: string;
}

export function createDoc(docs: readonly Doc[], spec: CreateSpec, now: number): { docs: Doc[]; doc: Doc; summary: string } | Fail {
  if (docs.length >= MAX_DOCS) return { error: `This conversation already has ${MAX_DOCS} documents: delete one (action "delete") or update an existing one.` };
  const title = clean(spec.title, 80);
  if (!title) return { error: "A document needs a title." };
  const columns = [...(spec.check ? [toColumn({ name: spec.check, type: "check" })] : []), ...spec.columns.map(toColumn)];
  if (!spec.columns.length) return { error: "A document needs at least one column." };
  if (columns.length > MAX_COLUMNS) return { error: `A document holds at most ${MAX_COLUMNS} columns.` };
  const names = new Set<string>();
  for (const c of columns) {
    if (names.has(c.name.toLowerCase())) return { error: `Two columns are called "${c.name}".` };
    names.add(c.name.toLowerCase());
  }
  const n = Math.max(0, ...docs.map((d) => Number(/^d(\d+)$/.exec(d.id)?.[1] ?? 0))) + 1;
  let doc: Doc = { id: `d${n}`, title, kind: spec.kind, columns, rows: [], nextRow: 1, ...(spec.source ? { source: spec.source } : {}), updated: now };
  if (spec.copyColumn) {
    if (findColumn(doc, spec.copyColumn) < 0) return { error: `copy_column "${spec.copyColumn}" is not one of the columns.` };
    doc = { ...doc, copyColumn: doc.columns[findColumn(doc, spec.copyColumn)]!.name };
  }
  if (spec.groupColumn) {
    const g = findColumn(doc, spec.groupColumn);
    if (g < 0) return { error: `group_column "${spec.groupColumn}" is not one of the columns.` };
    doc = { ...doc, groupColumn: doc.columns[g]!.name };
  }
  if (spec.built?.length) {
    const built = rowsFromObjects(doc, spec.built);
    if (failed(built)) return built;
    const added = addRows(doc, built);
    if (failed(added)) return added;
    doc = added;
  }
  if (spec.rows !== undefined) {
    const typed = rowsFromObjects(doc, spec.rows);
    if (failed(typed)) return typed;
    const added = addRows(doc, typed);
    if (failed(added)) return added;
    doc = added;
  }
  const bad = formulaErrors(doc);
  if (bad) return { error: bad };
  return { docs: [...docs, doc], doc, summary: `Created ${doc.id} "${doc.title}": ${doc.rows.length} row${doc.rows.length === 1 ? "" : "s"}, ${doc.columns.length} columns.` };
}

/** A reason to turn a document away: a column formula or a cell formula that can't be read, or names a column that isn't there. */
function formulaErrors(doc: Doc): string | undefined {
  const check = (f: string | undefined, where: string): string | undefined => {
    const p = f ? formulaProblem(doc, f) : undefined;
    return p ? `${where}: ${p}` : undefined;
  };
  for (const c of doc.columns) {
    const e = check(c.formula, `Column "${c.name}" formula`) ?? check(c.footer, `Column "${c.name}" footer`);
    if (e) return e;
  }
  for (const [r, row] of doc.rows.entries()) {
    for (const [c, v] of row.cells.entries()) {
      if (typeof v === "string" && v.startsWith("=")) {
        const e = check(v, `Row ${r + 1}, "${doc.columns[c]!.name}"`);
        if (e) return e;
      }
    }
  }
  return undefined;
}

// ---------- update ----------

export interface UpdatePatch {
  title?: string;
  add_columns?: unknown;
  remove_columns?: unknown;
  /** Rows the model typed. */
  add_rows?: unknown;
  /** Rows built in code, as objects of column name to value. */
  built?: Array<Record<string, CellValue>>;
  remove_rows?: unknown;
  /** Remove the rows the player ticked. */
  remove_checked?: boolean;
  set?: unknown;
  sort?: unknown;
  copy_column?: unknown;
  /** A column name to group the rows by, or "" for none. */
  group_column?: unknown;
}

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

/** The row a model's reference means: its id ("r12"), a 1-based position, or the text of its main column. */
export function findRow(doc: Doc, ref: unknown): number {
  if (typeof ref === "number") return ref >= 1 && ref <= doc.rows.length ? Math.trunc(ref) - 1 : -1;
  const s = clean(ref, MAX_TEXT).toLowerCase();
  if (!s) return -1;
  const byId = doc.rows.findIndex((r) => r.id === s);
  if (byId >= 0) return byId;
  const main = mainColumn(doc);
  return doc.rows.findIndex((r) => String(r.cells[main] ?? "").toLowerCase() === s);
}

export function updateDoc(docs: readonly Doc[], id: string, patch: UpdatePatch, now: number): { docs: Doc[]; doc: Doc; summary: string } | Fail {
  const at = docs.findIndex((d) => d.id === id);
  if (at < 0) return { error: `No document ${id}. The documents here: ${docs.map((d) => `${d.id} "${d.title}"`).join(", ") || "none"}.` };
  let doc = docs[at]!;
  const did: string[] = [];

  const title = patch.title === undefined ? "" : clean(patch.title, 80);
  if (patch.title !== undefined) {
    if (!title) return { error: "The new title is empty." };
    doc = { ...doc, title };
    did.push(`renamed to "${title}"`);
  }

  if (patch.add_columns !== undefined) {
    const specs = columnSpecs(patch.add_columns);
    if (failed(specs)) return specs;
    for (const s of specs) {
      const i = findColumn(doc, s.name);
      if (i >= 0) {
        // An existing column is redefined: its type, formula and footer.
        const old = doc.columns[i]!;
        const next: DocColumn = { ...old, ...(s.type ? { type: s.type } : {}), ...(s.formula !== undefined ? { formula: s.formula } : {}), ...(s.footer !== undefined ? { footer: s.footer } : {}) };
        if (!next.formula) delete next.formula;
        if (!next.footer) delete next.footer;
        doc = { ...doc, columns: doc.columns.map((c, k) => (k === i ? next : c)) };
        did.push(`changed column ${s.name}`);
      } else {
        if (doc.columns.length >= MAX_COLUMNS) return { error: `A document holds at most ${MAX_COLUMNS} columns.` };
        doc = { ...doc, columns: [...doc.columns, toColumn(s)], rows: doc.rows.map((r) => ({ ...r, cells: [...r.cells, s.type === "check" ? false : null] })) };
        did.push(`added column ${s.name}`);
      }
    }
  }

  if (patch.remove_columns !== undefined) {
    for (const name of asList(patch.remove_columns)) {
      const i = findColumn(doc, name);
      if (i < 0) return { error: `No column "${String(name)}" to remove. Columns: ${doc.columns.map((c) => c.name).join(", ")}.` };
      if (doc.columns.length === 1) return { error: "A document needs at least one column." };
      const gone = doc.columns[i]!.name;
      const { copyColumn, groupColumn, ...rest } = doc;
      doc = {
        ...rest,
        ...(groupColumn && groupColumn.toLowerCase() !== gone.toLowerCase() ? { groupColumn } : {}),
        columns: doc.columns.filter((_, k) => k !== i),
        rows: doc.rows.map((r) => ({ ...r, cells: r.cells.filter((_, k) => k !== i) })),
        ...(copyColumn && copyColumn.toLowerCase() !== gone.toLowerCase() ? { copyColumn } : {}),
      };
      did.push(`removed column ${gone}`);
    }
  }

  if (patch.copy_column !== undefined) {
    if (patch.copy_column === "" || patch.copy_column === null) {
      const { copyColumn: _gone, ...rest } = doc;
      void _gone;
      doc = rest;
      did.push("removed the Copy buttons");
    } else {
      const i = findColumn(doc, patch.copy_column);
      if (i < 0) return { error: `copy_column "${String(patch.copy_column)}" is not one of the columns.` };
      doc = { ...doc, copyColumn: doc.columns[i]!.name };
      did.push(`Copy now copies ${doc.columns[i]!.name}`);
    }
  }

  if (patch.group_column !== undefined) {
    const { groupColumn: _g, ...rest } = doc;
    void _g;
    if (patch.group_column === "" || patch.group_column === null) {
      doc = rest;
      did.push("removed the grouping");
    } else {
      const i = findColumn(doc, patch.group_column);
      if (i < 0) return { error: `group_column "${String(patch.group_column)}" is not one of the columns.` };
      doc = { ...rest, groupColumn: doc.columns[i]!.name };
      did.push(`grouped by ${doc.columns[i]!.name}`);
    }
  }

  if (patch.remove_rows !== undefined) {
    const gone = new Set<number>();
    for (const ref of asList(patch.remove_rows)) {
      const i = findRow(doc, ref);
      if (i < 0) return { error: `No row "${String(ref)}". Use a row id such as r3, or the row's ${doc.columns[mainColumn(doc)]!.name}.` };
      gone.add(i);
    }
    doc = { ...doc, rows: doc.rows.filter((_, i) => !gone.has(i)) };
    did.push(`removed ${gone.size} row${gone.size === 1 ? "" : "s"}`);
  }

  if (patch.remove_checked) {
    const cols = checkColumns(doc);
    const before = doc.rows.length;
    doc = { ...doc, rows: doc.rows.filter((r) => !cols.some((c) => r.cells[c] === true)) };
    did.push(`removed ${before - doc.rows.length} ticked row${before - doc.rows.length === 1 ? "" : "s"}`);
  }

  if (patch.built?.length) {
    // Rows from the game data: a row whose main text is already in the document is skipped.
    const main = mainColumn(doc);
    const have = new Set(doc.rows.map((r) => String(r.cells[main] ?? "").toLowerCase()));
    const fresh = patch.built.filter((o) => !have.has(String(o[doc.columns[main]!.name] ?? "").toLowerCase()));
    const typed = rowsFromObjects(doc, fresh.map((o) => Object.fromEntries(Object.entries(o).filter(([k]) => findColumn(doc, k) >= 0))));
    if (failed(typed)) return typed;
    const added = addRows(doc, typed);
    if (failed(added)) return added;
    doc = added;
    did.push(`added ${fresh.length} row${fresh.length === 1 ? "" : "s"} from the game data${patch.built.length > fresh.length ? ` (${patch.built.length - fresh.length} already there)` : ""}`);
  }

  if (patch.add_rows !== undefined) {
    const typed = rowsFromObjects(doc, patch.add_rows);
    if (failed(typed)) return typed;
    const added = addRows(doc, typed);
    if (failed(added)) return added;
    doc = added;
    did.push(`added ${typed.length} row${typed.length === 1 ? "" : "s"}`);
  }

  if (patch.set !== undefined) {
    for (const s of asList(patch.set)) {
      const o = (s && typeof s === "object" ? s : {}) as { row?: unknown; column?: unknown; value?: unknown };
      const r = findRow(doc, o.row);
      const c = findColumn(doc, o.column);
      if (r < 0) return { error: `set: no row "${String(o.row)}". Use a row id such as r3, or the row's ${doc.columns[mainColumn(doc)]!.name}.` };
      if (c < 0) return { error: `set: no column "${String(o.column)}". Columns: ${doc.columns.map((x) => x.name).join(", ")}.` };
      const cell = cellFor(doc.columns[c]!, o.value);
      if (typeof cell === "object" && cell !== null) return cell;
      doc = { ...doc, rows: doc.rows.map((row, k) => (k === r ? { ...row, cells: row.cells.map((v, j) => (j === c ? cell : v)) } : row)) };
    }
    const n = asList(patch.set).length;
    did.push(`changed ${n} cell${n === 1 ? "" : "s"}`);
  }

  if (patch.sort !== undefined) {
    const o = (patch.sort && typeof patch.sort === "object" ? patch.sort : { column: patch.sort }) as { column?: unknown; descending?: unknown };
    const c = findColumn(doc, o.column);
    if (c < 0) return { error: `sort: no column "${String(o.column)}". Columns: ${doc.columns.map((x) => x.name).join(", ")}.` };
    const computed = computeDoc(doc);
    const order = doc.rows.map((_, i) => i);
    const key = (i: number) => computed.values[i]![c];
    const dir = o.descending === true ? -1 : 1;
    order.sort((a, b) => {
      const x = key(a);
      const y = key(b);
      const blank = (v: unknown) => v === null || v === "" || v === undefined;
      if (blank(x) !== blank(y)) return blank(x) ? 1 : -1;
      if (typeof x === "number" && typeof y === "number") return (x - y) * dir || a - b;
      return String(formatValue(x as never)).localeCompare(String(formatValue(y as never)), undefined, { numeric: true, sensitivity: "base" }) * dir || a - b;
    });
    doc = { ...doc, rows: order.map((i) => doc.rows[i]!) };
    did.push(`sorted by ${doc.columns[c]!.name}`);
  }

  if (!did.length) return { error: "Nothing to change: give title, add_columns, remove_columns, add_rows, remove_rows, remove_checked, set, sort, copy_column or fill." };
  const bad = formulaErrors(doc);
  if (bad) return { error: bad };
  doc = { ...doc, updated: now };
  return { docs: docs.map((d, i) => (i === at ? doc : d)), doc, summary: `Updated ${doc.id} "${doc.title}": ${did.join(", ")}. It has ${doc.rows.length} row${doc.rows.length === 1 ? "" : "s"}.` };
}

export function deleteDoc(docs: readonly Doc[], id: string): { docs: Doc[]; summary: string } | Fail {
  const doc = docs.find((d) => d.id === id);
  if (!doc) return { error: `No document ${id}. The documents here: ${docs.map((d) => `${d.id} "${d.title}"`).join(", ") || "none"}.` };
  return { docs: docs.filter((d) => d.id !== id), summary: `Deleted ${doc.id} "${doc.title}".` };
}

// ---------- the player's edits ----------

export interface PlayerEdit {
  /** The row's id. */
  row: string;
  /** The checkbox column's name. */
  column: string;
  value: boolean;
}

/** The player ticks or clears a checkbox. Returns the same list when nothing changed (an unknown row or column is ignored). */
export function applyPlayerEdit(docs: readonly Doc[], id: string, edit: PlayerEdit, now: number): Doc[] {
  const at = docs.findIndex((d) => d.id === id);
  if (at < 0) return [...docs];
  const doc = docs[at]!;
  const c = findColumn(doc, edit.column);
  const r = doc.rows.findIndex((x) => x.id === edit.row);
  if (c < 0 || r < 0 || doc.columns[c]!.type !== "check") return [...docs];
  const value = edit.value === true;
  if (doc.rows[r]!.cells[c] === value) return [...docs];
  const next: Doc = { ...doc, updated: now, rows: doc.rows.map((row, k) => (k === r ? { ...row, cells: row.cells.map((v, j) => (j === c ? value : v)) } : row)) };
  return docs.map((d, i) => (i === at ? next : d));
}

// ---------- reading ----------

const cellText = (v: CellValue | undefined | ReturnType<typeof formatValue>): string => (v === null || v === undefined ? "" : String(v));

export interface ReadOptions {
  /** Only rows that are ticked, or not, in the first checkbox column. */
  only?: "checked" | "unchecked";
  offset?: number;
  limit?: number;
  maxChars?: number;
}

/** One row as a line: "r3 [x] Name | 12 | Strength". */
function rowLine(doc: Doc, row: DocRow, values: Computed["values"][number]): string {
  const marks = doc.columns.flatMap((c, i) => (c.type === "check" ? [values[i] === true ? "[x]" : "[ ]"] : []));
  const rest = doc.columns.flatMap((c, i) => {
    if (c.type === "check") return [];
    const raw = row.cells[i];
    const shown = formatValue(values[i]);
    return [typeof raw === "string" && raw.startsWith("=") ? `${shown} (${raw})` : cellText(shown)];
  });
  return [row.id, ...marks, rest.join(" | ")].join(" ");
}

/** A document as the model reads it: its columns, how many rows are ticked, and the rows asked for (all, up to the limit). */
export function describeDoc(doc: Doc, o: ReadOptions = {}): string {
  const computed = computeDoc(doc);
  const checks = checkColumns(doc);
  const first = checks[0];
  const ticked = first === undefined ? 0 : doc.rows.filter((r) => r.cells[first] === true).length;
  const head = [
    `${doc.id} "${doc.title}" (${doc.kind}, ${doc.rows.length} row${doc.rows.length === 1 ? "" : "s"}${first === undefined ? "" : `, ${ticked} ticked in "${doc.columns[first]!.name}"`}${doc.copyColumn ? `, Copy copies "${doc.copyColumn}"` : ""}${doc.groupColumn ? `, grouped by "${doc.groupColumn}"` : ""}${doc.source ? `, from ${doc.source}` : ""})`,
    `Columns: ${doc.columns.map((c, i) => `${c.name}${c.type === "text" ? "" : ` [${c.type}]`}${c.formula ? ` (each row: ${c.formula})` : ""}${c.footer ? ` (footer: ${c.footer} = ${formatValue(computed.footer[i])})` : ""}`).join(" | ")}`,
  ];
  let rows = doc.rows.map((r, i) => ({ r, i }));
  if (o.only && first !== undefined) rows = rows.filter(({ r }) => (r.cells[first] === true) === (o.only === "checked"));
  const offset = Math.max(0, o.offset ?? 0);
  const limit = Math.max(1, Math.min(o.limit ?? 60, 200));
  const shown = rows.slice(offset, offset + limit);
  const lines: string[] = [];
  let chars = head.join("\n").length;
  const max = o.maxChars ?? 6000;
  let cut = false;
  for (const { r, i } of shown) {
    const line = rowLine(doc, r, computed.values[i]!);
    if (chars + line.length > max) {
      cut = true;
      break;
    }
    chars += line.length + 1;
    lines.push(line);
  }
  const left = rows.length - offset - lines.length;
  const tail = left > 0 ? [`(${lines.length} of ${rows.length}${o.only ? ` ${o.only}` : ""} rows shown${cut ? ", cut for length" : ""}; ${left} more: read again with offset ${offset + lines.length}${o.only ? "" : ' or only "unchecked"'})`] : [];
  return [...head, ...(lines.length ? lines : ["(no rows)"]), ...tail].join("\n");
}

/** The thread's documents for the model's next question: each one's state, ticked rows named, long lists kept short. */
export function stateForModel(docs: readonly Doc[], maxChars = 3500): string {
  if (!docs.length) return "";
  const per = Math.max(700, Math.floor(maxChars / docs.length));
  return docs
    .map((d) => {
      const first = checkColumns(d)[0];
      if (d.rows.length <= 25 || first === undefined) return describeDoc(d, { limit: 25, maxChars: per });
      // A long list: its header, then only the ticked rows (that is what the player changed), then how to see the rest.
      const ticked = describeDoc(d, { only: "checked", limit: 40, maxChars: per });
      return `${ticked}\n(the other rows aren't listed here: read ${d.id} with the document tool, only "unchecked", to see them)`;
    })
    .join("\n\n");
}

// ---------- loading ----------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Documents from a saved file's contents. Anything malformed is dropped, never fatal; a file without documents loads as none. */
export function normalizeDocs(saved: unknown): Doc[] {
  if (!Array.isArray(saved)) return [];
  const out: Doc[] = [];
  for (const raw of saved.slice(0, MAX_DOCS)) {
    if (!isObject(raw) || typeof raw.id !== "string" || !/^d\d+$/.test(raw.id) || out.some((d) => d.id === raw.id) || !Array.isArray(raw.columns) || !Array.isArray(raw.rows)) continue;
    const columns: DocColumn[] = [];
    for (const c of raw.columns.slice(0, MAX_COLUMNS)) {
      if (!isObject(c) || typeof c.name !== "string" || !c.name) continue;
      columns.push({
        name: c.name.slice(0, 60),
        type: c.type === "number" || c.type === "check" ? c.type : "text",
        ...(typeof c.formula === "string" && c.formula ? { formula: c.formula.slice(0, 400) } : {}),
        ...(typeof c.footer === "string" && c.footer ? { footer: c.footer.slice(0, 400) } : {}),
      });
    }
    if (!columns.length) continue;
    const seen = new Set<string>();
    const rows: DocRow[] = [];
    let next = 1;
    for (const r of raw.rows.slice(0, MAX_ROWS)) {
      if (!isObject(r) || !Array.isArray(r.cells)) continue;
      let id = typeof r.id === "string" && /^r\d+$/.test(r.id) && !seen.has(r.id) ? r.id : "";
      if (!id) {
        while (seen.has(`r${next}`)) next++;
        id = `r${next}`;
      }
      seen.add(id);
      rows.push({ id, cells: columns.map((c, i) => storedCell(c, (r.cells as unknown[])[i])) });
    }
    const highest = Math.max(0, ...rows.map((r) => Number(r.id.slice(1))));
    const group = typeof raw.groupColumn === "string" ? columns.find((c) => c.name.toLowerCase() === (raw.groupColumn as string).toLowerCase())?.name : undefined;
    const copy = typeof raw.copyColumn === "string" ? columns.find((c) => c.name.toLowerCase() === (raw.copyColumn as string).toLowerCase())?.name : undefined;
    out.push({
      id: raw.id,
      title: typeof raw.title === "string" && raw.title ? raw.title.slice(0, 80) : "Document",
      kind: raw.kind === "sheet" ? "sheet" : "list",
      columns,
      rows,
      nextRow: Math.max(highest + 1, typeof raw.nextRow === "number" && Number.isFinite(raw.nextRow) ? Math.trunc(raw.nextRow) : 1),
      ...(copy ? { copyColumn: copy } : {}),
      ...(group ? { groupColumn: group } : {}),
      ...(typeof raw.source === "string" && raw.source ? { source: raw.source.slice(0, 80) } : {}),
      updated: typeof raw.updated === "number" ? raw.updated : 0,
    });
  }
  return out;
}

function storedCell(c: DocColumn, v: unknown): CellValue {
  if (c.type === "check") return v === true;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "boolean") return v;
  return typeof v === "string" ? v.slice(0, 400) : null;
}

/** "Knight armour (3)": what History shows for a thread that has documents. */
export function docsLabel(docs: readonly Doc[]): string {
  if (!docs.length) return "";
  return docs.length === 1 ? docs[0]!.title : `${docs[0]!.title} +${docs.length - 1}`;
}
