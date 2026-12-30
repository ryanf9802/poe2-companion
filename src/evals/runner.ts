import { costOf } from "../answer/cost";
import { ModelTimeoutError, TIMEOUT_MESSAGE, type StallInfo } from "../answer/providers/watchdog";
import { itemTerms } from "../answer/context";
import { buildLine, rememberedSkills, type MemoryFile } from "../engine/memory";
import { followUpHints } from "../answer/followUp";
import { reviewFor } from "../answer/review";
import { forgemarkFacts } from "../answer/forgemark";
import { buildFactsFor, runBuildTool } from "../answer/buildAdvice";
import { gameDataContextFor, wikiContextFor } from "../answer/knowledge";
import { placeHint } from "../engine/place";
import { patchCorrections, patchNotesContext } from "../answer/patchNotes";
import type { PatchNotes } from "../engine/patchnotes/notes";
import { todayOf, type PatchInfo } from "../answer/patch";
import { analyzeText, memoryText } from "../answer/context";
import { answer } from "../answer/pipeline";
import { cheapestModel } from "../answer/models";
import { classInfoFrom } from "../answer/memoryPlaces";
import { extractMemory, setupStatement, type ExtractDetail } from "../answer/memoryExtract";
import { autoSave, memoryRefs, newChanges, rememberedBaseline, runMemoryTool, type MemoryBackend, type MemoryChanges } from "../answer/memoryTools";
import { runFilterTool, runGameData, runMarketTool, runPriceCheck, toolsFor, type FilterBackend, type ToolRunner } from "../answer/tools";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FilterSource } from "../engine/filter";
import { FIXTURE_FOLDERS, writeFixtureFolder } from "../engine/filter/fixtures";
import { runDocTool, type DocBackend } from "../answer/docsTool";
import { stateForModel } from "../engine/docs";
import { seededDocs } from "./docs";
import { withEstimate } from "../engine/trade/answer";
import { recordedService } from "../engine/trade/recorded";
import type { PriceService } from "../engine/trade/service";
import { isPriceQuestion, nameContext, priceAnswer, type MarketCardData } from "../engine/market";
import type { GameTables } from "../engine/data/tablesQuery";
import type { ModelInfo, Provider, Usage, WebResult, WebSearchRequest } from "../answer/types";
import { webSearchRequest } from "../answer/webSearchConfig";
import { NO_USAGE, addUsage } from "../answer/types";
import type { GameDataIndex } from "../engine/data/gamedata";
import type { WikiSearch } from "../engine/wiki/search";
import { usesWeb, versionFits } from "./cases";
import { runChecks, type Subject } from "./checks";
import { buildCaseContext, caseHistory, caseItemPicker, type CaseContext } from "./engine";
import type { Judge } from "./judge";
import type { Tape } from "./tape";
import type { CheckOutcome, EvalCase } from "./types";

export interface RunEnv {
  index: GameDataIndex;
  search?: WikiSearch;
  /** The real tools; the run wraps them with its tape. */
  tools: ToolRunner;
  /** The game tables. Without them the case runs as the app does without the file: the wiki tools only. query_game_data is answered here, from the case's own saved skills, and isn't recorded on the tape (local and exact). */
  tables?: GameTables;
  gameVersion: string;
  wikiVersion?: string;
  /** The official patch notes (decision 0024): the first search for questions about changes, corrections next to old wiki pages, and the system's status line. */
  notes?: PatchNotes;
  /** The current major patch and its release date (from the wiki's versions table), told to the model and used to judge stale sources. */
  patch?: PatchInfo;
}

export interface RunConfig {
  cases: EvalCase[];
  models: ModelInfo[];
  runs: number;
  parallel: number;
  /** Dollars. The run stops starting answers when the next could pass it. */
  maxCost?: number;
  makeProvider: (model: ModelInfo) => Provider;
  judge?: Judge;
  env: RunEnv;
  tape: Tape;
  /** Cases for another game version run anyway. */
  ignoreVersion?: boolean;
  /** Longest an answer may take. */
  timeoutMs?: number;
  /** Cost to assume before a model has answered once (with and without the web search). */
  estimate: (model: ModelInfo, web: boolean) => number | null;
  /** Which cases offer the web search: "auto" follows each case (meta cases do), "on" and "off" force it. */
  web?: "auto" | "on" | "off";
  /** The search limits to offer; the app's defaults when absent. */
  webSearch?: WebSearchRequest;
  /** Today, YYYY-MM-DD. */
  today?: string;
  /** The clock a case without its own `now` runs on (the memory's ages count from it). Default: the real one. */
  now?: () => number;
  onProgress?: (line: string) => void;
}

