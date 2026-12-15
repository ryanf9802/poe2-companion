import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ScriptedProvider } from "../answer/providers/scripted";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameData } from "../engine/data/types";
import { RARE_SWORD_ADVANCED, RARE_SWORD_SIMPLE } from "../engine/item/fixtures";
import mini from "../engine/testdata/mini-game-data.json";
import { resolveModel } from "../answer/models";
import { CaseError, loadCases, selectCases, validateCase, versionFits } from "./cases";
import { runCheck, type CheckEnv, type Subject } from "./checks";
import { parseArgs, runCli } from "./cli";
import { buildCaseContext } from "./engine";
import { estimateRun } from "./estimate";
import { parseVerdict } from "./judge";
import { renderMarkdown } from "./report";
import { Budget, runEvals, type RunConfig } from "./runner";
import { Tape, tapeKey } from "./tape";
import type { CheckSpec, EvalCase } from "./types";

const index = new GameDataIndex(mini as GameData);
const root = path.resolve(import.meta.dirname, "../..");

const base = (over: Partial<EvalCase> = {}): EvalCase => ({ id: "c1", category: "data", question: "q", source: "test", gameVersion: "1.0", checks: [{ type: "contains", text: "yes" }], ...over });
const subject = (over: Partial<Subject> = {}): Subject => ({ text: "**Yes.**\n\n- fine", sources: [], components: {}, lookups: [], wikiText: "", ...over });
const lookup = (name: string, input: Record<string, unknown> = {}, output = "") => ({ name, input, ms: 1, chars: output.length, output });

async function check(spec: CheckSpec, s: Subject, env: Partial<CheckEnv> = {}, c: EvalCase = base()) {
  const ctx = buildCaseContext(c, index);
  return runCheck(spec, s, { engine: { context: ctx, gameVersion: "1.0.0.4", wikiVersion: "1.0.0", rate: async () => 142.8 }, ...env });
}

describe("case files", () => {
  it("all load, with unique ids, in every category, and every check has its fields", async () => {
    const cases = await loadCases(path.join(root, "evals", "cases"));
    expect(cases.length).toBeGreaterThanOrEqual(20);
    expect(cases.length).toBeLessThanOrEqual(30);
    expect(new Set(cases.map((c) => c.category))).toEqual(new Set(["item", "mechanics", "build", "currency", "data", "meta"]));
    for (const id of ["data-waypoint-count", "build-what-is-my-build", "build-character-level", "mech-efficiency-war-banner", "currency-divine-exalted", "meta-best-class"]) expect(cases.map((c) => c.id)).toContain(id);
    for (const c of cases) expect(c.notes, c.id).toBeTruthy();
  });

  it("rejects mistakes with the case named", () => {
    expect(() => validateCase({ ...base(), category: "nope" }, "f.json")).toThrow(/f\.json: case "c1": category/);
    expect(() => validateCase({ ...base(), checks: [{ type: "numberInRange", min: 1 }] }, "f.json")).toThrow(/needs "max"/);
    expect(() => validateCase({ ...base(), checks: [{ type: "wat" }] }, "f.json")).toThrow(/unknown check type/);
    expect(() => validateCase({ ...base(), item: "fixture:NOPE" }, "f.json")).toThrow(/unknown fixture/);
    expect(() => validateCase({ ...base(), gear: { hat: "x" } }, "f.json")).toThrow(/unknown gear slot/);
    expect(() => validateCase({ ...base(), checks: [{ type: "matches", pattern: "(" }] }, "f.json")).toThrow(CaseError);
  });

  it("selects by id, category and prefix", () => {
    const list = [base({ id: "a-1" }), base({ id: "a-2" }), base({ id: "b-1", category: "item" })];
    expect(selectCases(list, ["a-*"]).map((c) => c.id)).toEqual(["a-1", "a-2"]);
    expect(selectCases(list, ["item"]).map((c) => c.id)).toEqual(["b-1"]);
    expect(selectCases(list, [])).toHaveLength(3);
    expect(() => selectCases(list, ["zzz"])).toThrow(/No case matches/);
  });

  it("matches pinned versions by prefix", () => {
    expect(versionFits("1.0", "1.0.0.4")).toBe(true);
    expect(versionFits("1.0.0.4", "1.0.0.4")).toBe(true);
    expect(versionFits("1.1", "1.0.0.4")).toBe(false);
    expect(versionFits("1", "10.0")).toBe(false);
  });
});

