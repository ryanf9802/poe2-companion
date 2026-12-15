import { describeRate, type ExchangeRates } from "../engine/exchange";
import { WIKI_TABLES, type TableQuery, type WikiLookup } from "../engine/wiki/lookup";
import type { PatchNotes } from "../engine/patchnotes/notes";
import { NOTES_TOOL_LABEL, PATCH_NOTES_TOOL, runPatchNotesTool } from "./patchNotes";
import type { ToolCall, ToolDef } from "./types";

const str = (description: string) => ({ type: "string" as const, description });

export const WIKI_TOOLS: ToolDef[] = [
  {
    name: "search_wiki",
    description: "Search poe2wiki.net. Returns matching sections of text and the titles of other matching pages. Use short keyword queries, not sentences.",
    parameters: { type: "object", properties: { query: str("Keywords, e.g. \"glory banner\"") }, required: ["query"] },
  },
  {
    name: "read_wiki_page",
    description: "Read one poe2wiki.net page in full, by exact title.",
    parameters: { type: "object", properties: { title: str("Page title, e.g. \"Waypoint\"") }, required: ["title"] },
  },
  {
    name: "query_wiki_table",
    description: `Query the wiki's structured data with SQL-like parts. Best for counting, listing, comparing and filtering ("how many", "which", "highest"). Booleans are 1 or 0. Rows can include unused entries (names starting with "[DNT"), hideouts and several variants of one thing, so list names before trusting a count. Tables:\n${Object.entries(WIKI_TABLES).map(([name, about]) => `- ${name}: ${about}`).join("\n")}`,
    parameters: {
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
    parameters: { type: "object", properties: { table: { type: "string", enum: Object.keys(WIKI_TABLES) } }, required: ["table"] },
  },
];

export const RATE_TOOL: ToolDef = {
  name: "currency_rate",
  description:
    "Live exchange rate between two currencies or other items traded on the in-game Currency Exchange (orbs, runes, essences, omens, catalysts and so on), from what players actually traded in the last full hour. Use it for every question about what a currency is worth. It doesn't cover gear.",
  parameters: {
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

export const TOOLS: ToolDef[] = [...WIKI_TOOLS, RATE_TOOL, PATCH_NOTES_TOOL];

/** What the panel shows while a lookup runs. */
export function describeLookup(name: string, input: Record<string, unknown>): string {
  if (name === "search_wiki") return `Searching the wiki for "${String(input.query)}"`;
  if (name === "read_wiki_page") return `Reading ${String(input.title)}`;
  if (name === "currency_rate") return "Checking the currency exchange";
  if (name === "search_patch_notes") return NOTES_TOOL_LABEL;
  return `Checking the wiki's ${String(input.table).replace(/_/g, " ")} data`;
}

/** Runs one tool call and returns its text. Throws with a message the model can read when the call fails. */
export type ToolRunner = (call: ToolCall) => Promise<string>;

export interface ToolBackends {
  wiki: WikiLookup;
  rates: ExchangeRates;
  /** The patch notes, when loaded. A function, because the app can add a version in the background. */
  notes?: () => PatchNotes | undefined;
}

export function makeToolRunner({ wiki, rates, notes }: ToolBackends): ToolRunner {
  return async (call) => {
    const input = call.input ?? {};
    const need = (key: string): string => {
      const value = input[key];
      if (typeof value !== "string" || !value.trim()) throw new Error(`"${key}" is required`);
      return value;
    };
    switch (call.name) {
      case "search_wiki":
        return wiki.search(need("query"));
      case "read_wiki_page":
        return wiki.page(need("title"));
      case "currency_rate": {
        const amount = typeof input.amount === "number" && input.amount > 0 ? input.amount : 1;
        return describeRate(await rates.rate(need("have"), need("want"), typeof input.league === "string" && input.league ? input.league : undefined), amount);
      }
      case "search_patch_notes":
        return runPatchNotesTool(notes?.(), input);
      case "list_table_fields":
        return wiki.tableFields(need("table"));
      case "query_wiki_table": {
        const opt = (key: string) => (typeof input[key] === "string" && input[key] ? (input[key] as string) : undefined);
        const q: TableQuery = { table: need("table"), fields: need("fields"), where: opt("where"), group_by: opt("group_by"), order_by: opt("order_by"), limit: typeof input.limit === "number" ? input.limit : undefined };
        return wiki.table(q);
      }
      default:
        throw new Error(`Unknown tool ${call.name}`);
    }
  };
}
