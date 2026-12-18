import type { GameDataIndex } from "../engine/data/gamedata";
import type { GameTables } from "../engine/data/tablesQuery";
import { createDoc, deleteDoc, describeDoc, columnSpecs, failed, fill, updateDoc, type ColumnSpec, type Doc } from "../engine/docs";
import type { ToolDef } from "./types";

// The document tool (decision 0030): lists and tables the model builds for the player, kept with the conversation. Pure logic is in src/engine/docs.

const str = (description: string) => ({ type: "string" as const, description });

export const DOC_TOOL: ToolDef = {
  name: "document",
  description:
    "A list or table kept for the player in this conversation: shown in the panel with checkboxes, a Copy button per row and formulas, saved with the thread. Use it for a long list to go through or a table to work with, instead of writing rows in your answer. Update the existing document, never make a second.\n" +
    "create: title, kind (list: a checkbox and Copy per row; sheet: row numbers and column letters), columns (names or {name, type text|number|check, formula, footer}), rows (objects keyed by column name) or fill. Never type rows a tool can give: fill builds them from the game data, source \"bases\" (item_class, attributes, first, min_level, max_level, columns) or \"table\" (table, where, fields, sort, limit, as in query_game_data).\n" +
    "Formulas start with = and the app computes them: + - * / ( ), column names (=Qty*Price in a row, SUM(Cost) over a column, [Two Words]), cells (B3, A1:B5), SUM AVG MIN MAX COUNT COUNTIF(range, criterion) ROUND IF. A column formula fills every row; a footer formula goes under the rows.\n" +
    "update: doc and title, add_rows, remove_rows (ids like r3, or main text), remove_checked (the rows the player ticked), set [{row, column, value}], add_columns (an existing name is redefined), remove_columns, sort, copy_column, group_column, fill (adds missing rows). read: doc, only checked or unchecked, offset, limit. delete: doc.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["create", "update", "read", "delete"] },
      doc: str("d1, d2... for update, read, delete"),
      title: str("A short title"),
      kind: { type: "string", enum: ["list", "sheet"], description: "Default list" },
      check: { description: "create: name of a list's checkbox column (default \"Done\"), or false for none" },
      columns: { type: "array", items: {} },
      rows: { type: "array", items: { type: "object" } },
      fill: { type: "object", properties: { source: { type: "string", enum: ["bases", "table"] } } },
      copy_column: str("The column a row's Copy button copies (default: the first text column of a list)"),
      group_column: str("A column to group rows by, drawn as header lines (fill sets it for bases)"),
      add_rows: { type: "array", items: { type: "object" } },
      remove_rows: { type: "array", items: {} },
      remove_checked: { type: "boolean" },
      set: { type: "array", items: { type: "object" } },
      add_columns: { type: "array", items: {} },
      remove_columns: { type: "array", items: { type: "string" } },
      sort: { description: "A column name, or {column, descending}" },
      only: { type: "string", enum: ["checked", "unchecked"] },
      offset: { type: "integer" },
      limit: { type: "integer" },
    },
    required: ["action"],
  },
};

export interface DocBackend {
  /** The conversation's documents as they are now (the player may have ticked something since the last call). */
  docs(): Doc[];
  save(docs: Doc[]): void;
  index?: GameDataIndex;
  tables?: GameTables;
  now?: () => number;
  /** Ids of the documents this answer created or changed: the app puts their markers in the answer if the model forgot. */
  touched: Set<string>;
}

const PLACE = (id: string): string =>
  `Put [[${id}]] alone on its own line in your answer (the player sees the whole document there), then one line saying what it holds or what changed. Never list its rows in your answer.`;

/** One call of the tool: the text the model reads. Throws a message the model can read when the call can't be done. */
export function runDocTool(b: DocBackend, input: Record<string, unknown>): string {
  const now = b.now?.() ?? Date.now();
  const docs = b.docs();
  const action = input.action;
  const id = typeof input.doc === "string" ? input.doc.trim().toLowerCase().replace(/^\[\[doc:|\]\]$/g, "").replace(/^doc:/, "") : "";
  const fail = (e: string): never => {
    throw new Error(e);
  };
  const need = (): string => id || fail('"doc" is required: the id of the document (d1, d2...).');

  if (action === "read") {
    const list = id ? docs.filter((d) => d.id === id) : docs;
    if (!list.length) return id ? fail(`No document ${id}.`) : "This conversation has no documents yet.";
    const only = input.only === "checked" || input.only === "unchecked" ? input.only : undefined;
    return list.map((d) => describeDoc(d, { only, offset: typeof input.offset === "number" ? input.offset : 0, limit: typeof input.limit === "number" ? input.limit : 60 })).join("\n\n");
  }

  if (action === "delete") {
    const r = deleteDoc(docs, need());
    if (failed(r)) return fail(r.error);
    b.save(r.docs);
    return `${r.summary} Tell the player in one line.`;
  }

  if (action === "create") {
    const kind = input.kind === "sheet" ? "sheet" : "list";
    const extra = columnSpecs(input.columns);
    if (failed(extra)) return fail(extra.error);
    const filled = input.fill !== undefined ? fill({ index: b.index, tables: b.tables }, input.fill) : undefined;
    if (filled && failed(filled)) return fail(filled.error);
    const columns: ColumnSpec[] = [...(filled?.columns ?? [])];
    for (const c of extra) if (!columns.some((x) => x.name.toLowerCase() === c.name.toLowerCase())) columns.push(c);
    const check = typeof input.check === "string" && input.check.trim() ? input.check.trim() : input.check === false ? undefined : kind === "list" ? "Done" : undefined;
    const firstText = columns.find((c) => (c.type ?? "text") === "text")?.name;
    const copy = typeof input.copy_column === "string" && input.copy_column.trim() ? input.copy_column.trim() : kind === "list" ? (filled?.copyColumn ?? firstText) : undefined;
    const made = createDoc(docs, { title: String(input.title ?? ""), kind, columns, check, copyColumn: copy, groupColumn: typeof input.group_column === "string" && input.group_column.trim() ? input.group_column.trim() : filled?.groupColumn, rows: input.rows, built: filled?.rows, source: filled?.source }, now);
    if (failed(made)) return fail(made.error);
    b.save(made.docs);
    b.touched.add(made.doc.id);
    return [made.summary, filled ? `The rows come from the game data: ${filled.note}` : "", PLACE(`doc:${made.doc.id}`), describeDoc(made.doc, { limit: 6 })].filter(Boolean).join("\n");
  }

  if (action === "update") {
    const target = need();
    const filled = input.fill !== undefined ? fill({ index: b.index, tables: b.tables }, input.fill) : undefined;
    if (filled && failed(filled)) return fail(filled.error);
    const made = updateDoc(docs, target, { title: input.title as string | undefined, add_columns: input.add_columns, remove_columns: input.remove_columns, add_rows: input.add_rows, built: filled?.rows, remove_rows: input.remove_rows, remove_checked: input.remove_checked === true, set: input.set, sort: input.sort, copy_column: input.copy_column, group_column: input.group_column }, now);
    if (failed(made)) return fail(made.error);
    b.save(made.docs);
    b.touched.add(made.doc.id);
    return [made.summary, filled ? filled.note : "", PLACE(`doc:${made.doc.id}`), describeDoc(made.doc, { limit: 6 })].filter(Boolean).join("\n");
  }

  return fail('action must be "create", "update", "read" or "delete".');
}