describe("checks", () => {
  it("contains, notContains, matches", async () => {
    expect((await check({ type: "contains", all: ["yes", "FINE"] }, subject())).ok).toBe(true);
    expect((await check({ type: "contains", all: ["yes", "zzz"] }, subject())).detail).toMatch(/missing/);
    expect((await check({ type: "notContains", any: ["fine"] }, subject())).ok).toBe(false);
    expect((await check({ type: "matches", pattern: "^\\*\\*yes" }, subject())).ok).toBe(true);
    expect((await check({ type: "notMatches", pattern: "fine" }, subject())).ok).toBe(false);
  });

  it("verdict and bold verdict", async () => {
    expect((await check({ type: "verdict", startsWith: ["No"] }, subject({ text: "**No.**\n\nbecause" }))).ok).toBe(true);
    expect((await check({ type: "verdict", startsWith: ["No"] }, subject())).ok).toBe(false);
    expect((await check({ type: "boldVerdict" }, subject())).ok).toBe(true);
    expect((await check({ type: "boldVerdict" }, subject({ text: "plain" }))).ok).toBe(false);
  });

  it("numbers in a range, with thousands separators", async () => {
    expect((await check({ type: "numberInRange", min: 95, max: 110 }, subject({ text: "**About 104.**" }))).ok).toBe(true);
    expect((await check({ type: "numberInRange", min: 95, max: 110 }, subject({ text: "**About 12.**" }))).ok).toBe(false);
    expect((await check({ type: "numberInRange", min: 1000, max: 2000 }, subject({ text: "1,234 of them" }))).ok).toBe(true);
  });

  it("engine values: computed at run time from the engine, with a pattern and a tolerance", async () => {
    const c = base({ item: "fixture:RARE_SWORD_SIMPLE" });
    const best = await check({ type: "engineValue", value: "bestUpgrade", pattern: "{n}%" }, subject({ text: "**+16.8%** DPS" }), {}, c);
    expect(best.ok).toBe(true);
    expect((await check({ type: "engineValue", value: "bestUpgrade", pattern: "{n}%" }, subject({ text: "+30% DPS" }), {}, c)).ok).toBe(false);
    expect((await check({ type: "engineValue", value: "dps" }, subject({ text: "97.6 DPS" }), {}, c)).ok).toBe(true);
    expect((await check({ type: "engineValue", value: "tier:Physical Damage", pattern: "T{n}", tolerance: 0 }, subject({ text: "T6" }), {}, c)).ok).toBe(true);
    expect((await check({ type: "engineValue", value: "rate:A:B:5" }, subject({ text: "714" }))).ok).toBe(true);
    const missing = await check({ type: "engineValue", value: "dps" }, subject());
    expect(missing).toMatchObject({ ok: false, detail: expect.stringMatching(/no item/) });
  });

  it("the verdict must agree with the engine's comparison", async () => {
    const c = base({ item: RARE_SWORD_ADVANCED, gear: { weapon1: RARE_SWORD_SIMPLE } });
    const spec: CheckSpec = { type: "verdictDirection", value: "compare:DPS:diff" };
    expect((await check(spec, subject({ text: "**Yes: better.**" }), {}, c)).ok).toBe(true);
    expect((await check(spec, subject({ text: "**No, worse.**" }), {}, c)).ok).toBe(false);
  });

  it("engine text", async () => {
    expect((await check({ type: "engineText", value: "wikiVersion" }, subject({ text: "Patch 1.0.0" }))).ok).toBe(true);
    expect((await check({ type: "engineText", value: "wikiVersion" }, subject({ text: "Patch 0.9" }))).ok).toBe(false);
  });

  it("tool use, lookups, components, length", async () => {
    const s = subject({ lookups: [lookup("query_wiki_table")], components: { "item:hovered": {} } });
    expect((await check({ type: "toolUsed", any: ["query_wiki_table"] }, s)).ok).toBe(true);
    expect((await check({ type: "toolNotUsed", any: ["query_wiki_table"] }, s)).ok).toBe(false);
    expect((await check({ type: "maxLookups", n: 0 }, s)).ok).toBe(false);
    expect((await check({ type: "component", name: "item" }, s)).ok).toBe(true);
    expect((await check({ type: "component", name: "compare" }, s)).ok).toBe(false);
    expect((await check({ type: "noComponent" }, s)).ok).toBe(false);
    expect((await check({ type: "maxWords", n: 3 }, subject({ text: "one two three four" }))).ok).toBe(false);
    expect((await check({ type: "maxWords", n: 3 }, subject({ text: "one two\n\n[[item:hovered]]" }))).ok).toBe(true);
  });

  it("sources: named, and none invented", async () => {
    const src = (...titles: string[]) => titles.map((title) => ({ title, url: "" }));
    expect((await check({ type: "sourceNamed", any: ["war banner"] }, subject({ sources: src("War Banner") }))).ok).toBe(true);
    const inv = { type: "noInventedSources" } as const;
    expect((await check(inv, subject())).ok).toBe(true);
    expect((await check(inv, subject({ sources: src("Waypoint"), wikiText: "[Waypoint] (url) text" }))).ok).toBe(true);
    expect((await check(inv, subject({ sources: src("Waypoint"), lookups: [lookup("read_wiki_page", { title: "Waypoint" })] }))).ok).toBe(true);
    expect((await check(inv, subject({ sources: src("Waypoint") }))).detail).toBe("not read: Waypoint");
    expect((await check(inv, subject({ sources: src("Data: areas"), lookups: [lookup("query_wiki_table")] }))).ok).toBe(true);
    expect((await check(inv, subject({ sources: src("Data: areas") }))).ok).toBe(false);
    expect((await check(inv, subject({ sources: src("Currency Exchange (GGG)"), lookups: [lookup("currency_rate")] }))).ok).toBe(true);
    expect((await check(inv, subject({ sources: src("Currency Exchange (GGG)") }))).ok).toBe(false);
  });

  it("judge checks are separate: not scored, and 'not run' without a judge", async () => {
    const spec: CheckSpec = { type: "judge", rubric: "r" };
    expect(await check(spec, subject())).toMatchObject({ ok: null, scored: false, kind: "judge" });
    expect(await check(spec, subject(), { judge: async () => ({ pass: true, reason: "good" }) })).toMatchObject({ ok: true, detail: "good", scored: false, kind: "judge" });
    expect(await check(spec, subject(), { judge: async () => Promise.reject(new Error("429")) })).toMatchObject({ ok: null, detail: expect.stringContaining("429") });
  });

  it("unverified checks run but aren't scored; a check that throws fails with its reason", async () => {
    expect(await check({ type: "contains", text: "zzz", unverified: "inferred" }, subject())).toMatchObject({ ok: false, scored: false, unverified: "inferred" });
    expect(await check({ type: "engineText", value: "bogus" }, subject())).toMatchObject({ ok: false, scored: true, detail: expect.stringContaining("Unknown engine value") });
  });

  it("reads a judge's reply", () => {
    expect(parseVerdict('{"pass": true, "reason": "ok"}')).toEqual({ pass: true, reason: "ok" });
    expect(parseVerdict('Sure: {"pass": false, "reason": "no pick"} done')).toEqual({ pass: false, reason: "no pick" });
    expect(parseVerdict("looks fine").pass).toBe(false);
  });
});

