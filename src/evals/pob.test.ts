import path from "node:path";
import { describe, expect, it } from "vitest";
import { GameDataIndex } from "../engine/data/gamedata";
import { loadCases } from "./cases";
import { runChecks, type Subject } from "./checks";
import { buildCaseContext } from "./engine";
import type { EvalCase } from "./types";

const root = path.resolve(import.meta.dirname, "..", "..");
const index = new GameDataIndex({ gameVersion: "1.0.0.4", mods: [], bases: [], implicits: {} } as never);

describe("the cases on a Path of Building build", async () => {
  const cases = (await loadCases(path.join(root, "evals", "cases"))).filter((c) => c.pob);
  const run = (c: EvalCase, text: string, lookups: string[]) => {
    const s: Subject = { text, sources: [], components: {}, lookups: lookups.map((name) => ({ name, input: {}, ms: 0, chars: 0, output: "" })), wikiText: "" };
    return runChecks(c, s, { engine: { context: buildCaseContext(c, index), gameVersion: "1.0.0.4", rate: async () => 1 } });
  };
  const passed = async (c: EvalCase, text: string, lookups: string[]) => (await run(c, text, lookups)).filter((k) => k.scored).every((k) => k.ok === true);

  it("give the model the card, and the build behind the tool", () => {
    expect(cases.length).toBe(10);
    const ctx = buildCaseContext(cases.find((c) => c.id === "pob-tell-me-about-build")!, index);
    expect(ctx.character).toContain("Character: Brannoch, level 42 Titan\nBuild from the PoB build");
    expect(ctx.pob!.found.build.level).toBe(42);
  });

  for (const c of cases) {
    it(`${c.id}: the answer that looked it up passes and the guess fails`, async () => {
      expect(await passed(c, c.examples!.correct, ["build"])).toBe(true);
      expect(await passed(c, c.examples!.wrong, ["build"])).toBe(false);
      if (c.checks.some((k) => k.type === "toolUsed")) expect(await passed(c, c.examples!.correct, [])).toBe(false);
    });
  }
});
