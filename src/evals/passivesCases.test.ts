import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameTablesFile } from "../engine/data/tables";
import { GameTables } from "../engine/data/tablesQuery";
import type { GameData } from "../engine/data/types";
import { splitSources } from "../engine/wiki/lookup";
import { fixtureTables } from "../engine/build/fixture";
import mini from "../engine/testdata/mini-game-data.json";
import { loadCases } from "./cases";
import { runChecks, type Subject } from "./checks";
import { buildCaseContext } from "./engine";
import type { EvalCase } from "./types";

// The build-advice cases (decision 0032) need the real tables and modifier data (npm run data), which CI doesn't have: with them, each case's
// correct example passes every scored check and its wrong example fails one, so a case can't pass or fail by the wording of a check alone.
const dataDir = path.resolve(import.meta.dirname, "../../data");
const real = ["game-tables.json", "game-data.json"].every((f) => existsSync(path.join(dataDir, f)));

describe.skipIf(!real)("the build advice cases, against the real data", async () => {
  // The body runs even when the suite is skipped (CI has no data/), so read only when the files are there.
  const tables = real ? new GameTables(JSON.parse(readFileSync(path.join(dataDir, "game-tables.json"), "utf8")) as GameTablesFile) : (undefined as unknown as GameTables);
  const index = real ? new GameDataIndex(JSON.parse(readFileSync(path.join(dataDir, "game-data.json"), "utf8")) as GameData) : (undefined as unknown as GameDataIndex);
  const cases = (await loadCases(path.resolve(import.meta.dirname, "../../evals/cases"))).filter((c) => /^(passives|gear-conflict)-/.test(c.id));
  const run = async (id: string, text: string) => {
    const c = cases.find((x) => x.id === id)!;
    const { text: body, sources } = splitSources(text);
    const s: Subject = { text: body, sources, components: {}, lookups: [], wikiText: "", dataText: "Game data" };
    return runChecks(c, s, { engine: { context: buildCaseContext(c, index), tables, gameVersion: tables.gameVersion, rate: async () => 1 } });
  };

  it("has the cases", () => {
    expect(cases.length).toBeGreaterThanOrEqual(7);
    for (const c of cases) {
      expect(c.examples, c.id).toBeDefined();
      expect(c.notes, c.id).toMatch(/\b(engine|tables?)\b/i);
    }
  });
  for (const c of cases) {
    it(`${c.id}: the correct answer passes every scored check and the wrong one fails one`, async () => {
      const right = (await run(c.id, c.examples!.correct)).filter((k) => k.scored && k.ok !== true);
      expect(right.map((k) => `${k.label}: ${k.detail ?? ""}`), "correct answer").toEqual([]);
      const wrong = await run(c.id, c.examples!.wrong);
      expect(wrong.some((k) => k.scored && k.ok !== true), "the wrong answer should fail a check").toBe(true);
    });
  }
});

describe("the shortlist checks", () => {
  const c: EvalCase = {
    id: "t",
    category: "build",
    question: "which passives should I take?",
    source: "test",
    gameVersion: "1.0",
    build: "fire strike with Cinder Slash, two-handed sword, rage, warcries",
    character: { name: "T", className: "Duelist", level: 1 },
    checks: [{ type: "passivesFromShortlist", min: 2 }, { type: "noRuledOutPassives" }],
  };
  const tables = fixtureTables();
  const run = async (text: string) => runChecks(c, { text, sources: [], components: {}, lookups: [], wikiText: "" }, { engine: { context: buildCaseContext(c, new GameDataIndex(mini as unknown as GameData)), tables, gameVersion: "0", rate: async () => 1 } });
  it("counts the passives the answer names from the shortlist, and fails one that names a passive the build rules out", async () => {
    expect((await run("Take **Blazing Test** and **Roar Test**.")).map((k) => k.ok)).toEqual([true, true]);
    expect((await run("Take **Blazing Test** only.")).map((k) => k.ok)).toEqual([false, true]);
    const mixed = await run("Take Blazing Test, Roar Test and Axe Test.");
    expect(mixed.map((k) => k.ok)).toEqual([true, false]);
    expect(mixed[1]!.detail).toBe("names Axe Test");
    expect((await run("Spell Test is great.")).map((k) => k.ok)).toEqual([false, false]);
  });
});
