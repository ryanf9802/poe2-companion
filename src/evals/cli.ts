import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createProvider } from "../answer/providers";
import { loadGameTables, loadWikiSearch } from "../answer/knowledge";
import { makeToolRunner } from "../answer/tools";
import { loadPatchNotes } from "../answer/patchNotes";
import { JUDGE_MODEL_ID, PROVIDER_NAMES, DEFAULT_MODEL_ID, cheapestModel, resolveModel } from "../answer/models";
import { EXTRACT_VARIANTS } from "../answer/memoryExtract";
import { runExtractProbe } from "./extractProbe";
import type { ModelInfo, Provider, ProviderId } from "../answer/types";
import { createLookups } from "../answer/knowledge";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameData } from "../engine/data/types";
import { GameTables } from "../engine/data/tablesQuery";
import { areaLookupFrom, setAreaLookup } from "../engine/place";
import type { GameTablesFile } from "../engine/data/tables";
import miniTables from "../engine/testdata/mini-game-tables.json";
import mini from "../engine/testdata/mini-game-data.json";
import { CaseError, loadCases, selectCases, usesWeb } from "./cases";
import { estimateAnswer, estimateRun } from "./estimate";
import { fakeModel, fakeTools } from "./fake";
import { makeJudge } from "./judge";
import { renderJson, renderMarkdown } from "./report";
import { runEvals } from "./runner";
import { Tape, type TapeMode } from "./tape";

export interface CliIo {
  /** The repo folder: cases are in evals/cases, game data in data/. */
  root: string;
  appVersion: string;
  /** The key for a provider, or undefined. Must never be printed. */
  keyFor: (provider: ProviderId) => string | undefined | Promise<string | undefined>;
  /** What to tell the person to do when a key is missing. */
  keyHelp: (provider: ProviderId) => string;
  print: (line: string) => void;
}

const HELP = `npm run eval -- [options]

  --models a,b        Model ids from src/answer/models.json, or provider:id for any other (default: ${DEFAULT_MODEL_ID})
  --cases x,y         Case ids, categories (item, mechanics, build, currency, data, meta) or prefixes like "data-*" (default: all)
  --runs n            Times each case runs per model (default 1). With more than one, the report shows how often each case passes
  --web mode          auto (default: meta cases search the web, the rest don't), on (every case may) or off. Searches cost real money
                      (about 45,000 input tokens a question) and can't be recorded, so each run sees the web as it is that day
  --max-cost 1.00     Stop before spending more than this many dollars (default 1.00; "none" for no limit)
  --parallel n        Answers in flight at once (default 3)
  --judge             Also grade the model-graded checks, with the fixed grader model (--judge-model to change it)
  --tools mode        live (default), record (reuse recorded lookups, add new ones) or replay (recordings only)
  --recording file    The recording file (default evals/recordings/tools.json)
  --base-url url      A service compatible with OpenAI's API, for OpenAI models
  --fake              A scripted stand-in for the model: no key, no network. Tests the runner itself
  --dry-run           Print the estimate and stop
  --list              List the cases and stop
  --ignore-version    Run cases written for another game version
  --allow-unknown-cost  Run models whose price is unknown even with a cost limit (the limit can't cover them)
  --out dir           Where to write the report (default evals/reports/<time>)
  --extract           Instead of the cases: run only the memory extraction call, on the cheapest model of the first model's provider, over about 20
                      messages (what the player says about themselves, gear, and what must save nothing), and print what the model sent and what
                      became of it. No answers are made. Costs a few cents. With --runs n for repeats and --variant a,b,c,d to compare schemas and prompts
  --variant a,b,c,d   With --extract: the variants to compare (default: all). a three lists; b the same, all required; c one flat required list; d as c with examples
`;

interface Args {
  models: string[];
  cases: string[];
  runs: number;
  web: "auto" | "on" | "off";
  parallel: number;
  maxCost: number | undefined;
  judge: boolean;
  judgeModel: string;
  tools: TapeMode;
  recording?: string;
  baseUrl?: string;
  fake: boolean;
  dryRun: boolean;
  list: boolean;
  ignoreVersion: boolean;
  allowUnknownCost: boolean;
  out?: string;
  help: boolean;
  extract: boolean;
  variant: string[];
}

class UsageError extends Error {}

const BOOLEAN = new Set(["judge", "fake", "dry-run", "list", "ignore-version", "allow-unknown-cost", "help", "extract"]);
const KNOWN = new Set([...BOOLEAN, "models", "cases", "runs", "web", "max-cost", "parallel", "judge-model", "tools", "recording", "base-url", "out", "variant"]);

