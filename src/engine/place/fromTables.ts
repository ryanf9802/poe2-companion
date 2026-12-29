import type { GameTables } from "../data/tablesQuery";
import type { AreaLookup } from "./areas";

/** Areas from the game tables, by the id the log gives. The tables hold how many bosses an area has, not their names. */
export function areaLookupFrom(tables: GameTables): AreaLookup {
  const byId = new Map(tables.rows("areas").map((row) => [String(row.id), row]));
  return (id) => {
    const row = byId.get(id);
    if (!row) return undefined;
    return {
      id,
      name: String(row.name),
      ...(typeof row.act === "number" ? { act: row.act } : {}),
      ...(typeof row.level === "number" ? { level: row.level } : {}),
      ...(row.town ? { town: true } : {}),
      ...(row.waypoint ? { waypoint: true } : {}),
      ...(Array.isArray(row.connections) && row.connections.length ? { connections: row.connections } : {}),
    };
  };
}
