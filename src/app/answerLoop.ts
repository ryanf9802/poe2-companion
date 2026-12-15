import type Anthropic from "@anthropic-ai/sdk";
import { describeRate, type ExchangeRates } from "../engine/exchange";
import { WIKI_TABLES, type TableQuery, type WikiLookup } from "../engine/wiki/lookup";

type Message = Anthropic.Beta.BetaMessage;
type Param = Anthropic.Beta.BetaMessageParam;
type ToolUse = Anthropic.Beta.BetaToolUseBlock;

/** Model calls that may use tools. The call after these has to answer with what it found. */
export const MAX_LOOKUP_ROUNDS = 6;

const str = (description: string) => ({ type: "string" as const, description });

export const WIKI_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "search_wiki",
    description: "Search poe2wiki.net. Returns matching sections of text and the titles of other matching pages. Use short keyword queries, not sentences.",
    input_schema: { type: "object", properties: { query: str("Keywords, e.g. \"glory banner\"") }, required: ["query"] },
  },
  {
    name: "read_wiki_page",
    description: "Read one poe2wiki.net page in full, by exact title.",
    input_schema: { type: "object", properties: { title: str("Page title, e.g. \"Waypoint\"") }, required: ["title"] },
  },
  {
    name: "query_wiki_table",
    description: `Query the wiki's structured data with SQL-like parts. Best for counting, listing, comparing and filtering ("how many", "which", "highest"). Booleans are 1 or 0. Rows can include unused entries (names starting with "[DNT"), hideouts and several variants of one thing, so list names before trusting a count. Tables:\n${Object.entries(WIKI_TABLES).map(([name, about]) => `- ${name}: ${about}`).join("\n")}`,
    input_schema: {
      type: "object",
      properties: {
        table: { type: "string", enum: Object.keys(WIKI_TABLES) },
        fields: str('Comma-separated, e.g. "name,act" or "act,COUNT(*)=n"'),
        where: str('e.g. "has_waypoint=1 AND act=2" or "name LIKE \'%Banner%\'"'),
        group_by: str("Optional"),
        order_by: str("Optional"),
        limit: { type: "integer", description: "Default 100, at most 200" },
      },
      required: ["table", "fields"],
    },
  },
  {
    name: "list_table_fields",
    description: "List every field of a wiki table, when the ones in query_wiki_table's description aren't enough.",
    input_schema: { type: "object", properties: { table: { type: "string", enum: Object.keys(WIKI_TABLES) } }, required: ["table"] },
  },
];

export const RATE_TOOL: Anthropic.Beta.BetaTool = {
  name: "currency_rate",
  description:
    "Live exchange rate between two currencies or other items traded on the in-game Currency Exchange (orbs, runes, essences, omens, catalysts and so on), from what players actually traded in the last full hour. Use it for every question about what a currency is worth. It doesn't cover gear.",
  input_schema: {
    type: "object",
    properties: {
      have: str('The currency being priced, full name, e.g. "Divine Orb"'),
      want: str('The currency to price it in, e.g. "Exalted Orb"'),
      amount: { type: "number", description: "How many of `have`. Default 1" },
      league: str('Only if the player names one: "hardcore", "Standard" or a league name. Default: the current softcore league'),
    },
    required: ["have", "want"],
  },
};

export const TOOLS: Anthropic.Beta.BetaTool[] = [...WIKI_TOOLS, RATE_TOOL];

/** What the panel shows while a lookup runs. */
export function describeLookup(name: string, input: Record<string, unknown>): string {
  if (name === "search_wiki") return `Searching the wiki for "${String(input.query)}"`;
  if (name === "read_wiki_page") return `Reading ${String(input.title)}`;
  if (name === "currency_rate") return "Checking the currency exchange";
  return `Checking the wiki's ${String(input.table).replace(/_/g, " ")} data`;
}

async function runTool(wiki: WikiLookup, rates: ExchangeRates, use: ToolUse): Promise<string> {
  const input = (use.input ?? {}) as Record<string, unknown>;
  const need = (key: string): string => {
    const value = input[key];
    if (typeof value !== "string" || !value.trim()) throw new Error(`"${key}" is required`);
    return value;
  };
  switch (use.name) {
    case "search_wiki":
      return wiki.search(need("query"));
    case "read_wiki_page":
      return wiki.page(need("title"));
    case "currency_rate": {
      const amount = typeof input.amount === "number" && input.amount > 0 ? input.amount : 1;
      return describeRate(await rates.rate(need("have"), need("want"), typeof input.league === "string" && input.league ? input.league : undefined), amount);
    }
    case "list_table_fields":
      return wiki.tableFields(need("table"));
    case "query_wiki_table": {
      const opt = (key: string) => (typeof input[key] === "string" && input[key] ? (input[key] as string) : undefined);
      const q: TableQuery = { table: need("table"), fields: need("fields"), where: opt("where"), group_by: opt("group_by"), order_by: opt("order_by"), limit: typeof input.limit === "number" ? input.limit : undefined };
      return wiki.table(q);
    }
    default:
      throw new Error(`Unknown tool ${use.name}`);
  }
}

export interface LoopOptions {
  messages: Param[];
  wiki: WikiLookup;
  rates: ExchangeRates;
  /** One model call. `lookups` is false when it must answer without more tool use. */
  call: (messages: Param[], lookups: boolean, onText: (delta: string) => void) => Promise<Message>;
  onText: (delta: string) => void;
  /** A lookup is starting: anything streamed so far was thinking aloud, not the answer. */
  onLookup: (label: string) => void;
  onTool?: (info: { name: string; input: unknown; ms: number; chars: number; error?: string }) => void;
}

/** Ask, run whatever lookups the model wants, and repeat until it answers. */
export async function runAnswer(o: LoopOptions): Promise<string> {
  const messages = [...o.messages];
  for (let round = 0; ; round++) {
    const reply = await o.call(messages, round < MAX_LOOKUP_ROUNDS, o.onText);
    if (reply.stop_reason === "refusal") throw new Error("The model declined to answer this one. Try rephrasing.");
    // After a server-side fallback, tool calls made before the switch are void and must not be sent back.
    const lastFallback = reply.content.findLastIndex((b) => b.type === "fallback");
    const content = reply.content.filter((b, i) => b.type !== "tool_use" || i > lastFallback);
    const uses = content.filter((b): b is ToolUse => b.type === "tool_use");
    if (reply.stop_reason !== "tool_use" || !uses.length || round >= MAX_LOOKUP_ROUNDS) {
      return content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
    }
    o.onLookup(describeLookup(uses[0]!.name, uses[0]!.input as Record<string, unknown>));
    const results = await Promise.all(
      uses.map(async (use): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
        const started = Date.now();
        try {
          const text = await runTool(o.wiki, o.rates, use);
          o.onTool?.({ name: use.name, input: use.input, ms: Date.now() - started, chars: text.length });
          return { type: "tool_result", tool_use_id: use.id, content: text };
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          o.onTool?.({ name: use.name, input: use.input, ms: Date.now() - started, chars: 0, error });
          return { type: "tool_result", tool_use_id: use.id, content: error, is_error: true };
        }
      }),
    );
    messages.push({ role: "assistant", content: content as Anthropic.Beta.BetaContentBlockParam[] }, { role: "user", content: results });
  }
}
