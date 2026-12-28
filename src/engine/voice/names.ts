// The game's names that a heard question is checked against (decision 0034), from the versioned game data (decision 0003).

import type { GameDataIndex } from "../data/gamedata";
import type { GameTables } from "../data/tablesQuery";

/** Uniques, gems, base types, currencies, runes and the like, keystones and ascendancies. Gem tiers ("Brutality II") count once. */
export function gameNames(index: GameDataIndex | undefined, tables: GameTables | undefined): string[] {
  const names = new Set<string>();
  const add = (name: unknown): void => {
    if (typeof name === "string" && name) names.add(name.replace(/ (?:I{1,3}|IV|V)$/, ""));
  };
  for (const base of index?.data.bases ?? []) add(base.name);
  for (const table of ["uniques", "skills", "augments", "ascendancies"] as const) for (const row of tables?.rows(table) ?? []) add(row.name);
  for (const row of tables?.rows("items") ?? []) if (row.class !== "Divination Card") add(row.name);
  for (const row of tables?.rows("passives") ?? []) if (row.kind === "keystone") add(row.name);
  return [...names];
}
