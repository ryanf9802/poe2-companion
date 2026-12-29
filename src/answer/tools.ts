import { TABLE_DEFS, TABLE_NAMES } from "../engine/data/tables";
import type { GameDataIndex } from "../engine/data/gamedata";
import { OPS, type GameTables, type QueryInput } from "../engine/data/tablesQuery";
import { describeMovers, describeRate, MOVER_DAYS, type CategoryPrices, type ExchangeRates, type MoverDays } from "../engine/exchange";
import type { ItemReport } from "../engine/analyze";
import type { PriceOutcome } from "../engine/trade/service";
import { categoryDetail, rankEntries, rankingFacts, showRanking, showValue, type RankEntry, type RankingShown } from "../engine/market/compare";
import { gemPriceCheck, marketFacts, marketClasses, baselineOf, planMarket, priceCheck, priceFacts, priceMessageFacts, nameCheck, type Category, type ItemCheck, type MarketCardData, type NameContext, type PriceCheck } from "../engine/market";
import type { ParsedGem } from "../engine/gem/types";
import type { PickedItem } from "./context";
import { NOT_LISTED } from "../engine/trade/answer";
import { WIKI_TABLES, type TableQuery, type WikiLookup } from "../engine/wiki/lookup";
import type { PatchNotes } from "../engine/patchnotes/notes";
import { NOTES_TOOL_LABEL, PATCH_NOTES_TOOL, runPatchNotesTool } from "./patchNotes";
import { adviceFacts, describeActive, describeEvaluation, describeFit, reviewFit, type FilterItem, type FilterSource } from "../engine/filter";
import { MEMORY_TOOL_DEFS, runMemoryTool, type MemoryBackend, type RememberedBaseline } from "./memoryTools";
import { DOC_TOOL, runDocTool, type DocBackend } from "./docsTool";
import type { ToolCall, ToolDef } from "./types";

const str = (description: string) => ({ type: "string" as const, description });

/** Wiki tables the game data replaces completely (decision 0022): with the game tables loaded they aren't offered, and a call for one is turned away. */
export const REPLACED_WIKI_TABLES: Record<string, string> = {
  areas: "areas",
  skill_gems: "skills",
  ascendancy_classes: "ascendancies",
  augments: "augments",
  mods: "mods",
};

