import { describe, expect, it } from "vitest";
import { averagesByModel, costOf, formatCostLine, makeRecord, searchesUnpriced, summarizeRecent, type CostRecord } from "./cost";
import { listModels, MODELS, playerModel, resolveModel, DEFAULT_MODEL_ID } from "./models";
import { NO_USAGE } from "./types";

const opus = resolveModel("claude-opus-5-5");
const usage = { ...NO_USAGE, input: 10_000, output: 1_000 };

describe("costOf", () => {
  it("prices tokens per million", () => {
    expect(costOf(usage, opus)).toBeCloseTo(0.04 + 0.02, 10);
    expect(costOf({ ...usage, cacheRead: 100_000, cacheWrite: 10_000 }, opus)).toBeCloseTo(0.06 + 0.04 + 0.05, 10);
  });

  it("matches the maintainer's prices", () => {
    const per = (id: string) => costOf({ ...NO_USAGE, input: 1_000_000, output: 1_000_000 }, resolveModel(id));
    expect(per("claude-opus-5-5")).toBe(24);
    expect(per("claude-sonnet-5-5")).toBe(12);
    expect(per("claude-haiku-5-5")).toBeCloseTo(0.6, 10);
  });

  it("is unknown, not zero, when a needed price is missing", () => {
    expect(costOf(usage, resolveModel("gpt-5"))).toBeNull();
    expect(costOf(NO_USAGE, resolveModel("gpt-5"))).toBe(0);
    // Searches without a confirmed price are left out of the figure, and the record says so.
    expect(costOf({ ...usage, searches: 1 }, opus)).toBe(costOf(usage, opus));
    expect(searchesUnpriced({ ...usage, searches: 1 }, opus)).toBe(true);
    expect(searchesUnpriced(usage, opus)).toBe(false);
    expect(costOf({ ...usage, searches: 2 }, { ...opus, searchPerK: 10 })).toBeCloseTo(costOf(usage, opus)! + 0.02, 10);
  });
});

describe("models", () => {
  it("come from the data file, with a default and prices that say when they were checked", () => {
    expect(resolveModel(undefined).id).toBe(DEFAULT_MODEL_ID);
    expect(DEFAULT_MODEL_ID).toBe("claude-haiku-5-5");
    for (const m of MODELS) expect(m.inputPerM === null || m.pricesChecked !== null).toBe(true);
  });

  it("offers Haiku and Sonnet, and a saved model that is no longer offered falls back to the default", () => {
    expect(listModels().filter((m) => m.provider === "anthropic").map((m) => m.id).sort()).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    expect(playerModel("claude-opus-5-5").id).toBe("claude-haiku-5-5");
    expect(playerModel("claude-sonnet-5-5").id).toBe("claude-sonnet-5-5");
    expect(playerModel(undefined).id).toBe("claude-haiku-5-5");
    expect(resolveModel("claude-opus-5-5").id).toBe("claude-opus-5-5");
  });

  it("leaves OpenAI prices unknown until confirmed", () => {
    for (const m of MODELS.filter((x) => x.provider === "openai")) expect([m.inputPerM, m.outputPerM]).toEqual([null, null]);
  });

  it("accepts an id that isn't listed, with an unknown price", () => {
    expect(resolveModel("openai:some-new-model")).toMatchObject({ provider: "openai", id: "some-new-model", inputPerM: null });
    expect(resolveModel("claude-future-9")).toMatchObject({ provider: "anthropic", inputPerM: null });
    expect(resolveModel("anthropic:claude-opus-5-5").inputPerM).toBe(4);
  });
});

describe("records and summaries", () => {
  const rec = (t: string, cost: number | null, model = "claude-opus-5-5"): CostRecord => ({ t, provider: "anthropic", model, input: 100, output: 10, cacheRead: 0, cacheWrite: 0, searches: 0, lookups: 1, rounds: 2, ms: 2000, item: false, cost });

  it("keeps no question text", () => {
    const r = makeRecord({ model: opus, usage, lookups: 2, rounds: 3, ms: 1234.6, item: true, now: new Date("2026-12-15T10:00:00Z") });
    expect(r).toMatchObject({ t: "2026-12-15T10:00:00.000Z", provider: "anthropic", model: "claude-opus-5-5", input: 10_000, output: 1_000, lookups: 2, rounds: 3, ms: 1235, item: true });
    expect(Object.keys(r).sort()).toEqual(["cacheRead", "cacheWrite", "cost", "input", "item", "lookups", "model", "ms", "output", "provider", "rounds", "searches", "t"]);
  });

  it("says when web searches aren't in the cost", () => {
    const now = new Date(2026, 11, 15, 12);
    const r = makeRecord({ model: opus, usage: { ...usage, searches: 2 }, lookups: 0, rounds: 2, ms: 5000, item: false, now: new Date(2026, 11, 15, 9) });
    expect(r.searchesUnpriced).toBe(true);
    expect(formatCostLine(summarizeRecent([r], now))).toMatch(/\(web searches not included\)$/);
    expect(formatCostLine(summarizeRecent([rec(new Date(2026, 11, 15, 9).toISOString(), 0.5)], now))).not.toMatch(/web searches/);
  });

  it("totals today and the last 30 days", () => {
    const now = new Date(2026, 11, 15, 12, 0, 0);
    const at = (daysAgo: number, hour = 9) => new Date(2026, 11, 15 - daysAgo, hour).toISOString();
    const s = summarizeRecent([rec(at(0), 0.1), rec(at(0), 0.2), rec(at(5), 1), rec(at(29), 2), rec(at(31), 50)], now);
    expect(s.today).toMatchObject({ answers: 2 });
    expect(s.today.cost).toBeCloseTo(0.3, 10);
    expect(s.last30.answers).toBe(4);
    expect(s.last30.cost).toBeCloseTo(3.3, 10);
    expect(formatCostLine(s)).toBe("Spent today $0.30 · last 30 days $3.30");
  });

  it("shows unpriced answers as unknown, not free", () => {
    const now = new Date(2026, 11, 15, 12);
    const t = new Date(2026, 11, 15, 9).toISOString();
    expect(formatCostLine(summarizeRecent([rec(t, null)], now))).toBe("Spent today cost unknown · last 30 days cost unknown");
    expect(formatCostLine(summarizeRecent([rec(t, 0.5), rec(t, null)], now))).toContain("$0.50 + 1 unpriced");
    expect(formatCostLine(summarizeRecent([], now))).toBe("Spent today $0.00 · last 30 days $0.00");
  });

  it("averages by model", () => {
    const avg = averagesByModel([rec("2026-12-15T00:00:00Z", 0.1), rec("2026-12-15T00:00:00Z", 0.3), rec("2026-12-15T00:00:00Z", null, "gpt-5")]);
    expect(avg[0]).toMatchObject({ model: "claude-opus-5-5", answers: 2, unpriced: 0 });
    expect(avg[0]!.avgCost).toBeCloseTo(0.2, 10);
    expect(avg[1]).toMatchObject({ model: "gpt-5", avgCost: null, unpriced: 1 });
  });
});