export interface LookupSummary {
  name: string;
  input: Record<string, unknown>;
  ms: number;
  chars: number;
  error?: string;
}

export interface Attempt {
  /** Model calls of this answer that stalled and were asked again, or 1 when the answer ended with a time-out (providers/watchdog.ts). */
  stalls?: number;
  /** Each stall: how long it ran, in which model call, which try, and why (the first try is 0). */
  stallInfo?: Array<{ ms: number; round: number; attempt: number; retried: boolean; reason: string }>;
  caseId: string;
  category: EvalCase["category"];
  model: string;
  provider: string;
  run: number;
  status: "done" | "error" | "skipped";
  /** Why it didn't run, or how it failed. */
  reason?: string;
  answer?: string;
  sources: string[];
  components: string[];
  lookups: LookupSummary[];
  rounds: number;
  stop?: string;
  /** The case offered the web search. */
  web?: boolean;
  /** Pages the web searches returned, with the age they reported. */
  webResults?: WebResult[];
  usage: Usage;
  /** Dollars; null when the model's price is unknown. */
  cost: number | null;
  ms: number;
  checks: CheckOutcome[];
  /** The side call that reads what the player says about themselves (decision 0030), in cases with memory tools: whether the detector fired, and what came back. */
  extraction?: { detector: boolean; model: string; ran: boolean; error?: string; detail?: ExtractDetail };
  /** All scored checks passed. Null when nothing was scored (skipped, or a case with only judged or unverified checks). */
  passed: boolean | null;
}

export interface EvalRun {
  startedAt: string;
  finishedAt: string;
  attempts: Attempt[];
  /** Answers not started because the cost limit was near. */
  stoppedForCost: boolean;
  maxCost?: number;
  /** Dollars spent on answers (known prices only), and on judging. */
  answerCost: number;
  judgeCost: number | null;
  tape: { mode: string; hits: number; fresh: number; misses: number };
}

/** Keeps spending under a limit: an answer starts only if what's spent, plus what is in flight, plus its likely cost, stays under it. */
export class Budget {
  private done = 0;
  private reserved = 0;
  private readonly totals = new Map<string, { sum: number; n: number }>();

  constructor(
    private readonly max: number | undefined,
    private readonly extra: () => number = () => 0,
  ) {}

  get spent(): number {
    return this.done + this.extra();
  }

  /** What the next answer of this model is likely to cost: the average so far, else the estimate. */
  expected(model: string, fallback: number | null): number {
    const t = this.totals.get(model);
    return t && t.n ? t.sum / t.n : (fallback ?? 0);
  }

  tryStart(model: string, fallback: number | null): number | undefined {
    const estimate = this.expected(model, fallback);
    if (this.max !== undefined && this.spent + this.reserved + estimate > this.max) return undefined;
    this.reserved += estimate;
    return estimate;
  }

  finish(model: string, estimate: number, actual: number | null): void {
    this.reserved -= estimate;
    this.done += actual ?? 0;
    if (actual !== null) {
      const t = this.totals.get(model) ?? { sum: 0, n: 0 };
      t.sum += actual;
      t.n++;
      this.totals.set(model, t);
    }
  }
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No answer after ${Math.round(ms / 1000)} s`)), ms);
    p.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e: unknown) => (clearTimeout(timer), reject(e)),
    );
  });

const rateFrom = (text: string): number => {
  const m = /=\s*([\d,]+(?:\.\d+)?)/.exec(text);
  if (!m) throw new Error(`Couldn't read a rate from "${text.slice(0, 60)}"`);
  return Number(m[1]!.replace(/,/g, ""));
};