export function parseArgs(argv: string[]): Args {
  const raw = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) throw new UsageError(`Unexpected "${a}". Try --help.`);
    const eq = a.indexOf("=");
    const name = a.slice(2, eq < 0 ? undefined : eq);
    if (!KNOWN.has(name)) throw new UsageError(`Unknown option --${name}. Try --help.`);
    if (BOOLEAN.has(name)) raw.set(name, true);
    else {
      const value = eq >= 0 ? a.slice(eq + 1) : argv[++i];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`--${name} needs a value.`);
      raw.set(name, value);
    }
  }
  const text = (k: string): string | undefined => (typeof raw.get(k) === "string" ? (raw.get(k) as string) : undefined);
  const list = (k: string, fallback: string[] = []): string[] =>
    text(k)
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean) ?? fallback;
  const int = (k: string, fallback: number): number => {
    const v = text(k);
    if (v === undefined) return fallback;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw new UsageError(`--${k} must be a whole number of at least 1.`);
    return n;
  };
  const cost = text("max-cost");
  let maxCost: number | undefined = 1;
  if (cost === "none") maxCost = undefined;
  else if (cost !== undefined) {
    maxCost = Number(cost.replace(/^\$/, ""));
    if (!Number.isFinite(maxCost) || maxCost <= 0) throw new UsageError('--max-cost must be a dollar amount above 0, or "none".');
  }
  const web = text("web") ?? "auto";
  if (!["auto", "on", "off"].includes(web)) throw new UsageError("--web must be auto, on or off.");
  const tools = text("tools") ?? "live";
  if (!["live", "record", "replay"].includes(tools)) throw new UsageError("--tools must be live, record or replay.");
  return {
    models: list("models", [DEFAULT_MODEL_ID]),
    cases: list("cases"),
    runs: int("runs", 1),
    web: web as Args["web"],
    parallel: int("parallel", 3),
    maxCost,
    judge: raw.has("judge"),
    judgeModel: text("judge-model") ?? JUDGE_MODEL_ID,
    tools: tools as TapeMode,
    recording: text("recording"),
    baseUrl: text("base-url"),
    fake: raw.has("fake"),
    dryRun: raw.has("dry-run"),
    list: raw.has("list"),
    ignoreVersion: raw.has("ignore-version"),
    allowUnknownCost: raw.has("allow-unknown-cost"),
    out: text("out"),
    help: raw.has("help"),
    extract: raw.has("extract"),
    variant: list("variant"),
  };
}

const usd = (n: number | null): string => (n === null ? "unknown" : n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);

async function loadIndex(root: string, fake: boolean, print: (l: string) => void): Promise<GameDataIndex> {
  try {
    return new GameDataIndex(JSON.parse(await readFile(path.join(root, "data", "game-data.json"), "utf8")) as GameData);
  } catch {
    if (!fake) throw new UsageError("No game data in data/. Run `npm run data` first.");
    print("No game data in data/: using the small test data (fake run).");
    return new GameDataIndex(mini as GameData);
  }
}

/** The game tables: the real file, else (in a fake run) the small test data, else none, and the run goes on the way the app does without them. */
async function loadTables(root: string, fake: boolean, print: (l: string) => void): Promise<GameTables | undefined> {
  const tables = await loadGameTables(path.join(root, "data"));
  setAreaLookup(tables && areaLookupFrom(tables));
  if (tables) return tables;
  if (fake) {
    print("No game tables in data/: using the small test data (fake run).");
    return new GameTables(miniTables as unknown as GameTablesFile);
  }
  print("No game tables in data/ (`npm run data` builds them): cases that need them will fail, and the rest run on the wiki alone.");
  return undefined;
}

