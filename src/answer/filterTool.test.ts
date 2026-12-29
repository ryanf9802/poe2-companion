import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { analyzeItem } from "../engine/analyze";
import { DIVINE_ORB, FIXTURE_FOLDERS, NORMAL_IRON_RING, writeFixtureFolder } from "../engine/filter/fixtures";
import { FilterSource } from "../engine/filter";
import { parseItem } from "../engine/item/parse";
import { index } from "../engine/market/fixtures";
import { answer } from "./pipeline";
import { ScriptedProvider } from "./providers/scripted";
import { pickItem, type RefItem } from "./context";
import { systemPromptFor } from "./prompt";
import { FILTER_TOOL, makeToolRunner, toolsFor, type FilterBackend } from "./tools";
import { WikiLookup } from "../engine/wiki/lookup";
import { ExchangeRates } from "../engine/exchange";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const items: RefItem[] = [DIVINE_ORB, NORMAL_IRON_RING].map((text, i) => {
  const report = analyzeItem(parseItem(text), index);
  return { ref: `item${i + 1}`, name: report.item.name ?? report.item.baseType, report };
});

function runner(fixture: keyof typeof FIXTURE_FOLDERS | undefined, extra: Partial<FilterBackend> = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "poe2c-filter-tool-"));
  dirs.push(dir);
  if (fixture) writeFixtureFolder(dir, FIXTURE_FOLDERS[fixture]!);
  const filters: FilterBackend = { source: new FilterSource(() => dir), item: (ref) => pickItem(items, ["item1", "item2"], "item2", ref), level: () => 30, ...extra };
  const run = makeToolRunner({ wiki: {} as WikiLookup, rates: {} as ExchangeRates, filters });
  return (input: Record<string, unknown>) => run({ id: "t", name: "item_filter", input });
}

describe("the item_filter tool", () => {
  it("is offered only when asked for, and its prompt rules go with it", () => {
    expect(toolsFor(true).map((t) => t.name)).not.toContain("item_filter");
    expect(toolsFor(true, false, false, true)).toContain(FILTER_TOOL);
    expect(systemPromptFor(true)).not.toContain("item_filter");
    expect(systemPromptFor(true, false, false, false, true)).toMatch(/never say the app can place or edit one/);
  });

  it("with no item, says which filter the player is on", async () => {
    const text = await runner("online")({});
    expect(text).toMatch(/Active filter: "Fixture-2semistr-PoE2"/);
    expect(text).toMatch(/strictness Semi-Strict \(2 of 6\)/);
    expect(text).toMatch(/last updated 2026-12-01T10:00:00Z/);
  });

  it("with an item, says what the filter does and which block decides it", async () => {
    const run = runner("online", { areaLevel: () => 70 });
    expect(await run({ item: "item1" })).toMatch(/SHOWS it[\s\S]*\$tier->divine/);
    const ring = await run({ item: "item2" });
    expect(ring).toMatch(/HIDES it/);
    expect(ring).toMatch(/Hiding Rules/);
    expect(ring).toMatch(/Area level: 70 \(from the game log/);
  });

  it("can't tell without the area level, and the model's area_level settles it", async () => {
    const run = runner("online");
    expect(await run({ item: "item2" })).toMatch(/CAN'T TELL/);
    expect(await run({ item: "item2", area_level: 60 })).toMatch(/SHOWS it/);
  });

  it("gives the setup and build guide facts, with the level's strictness", async () => {
    const run = runner("online");
    const setup = await run({ topic: "setup" });
    expect(setup).toMatch(/For a level 30 character \(levelling\): recommend Semi-Strict \(2\)/);
    expect(setup).toMatch(/Options > Game, then pick the filter/);
    expect(setup).toMatch(/Active filter: "Fixture/);
    expect(await run({ topic: "build_guides" })).toMatch(/does NOT take Path of Building codes/);
  });

  it("reviews the filter against the character's level", async () => {
    const at92 = await runner("neversinkSemi", { level: () => 92 })({ topic: "fit" });
    expect(at92).toMatch(/VERDICT: consider stricter/);
    expect(at92).toMatch(/NeverSink-3strict-PoE2/);
    const at20 = await runner("neversinkVeryStrict", { level: () => 20 })({ topic: "fit" });
    expect(at20).toMatch(/VERDICT: consider looser/);
    expect(at20).toMatch(/Semi-Strict/);
    expect(await runner("neversinkSemi", { level: () => undefined })({ topic: "fit" })).toMatch(/can't tell without the level/);
    expect(await runner("online", { level: () => 92 })({ topic: "fit" })).toMatch(/can't judge this filter/);
    expect(await runner("none")({ topic: "fit" })).toMatch(/No filter to review/);
  });

  it("says why there is no filter, and refuses an item it doesn't have", async () => {
    expect(await runner(undefined)({})).toMatch(/no-config/);
    expect(await runner("none")({})).toMatch(/No item filter is selected/);
    await expect(runner("online")({ item: "item9" })).rejects.toThrow(/There is no item item9/);
  });

  it("works end to end through the answer pipeline", async () => {
    const run = runner("online", { areaLevel: () => 70 });
    const provider = new ScriptedProvider((r) => (r.messages.at(-1)!.role !== "tool" ? { toolCalls: [{ name: "item_filter", input: { item: "item2" } }] } : { text: "**Your filter hides it.**\n\n- A Hiding Rules block." }));
    const r = await answer({ provider, run: async (call) => run(call.input ?? {}), tools: toolsFor(false, false, false, true), history: [], question: "why is this hidden?" });
    expect(r.lookups.map((l) => l.name)).toEqual(["item_filter"]);
    expect(r.lookups[0]!.output).toMatch(/HIDES it/);
    expect(provider.requests[0]!.system).toContain("item_filter");
    // Asking about a filter is not a reason to go and search the web.
    expect(r.warnings.join(" ")).not.toMatch(/web/);
  });
});
