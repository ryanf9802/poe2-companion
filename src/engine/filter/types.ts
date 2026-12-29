// Item filters (decision 0033): what the app reads of the player's filter and how it says what a filter does to one item.

export type BlockKind = "Show" | "Hide" | "Minimal";
export type Visibility = "show" | "hide" | "minimal";

/** `=` is "equal" (for text, a part of the name), `==` is an exact match. `!` and `!=` are the same: not equal. */
export type Operator = "=" | "==" | "!=" | "<" | "<=" | ">" | ">=";

export interface Condition {
  /** As written, e.g. "BaseType". */
  name: string;
  op: Operator;
  /** Values without quotes. */
  values: string[];
  line: number;
  /** The line as written, without its trailing comment. */
  raw: string;
}

export interface Block {
  kind: BlockKind;
  /** 1-based line of the Show, Hide or Minimal line. */
  line: number;
  /** The nearest section title above it in the file ("Normal, Magic, Rare Hiding Rules"), when the file has them. */
  section?: string;
  /** The comment after the keyword ("$type->gold $tier->any"): the filter author's own tag for the block. */
  tag?: string;
  conditions: Condition[];
  /** Action lines as written (SetFontSize 40, PlayEffect Red...), except Continue. */
  actions: string[];
  continues: boolean;
  /** An Import the app couldn't read: the lines it would have added are unknown, and so is this block's effect. */
  unreadable?: string;
}

export interface ParsedFilter {
  blocks: Block[];
  /** Imports found, by the name written in the filter, and whether the app could read them. */
  imports: Array<{ name: string; line: number; optional: boolean; read: boolean }>;
}

export interface Strictness {
  /** As the filter says it ("2-SEMI-STRICT"). */
  raw: string;
  level?: number;
  label?: string;
}

export type ActiveStatus = "ok" | "no-folder" | "no-config" | "none-selected" | "file-missing" | "unreadable";

/** What the game's config and the filter's header say about the filter the player has selected. */
export interface ActiveFilter {
  status: ActiveStatus;
  folder?: string;
  /** The config's `item_filter` value. */
  selected?: string;
  /** The config's `item_filter_loaded_successfully` value. */
  loaded?: string;
  /** The game loaded the filter that is selected. False when the two values differ or the second is empty. */
  loadedOk?: boolean;
  /** The file read, relative to the folder. */
  file?: string;
  name?: string;
  source?: "online" | "local";
  strictness?: Strictness;
  style?: string;
  author?: string;
  /** "#version:" of an online filter (the game version it is for) or "# VERSION:" of the file. */
  version?: string;
  /** "#filterVersion:" of an online filter. */
  filterVersion?: string;
  /** "#lastUpdate:" of an online filter, as written. */
  updated?: string;
  /** "#filterType:" of an online filter (Normal or Ruthless). */
  filterType?: string;
  notes: string[];
}

export interface FilterItem {
  item: import("../item/types").ParsedItem;
  /** The base the game data resolved (a magic item's name has affixes in it), when it did. */
  base?: { name: string; dropLevel?: number; props?: { armour?: number; evasion?: number; energyShield?: number } };
}

export interface EvalContext {
  /** The area level of where the item dropped, when known (the game log has it; the copied item doesn't). */
  areaLevel?: number;
}

export interface BlockRef {
  kind: BlockKind;
  line: number;
  section?: string;
  tag?: string;
  conditions: string[];
  actions: string[];
}

export interface Candidate {
  block: BlockRef;
  /** Why this block can't be settled: each condition the app can't read from a copied item, with the reason. */
  unknown: string[];
  outcome: Visibility | "unknown";
}

export interface Evaluation {
  /** What the filter does to the item. "unknown" when the possible matches disagree. */
  outcome: Visibility | "unknown";
  /** One path through the filter, with nothing on it left open. */
  certain: boolean;
  /** The block that decides it, when there is one. */
  decidedBy?: BlockRef;
  /** No block matched: the game then shows the item as it comes. */
  defaulted: boolean;
  /** Continue blocks that matched on the way (they style the item, and a later block decides). */
  alsoMatched: BlockRef[];
  /** Blocks that may match but can't be settled from a copy. When `certain` is false these decide the answer. */
  candidates: Candidate[];
  /** Blocks that may apply only as styling (a Continue) on a path the answer doesn't depend on. */
  stylingOnly: Candidate[];
}
