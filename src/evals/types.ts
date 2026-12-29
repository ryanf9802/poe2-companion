import type { RecordedTrade } from "../engine/trade/recorded";

export const CATEGORIES = ["item", "mechanics", "build", "currency", "data", "meta"] as const;
export type Category = (typeof CATEGORIES)[number];

/** Every check can say why it isn't trustworthy yet. A check with `unverified` runs and is shown, but doesn't count in the score. */
interface Base {
  /** Shown in the report instead of the generated description. */
  label?: string;
  unverified?: string;
}

export type CheckSpec = Base &
  (
    | { type: "contains"; text?: string; any?: string[]; all?: string[] }
    | { type: "notContains"; any: string[] }
    /** `orComponent`: a component of that name in the answer counts too (it shows the numbers the pattern looks for). */
    | { type: "matches"; pattern: string; flags?: string; orComponent?: "item" | "compare" }
    | { type: "notMatches"; pattern: string; flags?: string }
    /** The first line (the verdict) starts with one of these words, ignoring bold and punctuation. */
    | { type: "verdict"; startsWith: string[] }
    | { type: "boldVerdict" }
    /** Some number in the answer is in the range. */
    | { type: "numberInRange"; min: number; max: number }
    /**
     * A number matching a value the engine computes at run time ("dps", "bestUpgrade", "compare:DPS:pct", "tier:Physical",
     * "rate:Divine Orb:Exalted Orb:3", "gamedata:count:areas:waypoint=true,act<=6", "gamedata:field:skills:Spark:manaCost20").
     * A value may end in "+N" to add N ("rate:Divine Orb:Exalted Orb:3+200"), and several values separated by "|" are alternatives:
     * the answer matches if any of them does (a count that is fairly 96 or 101, depending on whether side areas are counted).
     * `tolerance` is in the value's own units, `tolerancePct` a share of it (for live rates that differ slightly by path).
     */
    | { type: "engineValue"; value: string; tolerance?: number; tolerancePct?: number; abs?: boolean; pattern?: string }
    /** The answer contains a text the engine gives at run time ("wikiVersion", "gameVersion"). */
    | { type: "engineText"; value: string }
    /** The verdict agrees with the sign of an engine number ("compare:DPS:diff"): better or worse. */
    | { type: "verdictDirection"; value: string }
    | { type: "toolUsed"; any: string[] }
    | { type: "toolNotUsed"; any: string[] }
    | { type: "maxLookups"; n: number }
    /** The answer names at least one notable passive whose `access` isn't this (so an answer that names only the passives of one access fails). */
    | { type: "notablesBeyond"; access: string }
    /**
     * The answer names at least `min` of the passives the app's shortlist offers for this case's build (decision 0032), counted in code from the
     * game data. With `focus`, the shortlist is the one for that focus ("damage", "defence" or a mechanic).
     */
    | { type: "passivesFromShortlist"; min: number; focus?: string; limit?: number }
    /** The answer names none of the passives the build rules out (a node for another weapon, a spell node on an attack build, evasion with Iron Reflexes). */
    | { type: "noRuledOutPassives" }
    /** The model's own web search ran at least `min` times (default 1). Only meaningful in cases that offer it. */
    | { type: "webSearchUsed"; min?: number }
    | { type: "webSearchNotUsed" }
    | { type: "maxSearches"; n: number }
    /** At least n sources link to web pages that were really in the search results. */
    | { type: "minWebSources"; n: number }
    /** No cited web page is older than the current major patch (by the age the search reports). Pages with no age pass, and are noted. */
    | { type: "noStaleSources" }
    | { type: "component"; name: "item" | "compare" | "market" | "doc" }
    /**
     * The document the answer placed (decision 0031), as the thread holds it after the answer: its kind, its row count, rows whose main text
     * matches each pattern in `has` (and none matching `notHas`), how many rows are ticked, whether it has formulas that all compute, a number
     * somewhere in it, and Copy buttons.
     */
    | { type: "document"; kind?: "list" | "sheet"; minRows?: number; maxRows?: number; has?: string[]; notHas?: string[]; ticked?: number; formula?: boolean; noErrors?: boolean; number?: number; copy?: boolean; grouped?: boolean; firstGroups?: string[]; documents?: number }
    /**
     * The Market card the answer placed (decision 0025): for this slot, with a row matching each pattern in `stats`
     * (case-insensitive, against the row's text), none matching `notStats`, and the max price the player gave.
     */
    | { type: "marketCard"; slot?: string; stats?: string[]; notStats?: string[]; maxPrice?: string; noMaxPrice?: boolean; minRows?: number; searchName?: string }
    | { type: "noComponent" }
    /**
     * Memory (decision 0030), looked at after the answer. An id is `section:key` ("equipment:helmet", "skills:sword slash@1", "build:archetype").
     * memoryHas: each is saved (with `value` in its text, when given). memoryLacks: none is. memoryUnchanged: the answer saved and forgot nothing.
     * memoryLine: the line under the answer (what the app says it saved) contains the text.
     */
    | { type: "memoryHas"; ids: string[]; value?: string }
    /** At least one of the ids is saved (with one of the `value` alternatives, separated by |, in its text or a skill's supports): a model may file a fact under a neighbouring place. */
    | { type: "memoryHasAny"; ids: string[]; value?: string }
    | { type: "memoryLacks"; ids: string[] }
    | { type: "memoryUnchanged" }
    | { type: "memoryLine"; text: string }
    | { type: "maxWords"; n: number }
    /** The sources line names at least one of these pages (or tables, "Data: areas"). */
    | { type: "sourceNamed"; any: string[] }
    /** Every source named was read: in the first search, a lookup's input or output, or the data used. */
    | { type: "noInventedSources" }
    /** Graded by a model against a short rubric. Reported apart from code checks. */
    | { type: "judge"; rubric: string }
  );

