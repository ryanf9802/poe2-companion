import { bigListResult, DOCUMENT_NUDGE } from "./listAll";
import { directionsNudge, inventedDirections } from "./directions";
import { nodeNamesNudge } from "./nodeNames";
import { COULDNT_CONFIRM, GAME_DATA_NUDGE, LOOKUP_NUDGE, onlyOffTreeLooked, ORDINARY_NOTABLES_NUDGE, statesHowItWorks, UNSOURCED_NUDGE, offersToSearch, WEB_META_NUDGE, WEB_NUDGE, WEB_THIN_NUDGE, wikiCovers } from "./lookupKind";
import { isMemoryTool } from "./memoryTools";
import { ModelTimeoutError, questionDeadline } from "./providers/watchdog";
import { describeLookup, type ToolRunner } from "./tools";
import { addUsage, NO_USAGE, type ChatResult, type Effort, type Message, type Provider, type StopReason, type ToolDef, type ToolResult, type Usage, type WebResult, type WebSearchRequest } from "./types";

/** Model calls that may use tools. The call after these has to answer with what it found. */
export const MAX_LOOKUP_ROUNDS = 6;
/** Times a provider may pause a long turn (a web search running long) before we stop carrying it on. */
export const MAX_PAUSES = 5;

/** Prices come from the app's own tools: a web search is never asked for after one of these. */
const PRICE_TOOLS = /^(?:price_check|market_filters|currency_rate|market_movers)$/;

export interface LookupTrace {
  name: string;
  input: Record<string, unknown>;
  ms: number;
  chars: number;
  output: string;
  error?: string;
}

export interface LoopOptions {
  provider: Provider;
  system: string;
  messages: Message[];
  tools: ToolDef[];
  run: ToolRunner;
  maxTokens: number;
  effort?: Effort;
  /** Offer the provider's web search (decision 0021). */
  webSearch?: WebSearchRequest;
  /**
   * The question needs a lookup first (src/answer/lookupKind.ts). A model that answers with no lookup and no web search is asked
   * once more to look it up; small models often ignore the prompt's instruction to search.
   */
  requireLookup?: boolean;
  /**
   * A screen-location question (or a pushback on one) with the web search offered: an answer that says it couldn't confirm, with no web
   * search made, is asked once to search the web first.
   */
  webIfUnconfirmed?: boolean;
  /**
   * A question about what players or builds commonly do (isMetaQuestion): with the web search offered, an answer made with no search is
   * asked once to search. Any question's answer that offers to search instead of searching is asked the same (decision 0021).
   */
  meta?: boolean;
  /**
   * Thin coverage (decision 0021, amended for #108). When nothing the model read covers the question (src/answer/lookupKind.ts: wikiCovers) and
   * it is about current league content (`current`), an answer made with no web search is asked once to search the web, if it is offered.
   * Otherwise (any question), an answer that says it couldn't find something and then says how it works or what to do is asked once to take
   * that out.
   */
  thin?: {
    /** The question is about the current league or holds a quest item. */
    current: boolean;
    /** The names of the items it is about: what the model read has to mention one of them. */
    names: string[];
  };
  /** A direction in the answer ("northeast", "top-left") that no source the model read gives: asked once to remove it (src/answer/directions.ts). */
  checkDirections?: boolean;
  /** A passive or atlas tree question: an answer with no game data lookup is asked once to make one (a web search alone is not enough). */
  requireGameData?: boolean;
  /**
   * The names in the answer that no table has but a source the model read gave (src/answer/nodeNames.ts): when there are any, the model is asked
   * once to remove them or say they are from an older version. Gets the answer and the text of what the model read.
   */
  checkNames?: (answer: string, wikiText: string[], webSearched: boolean) => string[];
  /**
   * The player asked for all of a category (src/answer/listAll.ts) and the document tool is offered: an answer without a document made or
   * updated is asked once to make it. With `documentTool` alone, the same happens after a game data lookup that matched many rows.
   */
  requireDocument?: boolean;
  documentTool?: boolean;
  /** A recommendation about instilling: asked once to look at ordinary notables too if only the instil-exclusive ones were searched. */
  considerOrdinaryNotables?: boolean;
  /** A web search is starting (its query, when known). */
  onWebSearch?: (query: string) => void;
  onText?: (delta: string) => void;
  /** A lookup is starting: anything streamed so far was thinking aloud, not the answer. */
  onLookup?: (label: string) => void;
  onTool?: (info: { name: string; input: unknown; ms: number; chars: number; error?: string }) => void;
}