function wikiTools(withGameData: boolean): ToolDef[] {
  const names = Object.keys(WIKI_TABLES).filter((t) => !withGameData || !Object.hasOwn(REPLACED_WIKI_TABLES, t));
  return [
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
      description: `Query the wiki's structured data with SQL-like parts. ${
        withGameData ? "These tables can be behind the current game version: for counts, lists and stats use query_game_data, which wins when they disagree. " : ""
      }Best for counting, listing, comparing and filtering ("how many", "which", "highest"). Booleans are 1 or 0. Rows can include unused entries (names starting with "[DNT"), hideouts and several variants of one thing, so list names before trusting a count. Tables:\n${names.map((name) => `- ${name}: ${WIKI_TABLES[name]}`).join("\n")}`,
      parameters: {
        type: "object",
        properties: {
          table: { type: "string", enum: names },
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
      parameters: { type: "object", properties: { table: { type: "string", enum: names } }, required: ["table"] },
    },
  ];
}

/** Without the game tables the wiki's own tables are all there is. */
export const WIKI_TOOLS: ToolDef[] = wikiTools(false);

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

export const MOVERS_TOOL: ToolDef = {
  name: "market_movers",
  description:
    "Which currencies on the in-game Currency Exchange have gone up or down in value over the last 1, 3 or 7 days, from what players actually traded (exact figures, not opinion): the biggest risers and fallers with their % change and trade volume, thinly traded ones left out, and what Divine itself did against Exalted. Use it first for \"what's rising\", \"what should I invest in\", \"is X going up or down\", \"should I hold or spend my Divines\", and any question about how prices are trending this league. For one currency's rate right now use currency_rate. It covers exchange currencies only, not gear.",
  parameters: {
    type: "object",
    properties: {
      days: { type: "number", enum: [...MOVER_DAYS], description: "How far back to compare: 1, 3 or 7 days. Default 7" },
      limit: { type: "number", description: "How many risers and how many fallers to list, 1 to 10. Default 5" },
      league: str('Only if the player names one: "hardcore", "Standard" or a league name. Default: the current softcore league'),
    },
  },
};

/** The tables as the model reads them: what each holds and every field with its type and meaning. Generated from the definitions in tables.ts. */
export function gameDataDescription(): string {
  return TABLE_NAMES.map((table) => {
    const def = TABLE_DEFS[table];
    const fields = Object.entries(def.fields as Record<string, { type: string; about: string }>)
      .map(([name, f]) => `${name} (${f.type}: ${f.about})`)
      .join("; ");
    return `- ${table}: ${def.about}\n  Fields: ${fields}`;
  }).join("\n");
}

export const GAME_DATA_TOOL: ToolDef = {
  name: "query_game_data",
  description:
    `The game's own current data for the player's game version, held locally and exact. Use it first for counts, lists, stats, levels, costs, requirements and definitions. The tool does the counting, filtering and sorting: never count rows yourself. ` +
    `Two ways to use it. (1) name: look one thing up by its exact name (give table when you know it; without table every table is searched and each hit says which one it came from) (any case, apostrophes optional, "II" or "2" for tiers, plural fine) and get its whole entry; a gem's entry has its description, numbers at levels 1, 10 and 20, quality and the game's recommended supports, and when the player saved that skill, also which sockets are free and which recommended supports aren't in it yet. ` +
    `(2) where, fields, sort, limit, count and group_by to filter and list rows, count them (count: true), or count them per value of a field (group_by). Rows shown are capped and the result says when it was cut; use count or group_by for totals. ` +
    `where is a list of {field, op, value}; ops: equals (a list field matches when any item equals), contains (part of text, or of an item of a list), atLeast, atMost (numbers), isTrue (yes/no fields, no value), isEmpty and hasValue (the field is empty, or filled; no value: use isEmpty for "has no ascendancy" or "no effect text"). All conditions must hold. For how a passive or atlas node is reached or how far apart two are, use route or near: the tool follows the tree's real connections (it doesn't know which passives the player already has). A list ending "INCOMPLETE LIST" is cut: nothing may be concluded from what isn't in it; look the name up exactly. Base items (armour, weapons, rings of a class) are not a table here: the document tool's fill lists them. Examples: waypoints per act: {table:"areas", where:[{field:"waypoint",op:"isTrue"},{field:"act",op:"atMost",value:6}], group_by:"act"}; supports for a skill type: {table:"skills", where:[{field:"kind",op:"equals",value:"support"},{field:"appliesTo",op:"contains",value:"Projectile"}], fields:["name","description"]}. ` +
    `Tables:\n${gameDataDescription()}`,
  parameters: {
    type: "object",
    properties: {
      table: { type: "string", enum: [...TABLE_NAMES] },
      name: str("Exact name for a one-entry lookup, in the given table or, with no table, in every table. Ignores the other settings."),
      where: {
        type: "array",
        description: "Conditions that must all hold",
        items: {
          type: "object",
          properties: {
            field: { type: "string" },
            op: { type: "string", enum: [...OPS] },
            value: { description: "Text, number or true/false. Not used by isTrue" },
          },
          required: ["field", "op"],
        },
      },
      fields: { type: "array", items: { type: "string" }, description: "Fields to show (name is always useful). Default: name and a few summary fields" },
      sort: str('A field, with "-" in front for descending, e.g. "-level"'),
      limit: { type: "integer", description: "Rows to show. Default 25, at most 100" },
      count: { type: "boolean", description: "Only the number of matching rows" },
      group_by: str("A field: count the matching rows per value of it (a list field counts each item)"),
      route: {
        type: "object",
        description: "The shortest route between two passives, counted by the tool (never count steps yourself): to (a passive name), from (a class such as Witch, a passive, or for the atlas Main or a subtree such as Breach; leave out for the player's class or the target's atlas subtree). Gives the points to spend and the passives on the way.",
        properties: { from: { type: "string" }, to: { type: "string" } },
        required: ["to"],
      },
      near: str("A passive's name: the notables and keystones nearest to it, with the distance in passives"),
      tree: str('"passive" (default) or "atlas": which tree route and near mean. Worked out from the names when left out'),
    },
    required: [],
  },
};

export const BUILD_TOOL: ToolDef = {
  name: "build_passives",
  description:
    "The passives that fit the player's build, worked out by the app from the build line, the skills it names, the class and the ascendancy: every notable and keystone judged by its stats, grouped by where it sits in the tree and priced in points from the class start (the player's own passives aren't known). " +
    "Use it for which passives or nodes to take, what suits the build, or whether a passive works with a skill; never search passives by keyword for that. It also says what can't work for the build and what a keystone of the build defeats. No input uses the player's build. Its costs and reasons are exact: explain them, don't recompute them.",
  parameters: {
    type: "object",
    properties: {
      skills: { type: "array", items: { type: "string" }, description: "Skills to count in besides those the build line names (the question may name one)" },
      focus: str('Rank by "damage", "defence", or one thing such as "warcry", "rage", "ignite". Default: damage and defence apart'),
      limit: { type: "integer", description: "Clusters to list. Default 5, at most 10" },
      passives: { type: "array", items: { type: "string" }, description: "Passives to judge against the build instead of listing: each gets a verdict and its cost" },
    },
    required: [],
  },
};

const ITEM_PARAM = str('The ref of the item (item1, item2...) the player means, when the question holds or names several. Leave out for the item added last in the latest question that had items; the result says which one was used.');

export const MARKET_TOOL: ToolDef = {
  name: "market_filters",
  description:
    "What to type into the in-game Market to find gear: item category, max level, max price and 3 to 5 stat filters with a minimum each, worked out from the game's modifier data, the player's level and the item attached to the question. " +
    "Use it when the player wants to find, buy or replace an item, or asks what stats to look for on a slot. You choose which stats fit the question and the build, most important first, and the slot unless an item is attached; the app works out every number and compares with the attached item. " +
    "It never knows what is for sale or what anything costs. The result says which marker line to put in your answer, and lists the stats that can roll on that slot: if a stat you named didn't match, or you want others, call it again.",
  parameters: {
    type: "object",
    properties: {
      slot: str('One of helmet, bodyArmour, gloves, boots, amulet, ring, belt, weapon, offhand. Leave out when an item is attached and the player wants a better one of that kind.'),
      item_class: str('Only for a weapon or off-hand with no item attached, or when no slot fits: the kind of item, e.g. "Bow", "Two Hand Sword", "Shield"'),
      stats: { type: "array", items: { type: "string" }, description: 'The stats to ask for, 3 to 5, most important first, in plain words ("life", "fire resistance", "movement speed") or as the app lists them. Leave out to use the app\'s default order for the slot.' },
      budget_amount: { type: "number", description: "Only if the player gave a price limit: the number" },
      budget_currency: str('Only with budget_amount: the currency as the player said it, e.g. "Divine Orb", "Exalted Orb"'),
      item: ITEM_PARAM,
    },
    required: [],
  },
};

const NAME_PARAM = {
  type: "string",
  description:
    "What to price check when the player names something instead of holding an item: a unique's name (\"Headhunter\"), a kind of tablet (\"irradiated tablets\"), \"tier 15 waystones\", a base type, or a currency or omen. Give just the name. Then there is no item to compare, and the result is the spread of what listings ask, from the cheapest up (asking prices, with how many are listed), not one price.",
};

export const PRICE_TOOL: ToolDef = {
  name: "price_check",
  description:
    "Price check of an item the player added: the few modifiers that make it valuable, loosened so the in-game Market finds comparable items, as a card. Use it for \"price check\", \"what's this worth\", \"how much is this\" and \"is this valuable\". Takes the item's ref when there are several, else no input. " +
    "When the player asks which of several is worth the most or least, or to rank them, call it ONCE with all of them (items, names or all): the app prices them one after another and returns one ranking, highest first, each price in the currency its listings ask, with its own bold line, which is the only price list you may use; the app puts the table in the answer. " +
    "It knows a price only when the result says \"Estimate\", and then that is the only price you may state. Otherwise it knows no price or what is for sale: say which stats make the item valuable and which are filler, never a price.",
  parameters: {
    type: "object",
    properties: {
      item: ITEM_PARAM,
      name: NAME_PARAM,
      items: { type: "array", items: { type: "string" }, description: 'Several items at once, by ref: for "which is worth the most", "rank these" or a price check of more than one. Never call this tool once per item: pass them all here.' },
      names: { type: "array", items: { type: "string" }, description: "Several named things at once (uniques, currency, omens, tablets), to compare. Can be given with items. A name can be a whole kind of item (\"omens\", \"abyssal eyes\", \"lineage supports\", \"runes\", \"essences\", \"soul cores\"): the app prices the kind as a whole (the median of its members, with the top ones) from the exchange and ranks it like any item, so for \"which kind is worth the most in general\" pass the kinds here, never single items from the guides." },
      all: { type: "boolean", description: "true: every item the player added in their latest question" },
      order: { type: "string", enum: ["highest", "lowest"], description: "With several: which comes first. Default highest" },
    },
  },
};

export const FILTER_TOOL: ToolDef = {
  name: "item_filter",
  description:
    "The player's own item filter, read from their game settings folder (read only). " +
    "With `item` (a ref): what the filter does to that item, the block that decides it and the conditions that matched, or that it can't be told and why. Use it for \"why didn't this show\", \"is my filter hiding this\", \"will my filter show this\". " +
    "With nothing: which filter the player is on, its strictness, version and last update. Use it for \"which filter am I on\" and \"what strictness\". " +
    "With `topic` \"setup\" or \"build_guides\": the facts for choosing a strictness, getting a filter into the game, and what the in-game Build Planner accepts (for \"which strictness at my level\", \"where do filters go\", \"can I import this Path of Building code\"). " +
    "With `topic` \"fit\": whether the player's filter suits their level and endgame, with a verdict, what to switch to, the link and the steps (for \"is my filter good for my level\", \"is my filter ideal for endgame\", \"should I change my filter\"). " +
    "It never changes a file.",
  parameters: {
    type: "object",
    properties: {
      item: ITEM_PARAM,
      area_level: { type: "number", description: "The area level where the item dropped, only if the player said it. Otherwise the app uses the area the game log shows." },
      topic: { type: "string", enum: ["active", "setup", "fit", "build_guides"], description: "active (default): the filter in use, or the item's result. setup: choosing and installing a filter. fit: whether the filter suits the character's level, and how to switch. build_guides: what the game's Build Planner takes." },
    },
  },
};

/** The tools for one answer: the wiki, the exchange rate, the game tables when the app has them, and the Market card when the modifier data is loaded. */
export function toolsFor(withGameData: boolean, withMarket = false, withMemory = false, withFilters = false, withDocs = false): ToolDef[] {
  return [...wikiTools(withGameData), ...(withGameData ? [GAME_DATA_TOOL, BUILD_TOOL] : []), RATE_TOOL, MOVERS_TOOL, PATCH_NOTES_TOOL, ...(withMarket ? [MARKET_TOOL, PRICE_TOOL] : []), ...(withMemory ? MEMORY_TOOL_DEFS : []), ...(withFilters ? [FILTER_TOOL] : []), ...(withDocs ? [DOC_TOOL] : [])];
}

export const TOOLS: ToolDef[] = toolsFor(false);

/** What the panel shows while a lookup runs. */
export function describeLookup(name: string, input: Record<string, unknown>): string {
  if (name === "search_wiki") return `Searching the wiki for "${String(input.query)}"`;
  if (name === "read_wiki_page") return `Reading ${String(input.title)}`;
  if (name === "currency_rate") return "Checking the currency exchange";
  if (name === "market_movers") return "Comparing currency prices over the last days";
  if (name === "market_filters") return "Working out the Market filters";
  if (name === "price_check") return "Checking the item's modifiers";
  if (name === "document") return input.action === "read" ? "Reading the document" : "Updating the document";
  if (name === "search_patch_notes") return NOTES_TOOL_LABEL;
  if (name === "item_filter") return "Reading your item filter";
  if (name === "remember") return "Saving to memory";
  if (name === "forget") return "Updating memory";
  if (name === "build_passives") return "Working out which passives fit the build";
  if (name === "query_game_data") return `Checking the game data${typeof input.table === "string" ? ` (${input.table})` : ""}`;
  return `Checking the wiki's ${String(input.table).replace(/_/g, " ")} data`;
}

/** Runs one tool call and returns its text. Throws with a message the model can read when the call fails. */
export type ToolRunner = (call: ToolCall) => Promise<string>;

export interface ToolBackends {
  wiki: WikiLookup;
  rates: ExchangeRates;
  /** The patch notes, when loaded. A function, because the app can add a version in the background. */
  notes?: () => PatchNotes | undefined;
  /** The game tables, when the app has the file. */
  tables?: GameTables;
  /** The Market card (decision 0025): the modifier data, and where the cards go for the answer's markers. */
  market?: MarketBackend;
  /** The conversation's documents (decision 0031). */
  docs?: DocBackend;
  /** The class and ascendancy names the game log gave (for which passives are options). */
  playerClasses?: () => string[];
  /** Memory (decision 0030): the remember and forget tools. */
  memory?: MemoryBackend;
  /** What the player has said in this conversation, so a support they named is marked as already in use. */
  playerText?: () => string;
  /** The build advice (decision 0032): runs one build_passives call with the player's build, from the profile. */
  build?: (input: Record<string, unknown>) => string;
  /** The player's item filter (decision 0033): the item_filter tool. */
  filters?: FilterBackend;
}

/** The player's item filter (decision 0033). Reads files in the game's settings folder, never writes. */
export interface FilterBackend {
  source: FilterSource;
  /** The conversation's items, as for the Market tools. */
  item?: (ref?: string) => PickedItem | { error: string } | undefined;
  /** The area level the game log shows, for the filter's AreaLevel condition. */
  areaLevel?: () => number | undefined;
  /** The character's level, for the strictness advice. */
  level?: () => number | undefined;
}

export interface MarketBackend {
  index: GameDataIndex;
  /** The character's level, when the log has shown it. */
  level?: () => number | undefined;
  /** The cards this answer's tool calls made, by the id the marker names. */
  cards: Map<string, MarketCardData>;
  /** The one item the answer is about, for a backend with no refs. */
  hovered?: () => ItemReport | undefined;
  /** The gem the answer is about, which has no report, for a price check. */
  hoveredGem?: () => { gem: ParsedGem; gameVersion: string } | undefined;
  /** The items of the conversation: the one with this ref, or with none given the item added last in the latest question that had items. */
  item?: (ref?: string) => PickedItem | { error: string } | undefined;
  /** What the game data knows by name (uniques, base types, currencies), for a price check of a named thing with no item in hand. */
  names?: () => NameContext | undefined;
  /** Experimental trade lookups (decision 0027): a price estimate for a card, or undefined while the setting is off. */
  estimate?: (card: MarketCardData, opts?: { patient?: boolean }) => Promise<PriceOutcome> | undefined;
  /** The refs of the items of the latest question that had items (for "which of these is worth the most"). */
  latestRefs?: () => string[];
  /** A category's busy members from the exchange's last full hour (omens, runes, lineage supports...), for a price check or ranking of a whole group. */
  categoryPrices?: (c: Category) => Promise<CategoryPrices>;
  /** A batch is at "Checking 3 of 8": the panel shows it. */
  progress?: (text: string) => void;
  /** The rankings this answer's tool calls made, for the answer to carry their table and bold line. */
  ranks?: RankingShown[];
  /** A recent item the player showed and said is theirs, for the kind of gear named (decision 0030). Used only when no item of that kind is attached. */
  remembered?: (kind: string | undefined) => RememberedBaseline | undefined;
}

/** The item a tool call is about: from the backend's refs when it has them, else its one hovered item. */
function itemFor(backend: MarketBackend, ref: unknown): { report?: ItemReport; gem?: { gem: ParsedGem; gameVersion: string }; label?: string; note: string } {
  const wanted = typeof ref === "string" && ref.trim() ? ref.trim() : undefined;
  if (backend.item) {
    const picked = backend.item(wanted);
    if (picked && "error" in picked) throw new Error(picked.error);
    return picked ? { report: picked.report, gem: picked.gem, label: picked.label, note: picked.note ? `${picked.note}\n` : "" } : { note: "" };
  }
  const report = backend.hovered?.();
  return { report, gem: report ? undefined : backend.hoveredGem?.(), note: "" };
}

/** What a row of a ranking is called: the item's own name, or its gem's. */
function nameOfPicked(p: { report?: ItemReport; gem?: { gem: ParsedGem } }, fallback: string): string {
  if (p.report) return p.report.item.name ?? p.report.item.baseType;
  return p.gem?.gem.name ?? fallback;
}

const stringList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : []);