export type CheckType = CheckSpec["type"];

/** One remembered entry a case starts with. An equipment or skill entry may name an item (same formats as the case's "item"). */
export interface MemorySeed {
  section: "preferences" | "build" | "equipment" | "skills" | "passives" | "goals";
  key?: string;
  slot?: string;
  item?: string;
  name?: string;
  weaponSet?: 1 | 2;
  supports?: string[];
  value?: string;
  hoursAgo?: number;
  daysAgo?: number;
  /** The character's level when it was learned (default: the case's character's level). */
  level?: number;
}

/** A document a case starts with: the input of the tool's create action, and the rows (by main text) the player has ticked. */
export interface DocSeed {
  title: string;
  kind?: "list" | "sheet";
  fill?: Record<string, unknown>;
  columns?: unknown[];
  rows?: Array<Record<string, unknown>>;
  check?: string | false;
  copy_column?: string;
  ticked?: string[];
}

export interface EvalCase {
  id: string;
  category: Category;
  question: string;
  /** Where the question comes from. */
  source: string;
  /** Item text in the game's copy format, or "fixture:NAME" for a sample from src/engine/item/fixtures.ts. */
  item?: string;
  /**
   * Several items in one question, in the same formats as "item". The question writes them as {1}, {2}... (their position here), which the runner
   * turns into [item1: Name] as the app would send them; a question with no {n} is about the latest items. Takes the place of "item".
   */
  items?: string[];
  /**
   * What the app remembers about the player before the question (decision 0030), and whether the case offers the remember and forget tools
   * (and the app's own saving of "this is my gear"). Entries are saved through the engine as the app would have saved them, at the clock minus their age.
   */
  memory?: { entries?: MemorySeed[]; tools?: boolean };
  /**
   * The player's item filter (decision 0033): the name of a fixture game settings folder from src/engine/filter/fixtures.ts ("online", "local",
   * "none", "missing"). The case then offers the item_filter tool, which reads a throwaway copy of that folder. The area level is `area.level`.
   */
  filters?: string;
  /** The case's clock (ISO date and time). Without it the run's clock; ages in `memory` count back from it. */
  now?: string;
  /** The player's one-line build, held in memory as the app holds it (decision 0030): their own words, as the Build "archetype" entry. */
  build?: string;
  /** Documents the conversation already holds (decision 0031), for a follow-up: built by the document tool's own code, then `ticked` rows ticked. */
  documents?: DocSeed[];
  /** The character the game log gave. */
  character?: { name: string; className: string; ascendancy?: string; level: number };
  /** Where the player is (decision 0023): the area the log gave, and the areas before it, most recent first. The runner builds the line the app would send. */
  area?: { id: string; level: number; name?: string; minutesAgo?: number; before?: { id: string; name?: string }[]; deaths?: number };
  /**
   * Earlier turns of the conversation, oldest first. The question is a follow-up to them. A turn's "item" (same formats as "item") is the item
   * it was about when that isn't the case's own item: the player hovered another one mid-conversation. Without one, a turn is about the item
   * of the turn before it, the first about the case's item.
   */
  history?: { q: string; a: string; item?: string; items?: string[] }[];
  /** Offer the web search in this case. Default: meta cases do, the rest don't (so their lookups can be recorded and replayed). */
  web?: boolean;
  /** One correct and one plausible wrong answer, as test data: the unit tests check that the case's checks tell them apart. */
  examples?: { correct: string; wrong: string };
  /** Listings recorded earlier (decision 0027): the price check then has a trade estimate, with no request to the trade site. */
  trade?: RecordedTrade;
  /** The game version the player runs, when it isn't the data's: "1.0.0b", a hotfix the patch notes don't cover yet. */
  playerVersion?: string;
  /** The game data version the case was written for (a prefix, like "1.0"). Cases for another version are skipped. */
  gameVersion: string;
  checks: CheckSpec[];
  /** Why the case is here, and where its expected facts come from. */
  notes?: string;
}

export interface CheckOutcome {
  label: string;
  /** null: not run (a judge check without a judge). */
  ok: boolean | null;
  detail?: string;
  /** Counts in the pass rate. False for unverified checks, judge checks and checks that didn't run. */
  scored: boolean;
  kind: "code" | "judge";
  /** About how the answer is written (its length), not whether it is right. Never scored; reported as "kept short". */
  style?: boolean;
  unverified?: string;
}
