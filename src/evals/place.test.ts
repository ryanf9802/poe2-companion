import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveModel } from "../answer/models";
import { ScriptedProvider } from "../answer/providers/scripted";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameData } from "../engine/data/types";
import mini from "../engine/testdata/mini-game-data.json";
import { loadCases, validateCase } from "./cases";
import { buildCaseContext } from "./engine";
import { runEvals } from "./runner";
import { Tape } from "./tape";

const index = new GameDataIndex(mini as GameData);
const root = path.resolve(import.meta.dirname, "../..");
const now = Date.UTC(2026, 11, 15, 12, 0, 0);

describe("cases that give an area", async () => {
  const cases = await loadCases(path.join(root, "evals", "cases"));
  const byId = (id: string) => cases.find((c) => c.id === id)!;

  it("have at least eight, and the runner builds the same line the app sends", () => {
    expect(cases.filter((c) => c.id.startsWith("place-")).length).toBeGreaterThanOrEqual(8);
    expect(buildCaseContext(byId("place-area-level"), index, now).place).toBe("The player is in Corrupted Expanse (Act 6, area level 61), entered 4 min ago. Before that: All That Remains (town).");
    expect(buildCaseContext(byId("place-follow-after-moving"), index, now).place).toBe("The player is in The Grelwood (Act 1, area level 4), entered 2 min ago. Before that: Mud Burrow, and earlier Clearfell.");
    expect(buildCaseContext(byId("place-unknown-id"), index, now).place).toBe("The player is in Sunken Hollow (area level 68), entered 1 min ago.");
  });

  it("have no line when no area is given", () => {
    expect(buildCaseContext(byId("place-no-area-known"), index, now).place).toBeUndefined();
    expect(buildCaseContext(byId("mech-efficiency-war-banner"), index, now).place).toBeUndefined();
  });

  it("include questions where the area must not show up, and one about another area", () => {
    for (const id of ["place-ignored-mechanic", "place-ignored-item"]) expect(byId(id).checks.some((c) => c.type === "notContains"), id).toBe(true);
    expect(byId("place-other-area-named").question).toMatch(/grelwood/i);
    expect(byId("place-other-area-named").area?.id).toBe("G6_1");
  });

  it("reject an area without an id or level", () => {
    expect(() => validateCase({ ...byId("place-area-level"), area: { level: 3 } }, "f.json")).toThrow(/"area" needs/);
    expect(() => validateCase({ ...byId("place-area-level"), area: { id: "G1_1" } }, "f.json")).toThrow(/"area" needs/);
  });

  it("reach the model through the runner, and a case without an area gets no place block", async () => {
    const ask = async (id: string): Promise<string> => {
      const provider = new ScriptedProvider([{ text: "**OK.**", usage: { input: 10, output: 5 } }]);
      await runEvals({
        cases: [byId(id)],
        models: [resolveModel("claude-opus-5-5")],
        runs: 1,
        parallel: 1,
        makeProvider: () => provider,
        env: { index, tools: async () => "", gameVersion: "1.0.0.4" },
        tape: new Tape("live", "unused"),
        estimate: () => 0.01,
      });
      return (provider.requests[0]!.messages.at(-1) as { text: string }).text;
    };
    const withArea = await ask("place-boss-here");
    expect(withArea).toContain("<place>\nThe player is in Mud Burrow (Act 1, area level 3), entered 2 min ago. Before that: Clearfell.");
    expect(await ask("place-no-area-known")).not.toContain("<place>");
  });
});