/** Whether a price_check call asks for several things (a comparison): two or more items and names, or all of the latest question's items. */
export function isComparison(input: Record<string, unknown>): boolean {
  return input.all === true || stringList(input.items).length + stringList(input.names).length >= 2;
}

/** One price_check call for several things: each priced one after another, and the ranking as the model's facts (the table goes into the answer in code). */
export async function runPriceCompare(backend: MarketBackend, rate: (name: string, amount: number) => Promise<number>, input: Record<string, unknown>): Promise<string> {
  const refs = input.all === true || (!stringList(input.items).length && !stringList(input.names).length) ? (backend.latestRefs?.() ?? []) : stringList(input.items);
  const entries: RankEntry[] = [];
  for (const ref of refs) {
    const picked = backend.item?.(ref);
    if (!picked) continue;
    if ("error" in picked) throw new Error(picked.error);
    if (!picked.report && !picked.gem) continue;
    entries.push({ name: nameOfPicked(picked, ref), check: picked.report ? priceCheck(picked.report) : gemPriceCheck(picked.gem!.gem, picked.gem!.gameVersion) });
  }
  const wanted = stringList(input.names);
  if (wanted.length) {
    const ctx = backend.names?.();
    if (!ctx) throw new Error("The game's item lists aren't loaded on this PC, so a name can't be looked up.");
    for (const n of wanted) {
      const check = nameCheck(n, ctx);
      entries.push({ name: "category" in check ? check.category.label : n, check });
    }
  }
  if (!entries.length) throw new Error("There is nothing to compare: the player hasn't added items and named nothing.");
  const order = input.order === "lowest" ? "lowest" : "highest";
  const ranking = await rankEntries(
    entries,
    {
      rate,
      estimate: backend.estimate ? (card) => backend.estimate!(card, { patient: true }) : undefined,
      category: backend.categoryPrices,
      divineInExalted: () => rate("Divine Orb", 1).catch(() => undefined),
    },
    { order, onProgress: (done, total) => backend.progress?.(`Checking ${done} of ${total}`) },
  );
  const shown = showRanking(ranking);
  (backend.ranks ??= []).push(shown);
  return rankingFacts(ranking, shown);
}

