import path from "node:path";
import { app } from "electron";
import { COST_FILE, appendCost } from "../answer/costLog";
import { makeRecord } from "../answer/cost";
import { buildMessages, type Freshness } from "../answer/prompt";
import { todayOf } from "../answer/patch";
import { webSearchRequest } from "../answer/webSearchConfig";
import { answer, AnswerError, type AnswerOptions, type AnswerResult } from "../answer/pipeline";
import { playerModel, resolveModel } from "../answer/models";
import type { PickedItem } from "../answer/context";
import type { GameDataIndex } from "../engine/data/gamedata";
import { nameContext, type MarketCardData, type RankingShown } from "../engine/market";
import { runBuildTool } from "../answer/buildAdvice";
import { makeToolRunner, toolsFor } from "../answer/tools";
import { gameTables } from "./gameTables";
import { providerFor } from "./aiGate";
import { hasCredentials, keyFor } from "./keys";
import { log } from "./log";
import { getProfile } from "./profile";
import { getSettings } from "./settings";
import { getPatchNotes } from "./patchNotes";
import { lookupBackends } from "./wiki";
import { tradeEstimate } from "./trade";

// The app's side of answering: which model and key, the player's lookups, and the log. The pipeline itself is src/answer/.

export { buildMessages };
export type { Turn } from "../answer/prompt";

/** POE2_MODEL overrides the setting, for trying a model without opening Settings. */
export const currentModel = () => process.env.POE2_MODEL ? resolveModel(process.env.POE2_MODEL) : playerModel(getSettings().model);

/** True when the chosen model's provider has credentials (says nothing about the player having turned AI off: see aiGate.ts): a saved key, an API key env var, or an `ant auth login` profile. */
export function aiConfigured(): boolean {
  return hasCredentials(currentModel().provider);
}

export const costFile = (): string => path.join(app.getPath("userData"), COST_FILE);

export interface AskOptions extends Pick<AnswerOptions, "items" | "latest" | "alias" | "now" | "history" | "question" | "wiki" | "gameData" | "patchNotes" | "character" | "buildFacts" | "compatNote" | "place" | "refLookup" | "refNames" | "onText" | "review" | "reviewCard" | "reviewLead" | "reviewNames"> {
  /** A lookup or a web search is starting; text streamed before it isn't part of the answer. */
  onLookup: (label: string) => void;
  /** The game version the player is on, for the freshness block. */
  gameVersion?: string;
  /** The modifier data. Without it the Market card (decision 0025) isn't offered. */
  index?: GameDataIndex;
  /** The conversation's items by ref, for the Market tools and price checks (the default is the item added last in the latest question that had items). */
  item?: (ref?: string) => PickedItem | { error: string } | undefined;
  /** The refs of the items of the latest question that had items, for a ranking of all of them. */
  itemRefs?: () => string[];
}

/** The item the conversation is about (the one added last), for the build advice: a weapon among them only counts when the build names none. */
function pickedItems(item: AskOptions["item"]): Array<{ ref: string; name: string; report?: import("../engine/analyze").ItemReport }> {
  const p = item?.();
  return p && !("error" in p) ? [{ ref: p.ref, name: p.name, ...(p.report ? { report: p.report } : {}) }] : [];
}

/** Ask a question with the engine's facts attached. The model can look things up on the wiki before it answers. */
export async function ask(o: AskOptions): Promise<AnswerResult> {
  const model = currentModel();
  const settings = getSettings();
  const provider = providerFor(model, { apiKey: keyFor(model.provider), baseUrl: settings.openaiBaseUrl, onStall: (i) => log("modelStall", { ms: i.ms, round: i.round, attempt: i.attempt, retried: i.retried, reason: i.reason }) });
  const { wiki, rates, patch } = lookupBackends();
  const tables = gameTables();
  // Web search for meta questions (decision 0021): offered on every question unless the player turned it off or the model can't search.
  const webSearch = settings.webSearch && model.capabilities.webSearch ? webSearchRequest(settings.webSearchMaxUses) : undefined;
  const freshness: Freshness = {
    today: todayOf(),
    gameVersion: o.gameVersion,
    patch: await patch(o.gameVersion),
    notes: getPatchNotes()?.statusFor(o.gameVersion),
    search: webSearch ? webSearch.maxUses : model.capabilities.webSearch ? "setting" : "model",
  };
  const record = (r: { usage: AnswerResult["usage"]; rounds: number; lookups: unknown[]; ms: number; stalls?: number }, failed?: boolean): void => {
    void appendCost(costFile(), makeRecord({ model, usage: r.usage, lookups: r.lookups.length, rounds: r.rounds, ms: r.ms, item: !!(o.items?.length || o.latest?.length), failed, stalls: r.stalls })).catch((err) => log("costLogFailed", err instanceof Error ? err : { error: String(err) }));
  };
  try {
    const { onLookup, gameVersion: _gameVersion, index, item, itemRefs, ...rest } = o;
    void _gameVersion;
    const marketCards = new Map<string, MarketCardData>();
    const ranks: RankingShown[] = [];
    const result = await answer({
      ...rest,
      freshness,
      webSearch,
      onWebSearch: (query) => {
        log("webSearchStart", { query: query.slice(0, 120) });
        onLookup("Searching the web");
      },
      onLookup,
      onSourceDropped: (title) => log("sourceDropped", { title: title.slice(0, 120) }),
      provider,
      run: makeToolRunner({ wiki, rates, tables, notes: getPatchNotes, build: tables && ((input) => runBuildTool(tables, { tables, profile: getProfile(), question: o.question, prior: (o.history ?? []).filter((t) => t.role === "user").map((t) => t.content), items: pickedItems(item) }, input)), playerText: () => [...(o.history ?? []).filter((t) => t.role === "user").map((t) => t.content), o.question].join("\n"), market: index && { index, level: () => getProfile()?.character?.level, cards: marketCards, item, estimate: tradeEstimate, names: () => nameContext(index, tables), categoryPrices: (c) => rates.category(c.match), latestRefs: itemRefs, progress: onLookup, ranks } }),
      tools: toolsFor(!!tables, !!index),
      marketCards,
      ranks,
      gameDataVersion: tables?.gameVersion,
      ...(tables ? { knownName: (n: string) => tables.hasName(n) } : {}),
      onTool: (info) => log("lookup", info),
      onComponentDropped: (marker, why) => log("componentDropped", { marker, why }),
    });
    log("cost", { model: model.id, input: result.usage.input, output: result.usage.output, cacheRead: result.usage.cacheRead, rounds: result.rounds, searches: result.usage.searches });
    if (webSearch || result.warnings.length) log("webSearch", { offered: !!webSearch, searches: result.usage.searches, results: result.webResults.length, warnings: result.warnings });
    record(result);
    return result;
  } catch (err) {
    if (err instanceof AnswerError && (err.partial.usage.input || err.partial.usage.output)) record(err.partial, true);
    throw err;
  }
}