export interface LoopResult {
  /** The text of the last model call. */
  text: string;
  usage: Usage;
  /** Model calls made. */
  rounds: number;
  lookups: LookupTrace[];
  stop: StopReason;
  /** Every page the web searches returned, once each. Sources may link only to these. */
  webResults: WebResult[];
  /** Optional features that failed and were worked around, for the log. */
  warnings: string[];
  /** Model calls that stalled and were asked again (providers/watchdog.ts). */
  stalls: number;
  /** Each of them: how long, which round and try, why. */
  stallInfo: NonNullable<ChatResult["stallInfo"]>;
}

/** An error that carries what was spent before it happened, so the cost can still be recorded. */
export class LoopError extends Error {
  constructor(
    message: string,
    readonly partial: Pick<LoopResult, "usage" | "rounds" | "lookups">,
    readonly original?: unknown,
  ) {
    super(message);
  }
}

/** Ask, run whatever lookups the model wants, and repeat until it answers. */
export async function runLoop(o: LoopOptions): Promise<LoopResult> {
  const messages = [...o.messages];
  let usage = NO_USAGE;
  const lookups: LookupTrace[] = [];
  const webResults = new Map<string, WebResult>();
  const warnings: string[] = [];
  let rounds = 0;
  let pauses = 0;
  let nudged = false;
  let webNudged = false;
  let thinNudged = false;
  let ordinaryNudged = false;
  let dataNudged = false;
  let documentNudged = false;
  let namesChecked = false;
  let directionsChecked = false;
  let stalls = 0;
  const stallInfo: LoopResult["stallInfo"] = [];
  // The whole question gets one limit, lookups included; a web search question more.
  const deadline = questionDeadline(!!o.webSearch);
  try {
    for (let round = 0; ; round++) {
      if (Date.now() >= deadline) throw new ModelTimeoutError();
      const reply = await o.provider.chat({
        deadline,
        round: rounds,
        system: o.system,
        messages,
        tools: o.tools,
        allowTools: round < MAX_LOOKUP_ROUNDS,
        maxTokens: o.maxTokens,
        effort: o.effort,
        webSearch: o.webSearch,
        onWebSearch: o.onWebSearch,
        onText: o.onText,
      });
      rounds++;
      stalls += reply.stalls ?? 0;
      stallInfo.push(...(reply.stallInfo ?? []));
      usage = addUsage(usage, reply.usage);
      for (const r of reply.webResults ?? []) if (!webResults.has(r.url)) webResults.set(r.url, r);
      warnings.push(...(reply.warnings ?? []));
      if (reply.stop === "refused") throw new Error("The model declined to answer this one. Try rephrasing.");
      const { message } = reply;
      // A turn the provider paused (a search taking long): send it back as it is and carry on. It isn't a lookup round.
      if (reply.stop === "paused" && !message.toolCalls.length && pauses < MAX_PAUSES) {
        pauses++;
        messages.push(message);
        round--;
        continue;
      }
      // Answered without looking anything up, when the question needs a lookup: ask once more, keeping what it said out of the answer.
      if (o.requireLookup && !nudged && reply.stop === "answered" && !message.toolCalls.length && !lookups.some((l) => !isMemoryTool(l.name)) && !webResults.size && !usage.searches) {
        nudged = true;
        warnings.push("answered without a lookup; asked again");
        o.onLookup?.("Looking it up");
        messages.push(message, { role: "user", text: LOOKUP_NUDGE });
        continue;
      }
      if (o.requireGameData && !dataNudged && reply.stop === "answered" && !message.toolCalls.length && !lookups.some((l) => l.name === "query_game_data" && !l.error)) {
        dataNudged = true;
        warnings.push("tree question answered without the game data; asked again");
        o.onLookup?.("Looking at the game data");
        messages.push(message, { role: "user", text: GAME_DATA_NUDGE });
        continue;
      }
      // Before the other checks of the wording: with the web offered and unused, searching is the fix, not rewording (#152).
      if (o.webSearch && !webNudged && reply.stop === "answered" && !message.toolCalls.length && !webResults.size && !usage.searches) {
        const priced = lookups.some((l) => PRICE_TOOLS.test(l.name));
        const offered = offersToSearch(message.text);
        if (offered || (o.meta && !priced)) {
          webNudged = true;
          warnings.push(offered ? "offered to search instead of searching; asked again" : "meta question answered without the web; asked again");
          o.onLookup?.("Searching the web");
          messages.push(message, { role: "user", text: WEB_META_NUDGE });
          continue;
        }
      }
      if (
        (o.requireDocument || (o.documentTool && lookups.some((l) => bigListResult(l)))) &&
        !documentNudged &&
        reply.stop === "answered" &&
        !message.toolCalls.length &&
        !lookups.some((l) => l.name === "document" && !l.error && (l.input.action === "create" || l.input.action === "update"))
      ) {
        documentNudged = true;
        warnings.push("a list of everything answered without a document; asked again");
        o.onLookup?.("Making the document");
        messages.push(message, { role: "user", text: DOCUMENT_NUDGE });
        continue;
      }
      if (o.checkDirections && !directionsChecked && reply.stop === "answered" && !message.toolCalls.length && !webResults.size && !usage.searches) {
        directionsChecked = true;
        const invented = inventedDirections(message.text, JSON.stringify([...messages, ...lookups.map((l) => l.output)]));
        if (invented.length) {
          warnings.push(`directions no source gives (${invented.join(", ")}); asked again`);
          o.onLookup?.("Checking the directions");
          messages.push(message, { role: "user", text: directionsNudge(invented) });
          continue;
        }
      }
      if (o.checkNames && !namesChecked && reply.stop === "answered" && !message.toolCalls.length) {
        namesChecked = true;
        const unknown = o.checkNames(message.text, lookups.filter((l) => !l.error && /wiki/.test(l.name)).map((l) => l.output), webResults.size > 0 || usage.searches > 0);
        if (unknown.length) {
          warnings.push(`names not in the current tree (${unknown.join(", ")}); asked again`);
          o.onLookup?.("Checking the node names");
          messages.push(message, { role: "user", text: nodeNamesNudge(unknown) });
          continue;
        }
      }
      if (o.considerOrdinaryNotables && !ordinaryNudged && reply.stop === "answered" && !message.toolCalls.length && onlyOffTreeLooked(lookups)) {
        ordinaryNudged = true;
        warnings.push("looked only at instil-exclusive notables; asked again");
        o.onLookup?.("Checking ordinary notables");
        messages.push(message, { role: "user", text: ORDINARY_NOTABLES_NUDGE });
        continue;
      }
      if (o.webIfUnconfirmed && o.webSearch && !webNudged && reply.stop === "answered" && !message.toolCalls.length && !webResults.size && !usage.searches && COULDNT_CONFIRM.test(message.text)) {
        webNudged = true;
        warnings.push("couldn't confirm a screen location without the web; asked again");
        o.onLookup?.("Searching the web");
        messages.push(message, { role: "user", text: WEB_NUDGE });
        continue;
      }
      if (o.thin && !thinNudged && reply.stop === "answered" && !message.toolCalls.length && !webResults.size && !usage.searches && !lookups.some((l) => PRICE_TOOLS.test(l.name) || l.name === "item_filter")) {
        const couldnt = COULDNT_CONFIRM.test(message.text);
        const covered = wikiCovers(lookups, o.thin.names);
        // Not when the screen-location rule above already asked for the web.
        if (!covered && !webNudged && o.webSearch && o.thin.current) {
          thinNudged = true;
          warnings.push("wiki coverage thin without the web; asked again");
          o.onLookup?.("Searching the web");
          messages.push(message, { role: "user", text: WEB_THIN_NUDGE });
          continue;
        }
        // A quest item is the report's case: nothing says what it allows, so steps and rules are unsourced even with no admission.
        if (!covered && (couldnt || o.thin.names.length > 0) && statesHowItWorks(message.text)) {
          thinNudged = true;
          warnings.push("said it couldn't find it, then said how it works; asked again");
          o.onLookup?.("Checking the answer");
          messages.push(message, { role: "user", text: UNSOURCED_NUDGE });
          continue;
        }
      }
      if (!message.toolCalls.length || (reply.stop !== "wants_tools" && reply.stop !== "paused") || round >= MAX_LOOKUP_ROUNDS) {
        return { text: message.text, usage, rounds, lookups, stop: reply.stop, webResults: [...webResults.values()], warnings, stalls, stallInfo };
      }
      const first = message.toolCalls[0]!;
      o.onLookup?.(describeLookup(first.name, first.input));
      const results = await Promise.all(
        message.toolCalls.map(async (call): Promise<ToolResult> => {
          const started = Date.now();
          const trace = (output: string, error?: string): void => {
            const ms = Date.now() - started;
            lookups.push({ name: call.name, input: call.input, ms, chars: output.length, output, ...(error ? { error } : {}) });
            o.onTool?.({ name: call.name, input: call.input, ms, chars: error ? 0 : output.length, ...(error ? { error } : {}) });
          };
          try {
            const text = await o.run(call);
            trace(text);
            return { id: call.id, content: text };
          } catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            trace(error, error);
            return { id: call.id, content: error, isError: true };
          }
        }),
      );
      messages.push(message, { role: "tool", results });
    }
  } catch (err) {
    if (err instanceof LoopError) throw err;
    throw new LoopError(err instanceof Error ? err.message : String(err), { usage, rounds, lookups }, err);
  }
}