/** Run the evals. Returns the exit code. */
export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const { print } = io;
  try {
    const args = parseArgs(argv);
    if (args.help) {
      print(HELP);
      return 0;
    }
    if (args.extract) {
      const variants = args.variant.length ? args.variant : Object.keys(EXTRACT_VARIANTS);
      const unknown = variants.filter((v) => !EXTRACT_VARIANTS[v]);
      if (unknown.length) throw new UsageError(`Unknown variant ${unknown.join(", ")}. Variants: ${Object.keys(EXTRACT_VARIANTS).join(", ")}.`);
      if (args.fake) throw new UsageError("--extract needs a real model: there is no fake mode for it.");
      const model = cheapestModel(resolveModel(args.models[0]).provider);
      const key = await io.keyFor(model.provider);
      if (!key) throw new UsageError(`No ${PROVIDER_NAMES[model.provider]} key. ${io.keyHelp(model.provider)}`);
      const tables = await loadTables(io.root, false, print);
      await runExtractProbe({ provider: createProvider(model, { apiKey: key, baseUrl: args.baseUrl }), model, variants, runs: args.runs, tables, print });
      return 0;
    }
    const all = await loadCases(path.join(io.root, "evals", "cases"));
    const cases = selectCases(all, args.cases);
    if (args.list) {
      for (const c of cases) print(`${c.id.padEnd(36)} ${c.category.padEnd(10)} ${c.checks.length} checks${usesWeb(c, args.web) ? " web" : "    "}  ${c.question.slice(0, 70)}`);
      print(`\n${cases.length} cases`);
      return 0;
    }

    const models: ModelInfo[] = args.models.map(resolveModel);
    const judgeModel = args.judge ? resolveModel(args.judgeModel) : undefined;
    const judgedChecks = cases.reduce((n, c) => n + c.checks.filter((k) => k.type === "judge").length, 0);
    const webCases = cases.filter((c) => usesWeb(c, args.web)).length;
    const est = estimateRun({ cases: cases.length, judgedChecks: args.judge ? judgedChecks : 0, models, runs: args.runs, judge: judgeModel, webCases });

    print(`${cases.length} cases × ${models.length} model${models.length === 1 ? "" : "s"} × ${args.runs} run${args.runs === 1 ? "" : "s"} = ${est.answers} answers${args.fake ? " (fake provider)" : ""}`);
    for (const p of est.perModel) print(`  ${p.model.padEnd(24)} ${p.answers} × about ${usd(p.each)}${p.webAnswers ? ` (${p.webAnswers} of them search the web, about ${usd(estimateAnswer(models.find((m) => m.id === p.model)!, true))} each)` : ""} = ${p.total === null ? "unknown" : `about ${usd(p.total)}`}`);
    if (webCases && !args.fake) print("  web searches themselves are billed separately and their price isn't confirmed: the figures above are tokens only");
    if (est.judging) print(`  judging (${judgeModel!.id}): ${est.judging.checks} checks, about ${usd(est.judging.total)}`);
    print(`  estimated total: ${args.fake ? "$0.00 (fake)" : est.total === null ? "unknown (some prices aren't confirmed)" : `about ${usd(est.total)}`}${args.maxCost !== undefined ? `, limit ${usd(args.maxCost)}` : ", no limit"}`);
    print("  (a rough guess from typical token counts: real answers vary a lot)");

    const unknown = [...models, ...(judgeModel ? [judgeModel] : [])].filter((m) => estimateAnswer(m) === null);
    if (!args.fake && unknown.length && args.maxCost !== undefined && !args.allowUnknownCost) {
      throw new UsageError(`No confirmed price for ${unknown.map((m) => m.id).join(", ")}, so --max-cost can't cover ${unknown.length === 1 ? "it" : "them"}. Pass --allow-unknown-cost to run anyway, or --max-cost none.`);
    }
    if (args.dryRun) return 0;

    // Keys: only for providers in use, and never printed.
    const keys = new Map<ProviderId, string | undefined>();
    if (!args.fake) {
      for (const provider of new Set([...models, ...(judgeModel ? [judgeModel] : [])].map((m) => m.provider))) {
        const key = await io.keyFor(provider);
        if (!key) throw new UsageError(`No ${PROVIDER_NAMES[provider]} key. ${io.keyHelp(provider)}`);
        keys.set(provider, key);
      }
    }
    const index = await loadIndex(io.root, args.fake, print);
    const search = await loadWikiSearch(path.join(io.root, "data"));
    const tables = await loadTables(io.root, args.fake, print);
    const lookups = createLookups(search, io.appVersion);
    const notes = await loadPatchNotes(path.join(io.root, "data"));
    // The current major patch's release date, told to the model and used to spot stale sources. One wiki request, not made in a fake run.
    const patch = args.fake || !webCases ? undefined : await lookups.patch(index.data.gameVersion);
    if (webCases && !args.fake) print(patch?.date ? `Current patch ${patch.version}, released ${patch.date} (from the wiki).` : "The wiki didn't give the current patch's release date: the stale-source check can't run.");
    const makeProvider = (m: ModelInfo): Provider => (args.fake ? fakeModel() : createProvider(m, { apiKey: keys.get(m.provider), baseUrl: args.baseUrl }));
    const tape = new Tape(args.tools, args.recording ?? path.join(io.root, "evals", "recordings", "tools.json"));
    await tape.load();

    print("");
    const run = await runEvals({
      cases,
      models,
      runs: args.runs,
      parallel: args.parallel,
      maxCost: args.fake ? undefined : args.maxCost,
      makeProvider,
      judge: judgeModel ? makeJudge(makeProvider(judgeModel), judgeModel) : undefined,
      env: { index, search, tables, tools: args.fake ? fakeTools : makeToolRunner({ ...lookups, tables, notes: () => notes }), notes, gameVersion: index.data.gameVersion, wikiVersion: search?.meta.latestVersion, patch },
      tape,
      ignoreVersion: args.ignoreVersion || args.fake,
      estimate: args.fake ? () => 0 : estimateAnswer,
      web: args.web,
      onProgress: print,
    });
    await tape.save();

    const info = { models, gameVersion: index.data.gameVersion, wikiVersion: search?.meta.latestVersion, judgeModel: judgeModel?.id, runs: args.runs, fake: args.fake };
    const dir = args.out ?? path.join(io.root, "evals", "reports", run.startedAt.replace(/[:.]/g, "-"));
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "report.md"), renderMarkdown(run, info));
    await writeFile(path.join(dir, "report.json"), renderJson(run, info));
    const spent = run.answerCost + (run.judgeCost ?? 0);
    print(`\nSpent ${args.fake ? "$0.00 (fake)" : usd(spent)}${run.stoppedForCost ? ". Stopped early to stay under the cost limit." : ""}`);
    print(`Report: ${path.join(dir, "report.md")}`);
    return 0;
  } catch (err) {
    if (err instanceof UsageError || err instanceof CaseError) {
      print(err.message);
      return 2;
    }
    throw err;
  }
}

