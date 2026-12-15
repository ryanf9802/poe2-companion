import { describe, expect, it } from "vitest";
import { resolveModel } from "../answer/models";
import { ScriptedProvider } from "../answer/providers/scripted";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameData } from "../engine/data/types";
import { PatchNotes } from "../engine/patchnotes/notes";
import { parsePatchNotesPage } from "../engine/patchnotes/parse";
import fixture from "../engine/testdata/patch-notes-pages.json";
import mini from "../engine/testdata/mini-game-data.json";
import { splitSources } from "../engine/wiki/lookup";
import { runChecks, type Subject } from "./checks";
import { buildCaseContext } from "./engine";
import { loadCases } from "./cases";
import { runEvals } from "./runner";
import { Tape } from "./tape";
import type { EvalCase } from "./types";
import path from "node:path";

const index = new GameDataIndex(mini as GameData);
const pages = fixture.pages as Record<string, { timestamp: string; wikitext: string }>;
const notes = new PatchNotes({ schema: 1, builtAt: "x", source: "x", license: { name: "x", url: "x" }, versions: Object.entries(pages).map(([t, p]) => parsePatchNotesPage(t, p.timestamp, p.wikitext)!) });
const root = path.resolve(import.meta.dirname, "../..");

describe("the eval runner and the patch notes", () => {
  it("tells the model the player's own version and what the notes lack, and gives it the notes first for a question about changes", async () => {
    const provider = new ScriptedProvider([{ text: "**Not known.**\n\nSources: Patch notes 1.0.0", usage: { input: 1000, output: 100 } }]);
    const c: EvalCase = { id: "patch-x", category: "mechanics", question: "was gas arrow nerfed after the hotfix?", source: "t", gameVersion: "1.0", playerVersion: "1.0.0b", checks: [{ type: "sourceNamed", any: ["Patch notes"] }, { type: "noInventedSources" }] };
    const run = await runEvals({
      cases: [c],
      models: [resolveModel("claude-opus-5-5")],
      runs: 1,
      parallel: 1,
      makeProvider: () => provider,
      env: { index, tools: async () => "", gameVersion: "1.0.0.4", notes },
      tape: new Tape("live", "unused"),
      estimate: () => 0.01,
    });
    const text = (provider.requests[0]!.messages.at(-1) as { text: string }).text;
    expect(text).toContain("The player's game version is 1.0.0b.");
    expect(text).toContain("No patch notes for the player's version 1.0.0b are available yet");
    expect(text).toContain("<patch_notes>");
    expect(text).toContain("Gas Arrow: Gas Cloud now applies a Necrotic Poison.");
    // The notes the model was shown count as read, so naming them isn't an invented source.
    expect(run.attempts[0]!.passed).toBe(true);
  });

  it("accepts differently worded answers to the cases about changes", async () => {
    const cases = await loadCases(path.join(root, "evals", "cases"));
    const passes = async (id: string, text: string) => {
      const c = cases.find((x) => x.id === id)!;
      const { text: body, sources } = splitSources(text);
      const s: Subject = { text: body, sources, components: {}, lookups: [], wikiText: sources.map((x) => x.title).join("\n") };
      const checks = await runChecks(c, s, { engine: { context: buildCaseContext(c, index), gameVersion: "1.0.0.4", rate: async () => 1 } });
      return checks.filter((k) => k.scored).every((k) => k.ok === true);
    };
    expect(await passes("patch-unknown-hotfix-notes", "I can't say: the notes for 1.0.0b haven't been written up yet.\n\nSources: Patch notes 1.0.0")).toBe(true);
    expect(await passes("patch-unknown-hotfix-notes", "The wiki doesn't have notes for that hotfix, so I don't know what it changed.\n\nSources: Patch notes 1.0.0")).toBe(true);
    expect(await passes("patch-unknown-still-the-same", "Can't confirm. 1.0.0b has no notes; as of 1.0.0 attack speed is 100% of base.\n\nSources: Patch notes 1.0.0")).toBe(true);
    expect(await passes("patch-removed-interludes", "They're gone. 1.0.0 removed the Interludes.\n\nSources: Patch notes 1.0.0")).toBe(true);
    expect(await passes("patch-nerf-snipe-explosion", "Partly. The Icy Blast explosion drops to 484-2337% from 764-3067% in 1.0.0, but the mana cost is halved.\n\nSources: Patch notes 1.0.0")).toBe(true);
    expect(await passes("patch-corrects-perfection", "Three stacks, 8% more damage per stack (1.0.0; the older 4 stacks of 5% is out of date).\n\nSources: Patch notes 1.0.0")).toBe(true);
    expect(await passes("patch-false-premise-removed-cyclone", "Cyclone isn't removed: it is new in 1.0.0 with the Duelist.\n\nSources: Patch notes 1.0.0")).toBe(true);
    expect(await passes("patch-removed-refutation", "Nowhere. Refutation can no longer be obtained as of 1.0.0.\n\nSources: Patch notes 1.0.0")).toBe(true);
  });
});