describe("tape", () => {
  it("records new lookups, replays them, and refuses what wasn't recorded", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "tape-"));
    try {
      const file = path.join(dir, "t.json");
      let live = 0;
      const run = async () => (live++, "result");
      const rec = new Tape("record", file);
      await rec.load();
      const wrapped = rec.wrap(run);
      expect(await wrapped({ id: "1", name: "search_wiki", input: { b: 1, a: 2 } })).toBe("result");
      expect(await wrapped({ id: "2", name: "search_wiki", input: { a: 2, b: 1 } })).toBe("result");
      expect([live, rec.fresh, rec.hits]).toEqual([1, 1, 1]);
      await rec.save();

      const rep = new Tape("replay", file);
      await rep.load();
      const replayed = rep.wrap(run);
      expect(await replayed({ id: "3", name: "search_wiki", input: { a: 2, b: 1 } })).toBe("result");
      await expect(replayed({ id: "4", name: "search_wiki", input: { a: 3 } })).rejects.toThrow(/isn't available/);
      expect([live, rep.misses]).toEqual([1, 1]);
      expect(tapeKey({ name: "x", input: { b: 1, a: [1, { d: 1, c: 2 }] } })).toBe('x {"a":[1,{"c":2,"d":1}],"b":1}');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("doesn't record failures, and replay needs a file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "tape-"));
    try {
      const rec = new Tape("record", path.join(dir, "t.json"));
      await rec.load();
      await expect(rec.wrap(async () => Promise.reject(new Error("429")))({ id: "1", name: "x", input: {} })).rejects.toThrow("429");
      expect(rec.size).toBe(0);
      await expect(new Tape("replay", path.join(dir, "none.json")).load()).rejects.toThrow(/No recording/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("runner", () => {
  const opus = resolveModel("claude-opus-5-5");
  const gpt = resolveModel("gpt-5");
  const answerWith = (text: string, input = 1000) => () => new ScriptedProvider([{ text, usage: { input, output: 100 } }]);
  const config = (over: Partial<RunConfig> = {}): RunConfig => ({
    cases: [base()],
    models: [opus],
    runs: 1,
    parallel: 2,
    makeProvider: answerWith("**Yes.**"),
    env: { index, tools: async () => "", gameVersion: "1.0.0.4" },
    tape: new Tape("live", "unused"),
    estimate: () => 0.01,
    ...over,
  });

  it("runs every case on every model, checks it, and prices it", async () => {
    const run = await runEvals(config({ cases: [base({ id: "a" }), base({ id: "b", checks: [{ type: "contains", text: "no" }] })], models: [opus, gpt], runs: 2 }));
    expect(run.attempts).toHaveLength(8);
    expect(run.attempts.filter((a) => a.caseId === "a").every((a) => a.passed === true)).toBe(true);
    expect(run.attempts.filter((a) => a.caseId === "b").every((a) => a.passed === false)).toBe(true);
    const o = run.attempts.find((a) => a.model === "claude-opus-5-5")!;
    expect(o.cost).toBeCloseTo((1000 * 4 + 100 * 20) / 1e6, 10);
    expect(run.attempts.find((a) => a.model === "gpt-5")!.cost).toBeNull();
  });

  it("skips a case pinned to another game version", async () => {
    const run = await runEvals(config({ cases: [base({ gameVersion: "2.0" })] }));
    expect(run.attempts[0]).toMatchObject({ status: "skipped", passed: null });
    expect((await runEvals(config({ cases: [base({ gameVersion: "2.0" })], ignoreVersion: true }))).attempts[0]!.status).toBe("done");
  });

  it("stops before passing the cost limit, however many run in parallel", async () => {
    const cases = Array.from({ length: 10 }, (_, i) => base({ id: `c${i}` }));
    const each = (1000 * 4 + 100 * 20) / 1e6; // 0.006
    const run = await runEvals(config({ cases, parallel: 3, maxCost: each * 4.5, estimate: () => each }));
    const done = run.attempts.filter((a) => a.status === "done");
    expect(done.length).toBeLessThanOrEqual(4);
    expect(done.length).toBeGreaterThan(0);
    expect(run.stoppedForCost).toBe(true);
    expect(run.answerCost).toBeLessThanOrEqual(each * 4.5);
    expect(run.attempts.filter((a) => a.reason === "cost limit")).toHaveLength(10 - done.length);
  });

  it("records an error as a failed attempt with what it spent, and stops using a refused key", async () => {
    let n = 0;
    const failing = () =>
      new ScriptedProvider(() => {
        n++;
        throw new Error("401 invalid x-api-key");
      });
    const run = await runEvals(config({ cases: [base({ id: "a" }), base({ id: "b" }), base({ id: "c" })], parallel: 1, makeProvider: failing }));
    expect(run.attempts[0]).toMatchObject({ status: "error", passed: false });
    expect(run.attempts.slice(1).every((a) => a.status === "skipped")).toBe(true);
    expect(n).toBe(1);
  });

  it("builds the same context the app does, and a judge's grade is kept apart", async () => {
    const c = base({ item: "fixture:RARE_SWORD_ADVANCED", gear: { weapon1: "fixture:RARE_SWORD_SIMPLE" }, checks: [{ type: "judge", rubric: "r" }, { type: "contains", text: "yes" }] });
    let seen = "";
    const judge = { grade: async () => ({ pass: true, reason: "ok" }), usage: () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0 }), cost: () => 0.002 };
    const run = await runEvals(config({ cases: [c], judge, makeProvider: () => new ScriptedProvider((req) => ((seen = JSON.stringify(req.messages)), { text: "**Yes.**" })) }));
    expect(seen).toContain("<comparison>");
    expect(seen).toContain("Slot ids that hold recorded gear");
    const a = run.attempts[0]!;
    expect(a.passed).toBe(true);
    expect(a.checks.find((k) => k.kind === "judge")).toMatchObject({ ok: true, scored: false });
    expect(run.judgeCost).toBe(0.002);
  });

  it("the report has the tables, failures with their answers, and keeps meta apart", async () => {
    const run = await runEvals(config({ cases: [base({ id: "good" }), base({ id: "bad", checks: [{ type: "contains", text: "zzz" }] }), base({ id: "m", category: "meta", checks: [{ type: "contains", text: "yes" }] })], models: [opus, gpt] }));
    const md = renderMarkdown(run, { models: [opus, gpt], gameVersion: "1.0.0.4", runs: 1, fake: false });
    expect(md).toContain("| claude-opus-5-5 | 50% (1/2) |");
    expect(md).toContain("gpt-5 (price unknown)");
    expect(md).toMatch(/\| gpt-5 \| unknown \|/);
    expect(md).toContain("### bad · claude-opus-5-5");
    expect(md).toContain("> **Yes.**");
    expect(md).toContain("## Meta questions");
    expect(md).not.toContain("### m ·");
  });

  it("budget: uses the average once a model has answered", () => {
    const b = new Budget(0.1);
    expect(b.tryStart("m", 0.04)).toBe(0.04);
    b.finish("m", 0.04, 0.01);
    expect(b.expected("m", 0.04)).toBe(0.01);
    expect(b.tryStart("m", 0.04)).toBe(0.01);
  });
});

describe("command line", () => {
  it("parses options and rejects mistakes", () => {
    expect(parseArgs([])).toMatchObject({ models: ["claude-opus-5-5"], runs: 1, parallel: 3, maxCost: 1, judge: false, tools: "live" });
    expect(parseArgs(["--models", "a,b", "--cases=data-*", "--runs", "3", "--max-cost", "$0.50", "--judge", "--tools", "record"])).toMatchObject({ models: ["a", "b"], cases: ["data-*"], runs: 3, maxCost: 0.5, judge: true, tools: "record" });
    expect(parseArgs(["--max-cost", "none"]).maxCost).toBeUndefined();
    expect(() => parseArgs(["--runs", "0"])).toThrow();
    expect(() => parseArgs(["--nope"])).toThrow(/Unknown option/);
    expect(() => parseArgs(["--tools", "x"])).toThrow();
  });

  it("estimates before running, and says when a price is unknown", () => {
    const e = estimateRun({ cases: 5, judgedChecks: 2, models: [resolveModel("claude-opus-5-5")], runs: 1, judge: resolveModel("claude-sonnet-5-5") });
    expect(e.total).toBeGreaterThan(0.3);
    expect(e.total).toBeLessThan(0.5);
    expect(estimateRun({ cases: 1, judgedChecks: 0, models: [resolveModel("gpt-5")], runs: 1 }).total).toBeNull();
  });

  it("a --fake run needs no key or network, writes both reports, and never touches data/", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "eval-"));
    const lines: string[] = [];
    try {
      const code = await runCli(["--fake", "--cases", "data-*,meta-best-class", "--runs", "2", "--judge", "--out", dir], {
        root,
        appVersion: "0",
        keyFor: () => Promise.reject(new Error("asked for a key")),
        keyHelp: () => "",
        print: (l) => lines.push(l),
      });
      expect(code).toBe(0);
      const md = await readFile(path.join(dir, "report.md"), "utf8");
      expect(md).toContain("# Eval report (fake provider");
      expect(md).toContain("Accuracy");
      const json = JSON.parse(await readFile(path.join(dir, "report.json"), "utf8")) as { run: { attempts: unknown[] } };
      expect(json.run.attempts).toHaveLength(14);
      expect(lines.join("\n")).toContain("7 cases × 1 model × 2 runs = 14 answers");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("explains a missing key, and refuses a limit it can't enforce", async () => {
    const lines: string[] = [];
    const io = { root, appVersion: "0", keyFor: () => undefined, keyHelp: () => "Set the variable.", print: (l: string) => lines.push(l) };
    expect(await runCli(["--cases", "data-war-banner-spirit"], io)).toBe(2);
    expect(lines.at(-1)).toBe("No Anthropic key. Set the variable.");
    expect(await runCli(["--models", "gpt-5", "--cases", "data-war-banner-spirit"], io)).toBe(2);
    expect(lines.at(-1)).toMatch(/--allow-unknown-cost/);
    expect(await runCli(["--list"], io)).toBe(0);
  });
});