/** One price_check call. Currency needs the exchange, so the runner passes how to look it up. */
export async function runPriceCheck(backend: MarketBackend, currency?: (name: string, amount: number) => Promise<string>, itemRef?: unknown, nameInput?: unknown): Promise<string> {
  // A name wins: "price check irradiated tablets" is about them, whatever else the player has attached.
  const named = typeof nameInput === "string" && nameInput.trim() ? nameInput.trim() : undefined;
  if (named) {
    const ctx = backend.names?.();
    if (!ctx) throw new Error("The game's item lists aren't loaded on this PC, so a name can't be looked up.");
    const checked = nameCheck(named, ctx);
    if ("category" in checked) return runCategoryCheck(backend, checked.category);
    return finishPriceCheck(backend, currency, checked, "");
  }
  const { report, gem, note } = itemFor(backend, itemRef);
  if (!report && !gem) throw new Error("The player hasn't added an item, so there is nothing to price check. If they named something to price check (\"irradiated tablets\", a unique's name), call price_check again with `name`.");
  return finishPriceCheck(backend, currency, report ? priceCheck(report) : gemPriceCheck(gem!.gem, gem!.gameVersion), note);
}

/** A price check of a whole kind of item ("omens"): the median of its busy members, the top three and the cheapest, as the model's facts. No single item is priced. */
async function runCategoryCheck(backend: MarketBackend, c: Category): Promise<string> {
  const ranking = await rankEntries(
    [{ name: c.label, check: { category: c } }],
    {
      rate: async () => {
        throw new Error("not an item");
      },
      estimate: backend.estimate ? (card) => backend.estimate!(card, { patient: true }) : undefined,
      category: backend.categoryPrices,
      divineInExalted: async () => (await backend.categoryPrices?.(c).catch(() => undefined))?.divineInExalted,
    },
  );
  const row = ranking.rows[0]!;
  if (row.exalted === undefined) return priceMessageFacts(`${c.label}: no price, ${row.reason ?? "unknown"}.`);
  const v = showValue(row.exalted, ranking.divine);
  return [
    `${c.label}, priced as a whole: ${categoryDetail(row, ranking.divine).text}`,
    `The category's number is the median member: ${v.text}.`,
    "These are the only prices you may state, and only for the members they are listed under. They are what the exchange traded, a value per item, never a price for one particular item you were not given.",
  ].join("\n");
}

