// Documents (decision 0030): a list or a table the model builds for the player inside one conversation. Plain JSON, saved with the thread.

export type CellValue = string | number | boolean | null;

/** "check" cells are true or false and drawn as a checkbox the player ticks; "number" cells are numbers (or formulas). */
export type ColumnType = "text" | "number" | "check";

export interface DocColumn {
  name: string;
  type: ColumnType;
  /** A formula every row uses when its own cell is empty ("=Qty*Price"), so rows added later get it too. */
  formula?: string;
  /** A formula for the footer line under the rows ("=SUM(Cost)"). The footer is not a row: whole-column ranges don't include it. */
  footer?: string;
}

export interface DocRow {
  /** Stable for the life of the document ("r1"), whatever the sorting. */
  id: string;
  /** One value per column. A string starting with "=" is a formula. */
  cells: CellValue[];
}

export type DocKind = "list" | "sheet";

export interface Doc {
  /** "d1", "d2"... the number of its creation in the thread; never reused. */
  id: string;
  title: string;
  /** A list: a checkbox column and a Copy button per row. A sheet: row numbers and column letters, for formulas. Both draw the same way. */
  kind: DocKind;
  columns: DocColumn[];
  rows: DocRow[];
  /** The column whose text a row's Copy button puts on the clipboard. Absent: no Copy buttons. */
  copyColumn?: string;
  /** The next row number ("r" + this). */
  nextRow: number;
  /** A column the rows are grouped by: drawn as a header line where its value changes, not as a column. */
  groupColumn?: string;
  /** What the rows came from, when the app filled them from the game data ("Game data 1.0.0.4"). */
  source?: string;
  /** Epoch ms of the last change. */
  updated: number;
}

export const MAX_DOCS = 5;
export const MAX_ROWS = 400;
export const MAX_COLUMNS = 12;
export const MAX_TEXT = 240;
export const MAX_FORMULA = 400;
