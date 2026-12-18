import type { DocBackend } from "../answer/docsTool";
import { runDocTool } from "../answer/docsTool";
import type { GameDataIndex } from "../engine/data/gamedata";
import type { GameTables } from "../engine/data/tablesQuery";
import { applyPlayerEdit, findRow, type Doc } from "../engine/docs";
import type { DocSeed, EvalCase } from "./types";

// The documents a case starts with (a follow-up to a list the player has already ticked), built by the same code the tool runs.

/** The documents a case holds before the question, with the rows named in `ticked` ticked as the player would have. */
export function seededDocs(c: EvalCase, index: GameDataIndex | undefined, tables: GameTables | undefined): DocBackend {
  const backend: DocBackend = { docs: () => state, save: (d) => void (state = d), index, tables, touched: new Set(), now: () => 0 };
  let state: Doc[] = [];
  for (const seed of c.documents ?? []) {
    const { ticked, ...input } = seed as DocSeed & { action?: string };
    runDocTool(backend, { action: "create", ...input });
    const made = state.at(-1)!;
    const check = made.columns.find((col) => col.type === "check")?.name;
    for (const name of ticked ?? []) {
      const at = findRow(made, name);
      if (at < 0 || !check) throw new Error(`Case ${c.id}: no row "${name}" to tick in "${seed.title}"`);
      state = applyPlayerEdit(state, made.id, { row: made.rows[at]!.id, column: check, value: true }, 0);
    }
  }
  backend.touched.clear();
  return backend;
}