/** The card (or rate, or message) of a price check, as the model's facts, after the trade lookup when that setting is on. */
async function finishPriceCheck(backend: MarketBackend, currency: ((name: string, amount: number) => Promise<string>) | undefined, r: PriceCheck | ItemCheck, note: string): Promise<string> {
  if ("message" in r) return note + priceMessageFacts(r.message);
  let card: MarketCardData;
  let unlisted = "";
  if ("currency" in r) {
    // On the exchange: its rate. Not listed there (a rune, a soul core, an omen...): searched by name like any other item.
    let rate: string | undefined;
    try {
      rate = currency ? await currency(r.currency.name, r.currency.amount) : "Use currency_rate for its rate.";
    } catch (err) {
      if (!r.fallback || !NOT_LISTED.test(err instanceof Error ? err.message : "")) throw err;
    }
    if (rate !== undefined) return note + priceMessageFacts(`Currency, no modifiers. ${rate}`);
    card = r.fallback!;
    unlisted = "The currency exchange has no market for it, so it is searched by name. ";
  } else card = r.card;
  const id = `p${backend.cards.size + 1}`;
  const outcome = await backend.estimate?.(card);
  backend.cards.set(id, outcome?.kind === "estimate" || outcome?.kind === "asking" ? { ...card, collapsed: true } : card);
  return note + unlisted + priceFacts(card, id, outcome);
}