/** The side call that reads what the player says, in a line: for the progress output and the report. */
export function describeExtraction(x: NonNullable<Attempt["extraction"]>): string {
  if (!x.detector) return "extraction: the detector didn't fire, so no call was made";
  if (x.error) return `extraction (${x.model}): the call failed: ${x.error}`;
  const d = x.detail;
  if (!d) return `extraction (${x.model}): no call`;
  const proposals = d.proposals.map((p) => JSON.stringify(p)).join("; ") || "none";
  const raw = d.called ? `raw input: ${JSON.stringify(d.raw ?? null).slice(0, 700)}` : `no call, reply text: ${JSON.stringify(d.text ?? "").slice(0, 300)}`;
  return `extraction (${x.model}): ${d.called ? `call made, stop ${d.stop ?? "?"}` : "NO remember call in the reply"}; ${raw}; proposals read: ${proposals}; saved: ${d.saved.join(", ") || "nothing"}; refused: ${d.refused.map((r) => `${r.label} (${r.reason.slice(0, 90)})`).join("; ") || "nothing"}`;
}

export async function runEvals(cfg: RunConfig): Promise<EvalRun> {
  const startedAt = new Date().toISOString();
  const say = cfg.onProgress ?? (() => undefined);
  const contexts = new Map<string, CaseContext>();
  const contextOf = (c: EvalCase): CaseContext => {
    let ctx = contexts.get(c.id);
    if (!ctx) contexts.set(c.id, (ctx = buildCaseContext(c, cfg.env.index, c.now ? Date.parse(c.now) : (cfg.now ?? Date.now)())));
    return ctx;
  };
  const wikiTools = cfg.tape.wrap(cfg.env.tools);
  const services = new Map<string, PriceService>();
  const serviceOf = (c: EvalCase): PriceService | undefined => {
    if (!c.trade) return undefined;
    let s = services.get(c.id);
    if (!s) services.set(c.id, (s = recordedService(c.trade)));
    return s;
  };
  /** What the app gives the build advice (decision 0032): the case's profile and question, and its items. */
  const buildInput = (c: EvalCase, ctx: CaseContext) => ({
    tables: cfg.env.tables,
    profile: ctx.profile,
    build: buildLine(ctx.memory, ctx.who?.name),
    skills: rememberedSkills(ctx.memory, ctx.now, ctx.who?.name, ctx.who?.level),
    question: c.question.replace(/\{\d+\}/g, "").replace(/\s+/g, " ").trim() || ctx.question,
    prior: (c.history ?? []).map((t) => t.q),
    items: [...new Set([...ctx.own, ...ctx.latest])].map((i) => ({ ref: i.ref, name: i.name, ...(i.report ? { report: i.report } : {}) })),
  });
  // A case with `filters` reads a throwaway game settings folder made from a fixture (src/engine/filter/fixtures.ts), never the player's own.
  const filterFolders = new Map<string, string>();
  const filtersFor = (c: EvalCase, ctx: CaseContext): FilterBackend | undefined => {
    if (!c.filters) return undefined;
    let dir = filterFolders.get(c.id);
    if (!dir) {
      dir = mkdtempSync(path.join(os.tmpdir(), "poe2c-eval-filter-"));
      writeFixtureFolder(dir, FIXTURE_FOLDERS[c.filters]!);
      filterFolders.set(c.id, dir);
    }
    const folder = dir;
    return { source: new FilterSource(() => folder), item: caseItemPicker(ctx), areaLevel: () => c.area?.level, level: () => ctx.profile?.character?.level };
  };
  const runnerFor = (c: EvalCase, ctx: CaseContext, cards: Map<string, MarketCardData>, memory?: { backend: MemoryBackend; file: () => MemoryFile }, docs?: DocBackend): ToolRunner => {
    const filters = filtersFor(c, ctx);
    const remembered = memory && ((kind: string | undefined) => rememberedBaseline(memory.file(), kind, { now: ctx.now, ...(ctx.who ? { characterName: ctx.who.name, level: ctx.who.level } : {}), analyze: (raw) => analyzeText(raw, cfg.env.index) }));
    return (call) =>
    call.name === "build_passives" && cfg.env.tables
      ? Promise.resolve().then(() => runBuildTool(cfg.env.tables!, buildInput(c, ctx), call.input ?? {}))
      : call.name === "document" && docs
      ? Promise.resolve().then(() => runDocTool(docs, call.input ?? {}))
      : call.name === "item_filter" && filters
      ? runFilterTool(filters, call.input ?? {})
      : (call.name === "remember" || call.name === "forget") && memory
      ? Promise.resolve().then(() => runMemoryTool(call.name, call.input ?? {}, memory.backend))
      : call.name === "query_game_data" && cfg.env.tables
      ? Promise.resolve().then(() => runGameData(cfg.env.tables!, call.input ?? {}, undefined, () => [...(c.history ?? []).map((t) => t.q), ctx.question].join("\n")))
      : call.name === "market_filters"
        ? Promise.resolve().then(() => runMarketTool({ index: cfg.env.index, level: () => ctx.profile?.character?.level, cards, item: caseItemPicker(ctx), remembered }, call.input ?? {}))
        : call.name === "price_check"
          ? runPriceCheck({ index: cfg.env.index, level: () => ctx.profile?.character?.level, cards, item: caseItemPicker(ctx), estimate: (card) => serviceOf(c)?.check(card), names: () => nameContext(cfg.env.index, cfg.env.tables) }, (name, amount) => rateText(name, amount), call.input?.item, call.input?.name)
          : wikiTools(call);
  };
  const rateText = async (name: string, amount: number): Promise<string> => {
    const other = /^exalted/i.test(name) ? "Divine Orb" : "Exalted Orb";
    return wikiTools({ id: "price", name: "currency_rate", input: { have: name, want: other, amount } });
  };
  const budget = new Budget(cfg.maxCost, () => cfg.judge?.cost() ?? 0);
  const providers = new Map<string, Provider>();
  const providerOf = (m: ModelInfo): Provider => {
    let p = providers.get(m.id);
    if (!p) providers.set(m.id, (p = cfg.makeProvider(m)));
    return p;
  };
  const attempts: Attempt[] = [];
  const today = cfg.today ?? todayOf();
  const webRequest = cfg.webSearch ?? webSearchRequest();
  let stoppedForCost = false;
  /** Models whose key was refused: there is no point sending the rest. */
  const refused = new Set<string>();

  const skipped = (c: EvalCase, m: ModelInfo, run: number, reason: string): Attempt => ({
    caseId: c.id, category: c.category, model: m.id, provider: m.provider, run, status: "skipped", reason, sources: [], components: [], lookups: [], rounds: 0, usage: NO_USAGE, cost: null, ms: 0, checks: [], passed: null,
  });

  async function instantAttempt(c: EvalCase, m: ModelInfo, run: number): Promise<Attempt> {
    const started = Date.now();
    const ctx = contextOf(c);
    const cards = new Map<string, MarketCardData>();
    const tools = runnerFor(c, ctx, cards);
    const r = ctx.report ? (await withEstimate(priceAnswer(ctx.report), serviceOf(c))).answer : undefined;
    let text = r?.text ?? "**There is no item to price check.**";
    if (r?.currency) text = `**${await rateText(r.currency.name, r.currency.amount)}**`;
    const components = r?.components ?? {};
    const subject: Subject = { text, sources: [], components, lookups: [{ name: "price_check", input: {}, ms: 0, chars: text.length, output: text }], wikiText: "" };
    const checks = await runChecks(c, subject, {
      today,
      patchDate: cfg.env.patch?.date,
      engine: {
        context: ctx,
        tables: cfg.env.tables,
        gameVersion: cfg.env.gameVersion,
        wikiVersion: cfg.env.wikiVersion,
        rate: async (have, want) => rateFrom(await tools({ id: "eval", name: "currency_rate", input: { have, want } })),
      },
      judge: cfg.judge ? (rubric, s) => cfg.judge!.grade(c.question, rubric, s) : undefined,
    });
    const scored = checks.filter((k) => k.scored);
    return {
      caseId: c.id, category: c.category, model: m.id, provider: m.provider, run, status: "done", reason: "no model: the engine's price check", answer: text, sources: [], components: Object.keys(components),
      lookups: [{ name: "price_check", input: {}, ms: 0, chars: text.length }], rounds: 0, stop: "instant", usage: NO_USAGE, cost: 0, ms: Date.now() - started, checks,
      passed: scored.length ? scored.every((k) => k.ok === true) : null,
    };
  }

  async function attempt(c: EvalCase, m: ModelInfo, run: number): Promise<Attempt> {
    if (!cfg.ignoreVersion && !versionFits(c.gameVersion, cfg.env.gameVersion)) {
      return skipped(c, m, run, `written for game version ${c.gameVersion}, data is ${cfg.env.gameVersion}`);
    }
    if (refused.has(m.id)) return skipped(c, m, run, "the provider refused the key");
    // A question that is only a price question is answered by the engine, as in the app: no model, no cost.
    if ((c.item || c.items?.length) && isPriceQuestion(c.question)) return instantAttempt(c, m, run);
    const web = usesWeb(c, cfg.web ?? "auto") && m.capabilities.webSearch;
    const budgetKey = `${m.id}${web ? ":web" : ""}`;
    const estimate = budget.tryStart(budgetKey, cfg.estimate(m, web));
    if (estimate === undefined) {
      stoppedForCost = true;
      return skipped(c, m, run, "cost limit");
    }
    const started = Date.now();
    let actual: number | null = null;
    try {
      const ctx = contextOf(c);
      const player = c.playerVersion ?? cfg.env.gameVersion;
      const hist = caseHistory(c, ctx);
      // As in the app (src/app/main.ts): a gear review searches on what it found short, several items on the question's own words.
      const typed = c.question.replace(/\{\d+\}/g, "").replace(/\s+/g, " ").trim();
      const asReview = (i: (typeof ctx.items)[number]) => ({ ref: i.ref, name: i.name, ...(i.report ? { report: i.report } : {}) });
      const review = reviewFor({ held: ctx.own.map(asReview), thread: ctx.items.map(asReview), question: typed, previous: (c.history ?? []).map((t) => t.q), build: buildLine(ctx.memory, ctx.who?.name), level: c.character?.level, place: ctx.placeView && { act: ctx.placeView.act, level: ctx.placeView.level }, index: cfg.env.index, tables: cfg.env.tables });
      const crowded = ctx.own.length >= 4;
      const searchText = review ? `${typed} ${review.searchTerms.join(" ")}`.trim() : crowded ? typed || ctx.question : ctx.question;
      const hints = followUpHints({ question: searchText, previous: hist.turns.filter((t) => t.role === "user").map((t) => t.content), tables: cfg.env.tables, search: cfg.env.search, itemNames: review || crowded ? [] : ctx.latest.map((i) => i.name).slice(0, 3) });
      const wiki = wikiContextFor(cfg.env.search, searchText, [...(review || crowded ? [] : ctx.latest.flatMap((i) => itemTerms(i.text))), ...(review?.searchTerms ?? []), ...hints.terms, ...placeHint(c.question, ctx.placeView)], patchCorrections(cfg.env.notes, player), hints.followUp);
      const heldTexts = review || crowded ? [] : ctx.latest.map((i) => i.text).slice(0, 3);
      let gameData = gameDataContextFor(cfg.env.tables, review || crowded ? searchText : c.question, hints.prior, heldTexts);
      const forged = forgemarkFacts({ question: searchText, prior: hints.prior, itemTexts: heldTexts, tables: cfg.env.tables, index: cfg.env.index });
      if (forged) gameData = { text: `${gameData?.text ?? ""}${gameData ? "\n\n" : ""}${forged}`, entries: gameData?.entries ?? [], version: gameData?.version ?? cfg.env.tables?.gameVersion ?? "" };
      const marketCards = new Map<string, MarketCardData>();
      // Memory (decision 0030): the same backend the app builds. The player's messages are the earlier questions and this one, never the model's text.
      let file = ctx.memory;
      const changes: MemoryChanges = newChanges();
      const held = ctx.own.length ? ctx.own : ctx.latest;
      const backend: MemoryBackend | undefined = c.memory?.tools
        ? { playerMessages: [...ctx.turnQuestions, ctx.question], items: () => held.map((i) => ({ ref: i.ref, text: i.text })), now: () => ctx.now, character: () => ctx.who, read: () => file, write: (f) => void (file = f), changes, ...(classInfoFrom(cfg.env.tables) ? { classes: classInfoFrom(cfg.env.tables)! } : {}), passive: (name) => { const row = cfg.env.tables?.find(name, "passives")[0]?.row; return row ? { name: String(row.name), kind: String(row.kind) } : undefined; } }
        : undefined;
      const memoryNote = backend && autoSave(backend, ctx.question);
      const docBackend = seededDocs(c, cfg.env.index, cfg.env.tables);
      const tools = runnerFor(c, ctx, marketCards, backend && { backend, file: () => file }, docBackend);
      // What the player says about themselves is read by a small call on the provider's cheapest model, beside the answer, as in the app.
      const extractor = cheapestModel(m.provider);
      const pending = backend && extractMemory({ provider: providerOf(extractor), backend, question: ctx.question, previous: ctx.turnQuestions, known: memoryText(file, ctx.profile, ctx.now, ctx.who) });
      const patchNotes = patchNotesContext(cfg.env.notes, c.question);
      let result;
      const dropped: string[] = [];
      let error: string | undefined;
      let timeoutInfo: StallInfo[] = [];
      let spent: Usage = NO_USAGE;
      try {
        result = await withTimeout(
          answer({
            provider: providerOf(m),
            run: tools,
            tools: toolsFor(!!cfg.env.tables, true, !!backend, !!c.filters, true),
            ...(backend ? { memoryChanges: changes, ...(pending ? { memoryPending: pending } : {}), ...(memoryNote ? { memoryNote } : {}) } : {}),
            marketCards,
            documents: { state: stateForModel(docBackend.docs()), ids: () => docBackend.docs().map((d) => d.id), touched: () => [...docBackend.touched] },
            gameDataVersion: cfg.env.tables?.gameVersion,
            ...(cfg.env.tables ? { knownName: (n: string) => cfg.env.tables!.hasName(n) } : {}),
            gameData: gameData && { text: gameData.text, version: gameData.version },
            refLookup: ctx.refLookup,
            refNames: [...ctx.items.map((i) => ({ ref: i.ref, name: i.name })), ...(backend ? memoryRefs(file, { now: ctx.now, ...(ctx.who ? { characterName: ctx.who.name, level: ctx.who.level } : {}) }).map((r) => ({ ref: r.ref, name: r.label })) : [])],
            ...(({ turns, items, latest }) => ({ history: turns, items, latest }))(caseHistory(c, ctx)),
            review: review?.facts,
            reviewCard: review?.card,
            reviewLead: review?.lead,
            reviewNames: review?.names,
            alias: ctx.alias,
            now: ctx.now,
            question: ctx.question,
            wiki: wiki?.text,
            patchNotes,
            character: backend ? memoryText(file, ctx.profile, ctx.now, ctx.who) : ctx.character,
            buildFacts: buildFactsFor(buildInput(c, ctx)),
            place: ctx.place,
            freshness: { today, gameVersion: player, patch: cfg.env.patch, notes: cfg.env.notes?.statusFor(player), ...(web ? { search: webRequest.maxUses } : c.category === "meta" ? { search: "setting" as const } : {}) },
            webSearch: web ? webRequest : undefined,
            onSourceDropped: (title) => dropped.push(title),
          }),
          cfg.timeoutMs ?? 180_000,
        );
        spent = result.usage;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
        const original = (err as { original?: unknown }).original;
        if (original instanceof ModelTimeoutError) timeoutInfo = original.stalls;
        const partial = (err as { partial?: { usage: Usage } }).partial;
        if (partial) spent = addUsage(spent, partial.usage);
      }
      actual = costOf(spent, m);
      const extracted = pending ? await pending : undefined;
      if (extracted?.ran) {
        const extra = costOf(extracted.usage, extractor);
        actual = actual === null || extra === null ? null : actual + extra;
      }
      const extraction = pending ? { detector: setupStatement(ctx.question), model: extractor.id, ran: !!extracted?.ran, ...(extracted?.error ? { error: extracted.error } : {}), ...(extracted?.detail ? { detail: extracted.detail } : {}) } : undefined;
      const base = { caseId: c.id, category: c.category, model: m.id, provider: m.provider, run, usage: spent, cost: actual, ms: Date.now() - started, ...(extraction ? { extraction } : {}) };
      if (!result) {
        if (/\b401\b|authentication|invalid x-api-key|incorrect api key|api key/i.test(error ?? "")) refused.add(m.id);
        return { ...base, ...(error === TIMEOUT_MESSAGE ? { stalls: 1, stallInfo: timeoutInfo } : {}), status: "error", reason: error, sources: [], components: [], lookups: [], rounds: 0, checks: [], passed: false };
      }
      const subject: Subject = {
        text: result.text,
        sources: result.sources,
        components: result.components,
        lookups: result.lookups,
        wikiText: `${wiki?.text ?? ""}\n${patchNotes ?? ""}`,
        dataText: gameData?.text,
        itemFacts: ctx.items.length > 0,
        webResults: result.webResults,
        searches: result.usage.searches,
        droppedSources: dropped,
        ...(backend ? { memory: { before: ctx.memory, after: file, changes, line: result.memory?.text } } : {}),
        docs: docBackend.docs(),
      };
      const judge = cfg.judge;
      const checks = await runChecks(c, subject, {
        today,
        patchDate: cfg.env.patch?.date,
        engine: {
          context: ctx,
          tables: cfg.env.tables,
          gameVersion: cfg.env.gameVersion,
          wikiVersion: cfg.env.wikiVersion,
          rate: async (have, want) => rateFrom(await tools({ id: "eval", name: "currency_rate", input: { have, want } })),
        },
        judge: judge ? (rubric, s) => judge.grade(c.question, rubric, s) : undefined,
      });
      const scored = checks.filter((k) => k.scored);
      return {
        ...base,
        status: "done",
        ...(result.stalls ? { stalls: result.stalls, stallInfo: result.stallInfo } : {}),
        answer: result.text,
        sources: result.sources.map((s) => s.title),
        components: Object.keys(result.components),
        lookups: result.lookups.map(({ name, input, ms, chars, error: e }) => ({ name, input, ms, chars, ...(e ? { error: e } : {}) })),
        rounds: result.rounds,
        stop: result.stop,
        web,
        webResults: result.webResults,
        checks,
        passed: scored.length ? scored.every((k) => k.ok === true) : null,
      };
    } finally {
      budget.finish(budgetKey, estimate, actual);
    }
  }

  const queue: Array<() => Promise<void>> = [];
  for (const c of cfg.cases) {
    for (const m of cfg.models) {
      for (let run = 1; run <= cfg.runs; run++) {
        queue.push(async () => {
          const a = await attempt(c, m, run);
          attempts.push(a);
          const mark = a.status === "skipped" ? "skipped" : a.status === "error" ? "ERROR" : a.passed === null ? "n/a" : a.passed ? "pass" : "FAIL";
          say(`${mark.padEnd(7)} ${c.id} · ${m.id}${cfg.runs > 1 ? ` · run ${run}` : ""}${a.status === "done" ? ` · ${(a.ms / 1000).toFixed(1)} s${a.cost !== null ? ` · $${a.cost.toFixed(3)}` : ""}` : a.reason ? ` · ${a.reason.slice(0, 80)}` : ""}`);
          if (a.extraction) say(`        ${describeExtraction(a.extraction)}`);
        });
      }
    }
  }
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < queue.length) await queue[next++]!();
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(cfg.parallel, queue.length)) }, worker));

  for (const dir of filterFolders.values()) rmSync(dir, { recursive: true, force: true });
  const order = new Map(cfg.cases.map((c, i) => [c.id, i]));
  attempts.sort((a, b) => order.get(a.caseId)! - order.get(b.caseId)! || a.model.localeCompare(b.model) || a.run - b.run);
  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    attempts,
    stoppedForCost,
    maxCost: cfg.maxCost,
    answerCost: attempts.reduce((s, a) => s + (a.cost ?? 0), 0),
    judgeCost: cfg.judge ? cfg.judge.cost() : null,
    tape: { mode: cfg.tape.mode, hits: cfg.tape.hits, fresh: cfg.tape.fresh, misses: cfg.tape.misses },
  };
}
