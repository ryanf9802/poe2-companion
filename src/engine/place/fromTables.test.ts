import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GameTables } from "../data/tablesQuery";
import { areaLookupFrom } from "./index";

const tables = new GameTables(JSON.parse(readFileSync(new URL("../testdata/mini-game-tables.json", import.meta.url), "utf8")));

describe("areas from the game tables", () => {
  it("gives every area in the tables by the id the log uses, and nothing for an unknown id", () => {
    const lookup = areaLookupFrom(tables);
    for (const row of tables.rows("areas")) expect(lookup(String(row.id))).toMatchObject({ id: row.id, name: row.name });
    const town = tables.rows("areas").find((r) => r.town && r.act === 1)!;
    expect(lookup(String(town.id))).toMatchObject({ act: 1, town: true });
    expect(lookup("ZZ_x")).toBeUndefined();
  });
});