/** One market_filters call: makes a card, keeps it for the marker, and returns the facts for the model. */
export function runMarketTool(backend: MarketBackend, input: Record<string, unknown>): string {
  const slot = typeof input.slot === "string" ? input.slot.trim() : "";
  const stats = Array.isArray(input.stats) ? input.stats.filter((s): s is string => typeof s === "string") : typeof input.stats === "string" ? input.stats.split(",") : [];
  const amount = typeof input.budget_amount === "number" ? input.budget_amount : undefined;
  const currency = typeof input.budget_currency === "string" ? input.budget_currency : "";
  const { report, label, note: itemNote } = itemFor(backend, input.item);
  const req = { ...(slot ? { slot } : {}), itemClass: typeof input.item_class === "string" ? input.item_class : undefined, stats, budget: amount && currency ? { amount, currency } : undefined };
  const ctx = { index: backend.index, level: backend.level?.() };
  let plan = planMarket(req, { ...ctx, baseline: baselineOf(report, label) });
  let note = itemNote;
  // No item of that kind is attached: a recent one the player said is theirs is the baseline, and the card says how old it is.
  if ("error" in plan || !plan.card.baseline) {
    const mem = backend.remembered?.(slot || req.itemClass);
    const again = mem && planMarket(req, { ...ctx, baseline: baselineOf(mem.report, mem.label) });
    if (again && !("error" in again) && again.card.baseline) {
      plan = again;
      note = `Compared with ${mem.label}, from what the player told the app, not attached: say so in a few words.\n`;
    }
  }
  if ("error" in plan) throw new Error(`${plan.error} Kinds of item: ${marketClasses(backend.index).join(", ")}.`);
  const id = `m${backend.cards.size + 1}`;
  backend.cards.set(id, plan.card);
  return note + marketFacts(plan, id);
}

/** The item as the filter reads it: what was copied, and the base the game data found for it. */
function filterItemOf(report: ItemReport): FilterItem {
  const b = report.base;
  return { item: report.item, ...(b ? { base: { name: b.name, dropLevel: b.dropLevel, props: { armour: b.props.armour, evasion: b.props.evasion, energyShield: b.props.energyShield } } } : {}) };
}

/** One item_filter call: the setup facts, the filter the player is on, or what it does to one item. */
export async function runFilterTool(backend: FilterBackend, input: Record<string, unknown>): Promise<string> {
  const topic = input.topic === "setup" || input.topic === "build_guides" || input.topic === "fit" ? input.topic : "active";
  const level = backend.level?.();
  if (topic === "build_guides") return adviceFacts("build_guides");
  if (topic === "fit") return describeFit(reviewFit(await backend.source.active(), level));
  if (topic === "setup") return `${adviceFacts("setup", level)}\n\n${describeActive(await backend.source.active())}`;
  const wanted = typeof input.item === "string" && input.item.trim() ? input.item.trim() : undefined;
  if (!wanted) return describeActive(await backend.source.active());
  const picked = backend.item?.(wanted);
  if (!picked) throw new Error("The player hasn't added an item, so there is nothing to check against the filter.");
  if ("error" in picked) throw new Error(picked.error);
  if (!picked.report) throw new Error("That item can't be checked against a filter (it is a gem or couldn't be read).");
  const areaLevel = typeof input.area_level === "number" && input.area_level > 0 ? input.area_level : backend.areaLevel?.();
  const fi = filterItemOf(picked.report);
  const { active, evaluation } = await backend.source.evaluate(fi, areaLevel !== undefined ? { areaLevel } : {});
  if (!evaluation) return describeActive(active);
  return `${picked.note ? `${picked.note}\n` : ""}${describeEvaluation(active, fi, evaluation, areaLevel)}`;
}

/** One query_game_data call. playerClasses: the class and ascendancy names the game log gave, for which passives are options. */
export function runGameData(tables: GameTables, input: Record<string, unknown>, playerClasses: () => string[] = () => [], playerText: () => string = () => ""): string {
  return tables.query(gameQuery(input), { playerClasses: playerClasses(), playerText: playerText() });
}

export function makeToolRunner({ wiki, rates, tables, notes, market, docs, playerClasses, playerText, memory, filters, build }: ToolBackends): ToolRunner {
  let priceQueue: Promise<unknown> = Promise.resolve();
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
      case "market_movers": {
        const days = MOVER_DAYS.includes(input.days as MoverDays) ? (input.days as MoverDays) : 7;
        const limit = typeof input.limit === "number" ? input.limit : 5;
        return describeMovers(await rates.movers(days, limit, typeof input.league === "string" && input.league ? input.league : undefined));
      }
      case "search_patch_notes":
        return runPatchNotesTool(notes?.(), input);
      case "list_table_fields": {
        refuseReplaced(tables, need("table"));
        return wiki.tableFields(need("table"));
      }
      case "query_wiki_table": {
        refuseReplaced(tables, need("table"));
        // With the base item data loaded, a list of bases is the document tool's (decision 0031): the wiki's table is behind the patch and its count disagrees.
        if (docs?.index && input.table === "items" && /class_id|rarity_id|base_item/i.test(JSON.stringify([input.where, input.fields, input.group_by, input.order_by]))) {
          throw new Error('The wiki\'s items table is out of date for base items (its counts disagree with the game). For every base of an item class, use the document tool: create with fill {source:"bases", item_class:"Body Armour"} lists them all from the game data, and its count is the one to state. Don\'t answer from this table.');
        }
        const opt = (key: string) => (typeof input[key] === "string" && input[key] ? (input[key] as string) : undefined);
        const q: TableQuery = { table: need("table"), fields: need("fields"), where: opt("where"), group_by: opt("group_by"), order_by: opt("order_by"), limit: typeof input.limit === "number" ? input.limit : undefined };
        return wiki.table(q);
      }
      case "price_check": {
        if (!market) throw new Error("The modifier data isn't loaded on this PC.");
        const toExalted = async (name: string, amount: number): Promise<number> => (/^exalted/i.test(name) ? amount : (await rates.rate(name, "Exalted Orb")).rate * amount);
        // Price checks go one at a time (the trade site's limits): a model that asks for several in one turn gets them in a queue, not in parallel.
        const run = priceQueue.then(() =>
          isComparison(input)
            ? runPriceCompare(market, toExalted, input)
            : runPriceCheck(
                market,
                async (name, amount) => {
                  const other = /^exalted/i.test(name) ? "Divine Orb" : "Exalted Orb";
                  return describeRate(await rates.rate(name, other), amount);
                },
                input.item,
                input.name,
              ),
        );
        priceQueue = run.catch(() => undefined);
        return run;
      }
      case "market_filters": {
        if (!market) throw new Error("The modifier data isn't loaded on this PC.");
        return runMarketTool(market, input);
      }
      case "document": {
        if (!docs) throw new Error("Documents aren't available.");
        return runDocTool(docs, input);
      }
      case "build_passives": {
        if (!tables || !build) throw new Error("The game data isn't available on this PC. Use query_game_data or the wiki.");
        return build(input);
      }
      case "query_game_data": {
        if (!tables) throw new Error("The game data isn't available on this PC. Use the wiki tools.");
        return runGameData(tables, input, playerClasses, playerText);
      }
      case "item_filter": {
        if (!filters) throw new Error("The item filter can't be read on this PC.");
        return runFilterTool(filters, input);
      }
      case "remember":
      case "forget": {
        if (!memory) throw new Error("Memory is off.");
        return runMemoryTool(call.name, input, memory);
      }
      default:
        throw new Error(`Unknown tool ${call.name}`);
    }
  };
}

function refuseReplaced(tables: GameTables | undefined, table: string): void {
  const replacement = tables && REPLACED_WIKI_TABLES[table];
  if (replacement) throw new Error(`The wiki's ${table} table is out of date. Use query_game_data with table "${replacement}" instead.`);
}

/** The model's input as a query. Loose about shapes a model plausibly sends (a single condition, a field as a string); strict about meaning, which the query checks. */
function gameQuery(input: Record<string, unknown>): QueryInput {
  const q: QueryInput = { table: String(input.table ?? "") };
  if (typeof input.name === "string") q.name = input.name;
  const where = input.where;
  if (Array.isArray(where)) q.where = where as QueryInput["where"];
  else if (where && typeof where === "object") q.where = [where as NonNullable<QueryInput["where"]>[number]];
  else if (where !== undefined) throw new Error('where must be a list of {field, op, value}, e.g. [{"field":"act","op":"equals","value":2}].');
  const fields = input.fields;
  if (Array.isArray(fields)) q.fields = fields.map(String);
  else if (typeof fields === "string" && fields.trim()) q.fields = fields.split(",").map((f) => f.trim()).filter(Boolean);
  if (typeof input.sort === "string") q.sort = input.sort;
  if (typeof input.limit === "number") q.limit = input.limit;
  if (typeof input.count === "boolean") q.count = input.count;
  if (typeof input.group_by === "string") q.group_by = input.group_by;
  const route = input.route;
  if (route && typeof route === "object") q.route = { to: String((route as Record<string, unknown>).to ?? ""), ...(typeof (route as Record<string, unknown>).from === "string" ? { from: String((route as Record<string, unknown>).from) } : {}) };
  if (typeof input.near === "string") q.near = input.near;
  if (typeof input.tree === "string") q.tree = input.tree;
  return q;
}
