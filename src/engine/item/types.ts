export type ModKind =
  | "explicit"
  | "implicit"
  | "rune"
  | "enchant"
  | "desecrated"
  | "fractured"
  | "crafted"
  | "unique";

export interface ParsedMod {
  /** The line as shown in game, without trailing annotations like "(implicit)". */
  text: string;
  /** Numbers in the line, in order. */
  values: number[];
  /** Roll range for each value, when the copy included it (Ctrl+Alt+C). */
  ranges: Array<[number, number] | null>;
  kind: ModKind;
  /** From the advanced copy header, when present. */
  affix?: "prefix" | "suffix";
  affixName?: string;
  tier?: number;
  tags?: string[];
  /** A hidden desecrated mod that hasn't been revealed yet. */
  unrevealed?: boolean;
  /** The line sits above the requirements or item level: a built-in property of the base (a charm's "+25% to Fire Resistance"), not a modifier. */
  property?: boolean;
  /** Other lines belonging to the same modifier (hybrid mods). */
  extraLines?: string[];
}

export interface Requirements {
  level?: number;
  str?: number;
  dex?: number;
  int?: number;
}

export interface ParsedItem {
  raw: string;
  itemClass: string;
  rarity: string;
  name?: string;
  baseType: string;
  /** True when the copy had advanced mod headers (Ctrl+Alt+C). */
  advanced: boolean;
  quality?: number;
  /** "Key: Value" lines from the properties block, values without "(augmented)". */
  properties: Record<string, string>;
  requirements: Requirements;
  itemLevel?: number;
  sockets?: string;
  mods: ParsedMod[];
  corrupted: boolean;
  /** A mirrored copy: like a corrupted item, normal currency can't change it. */
  mirrored?: boolean;
  unidentified: boolean;
  /** Lines the parser didn't recognise. Kept, never dropped. */
  unknownLines: string[];
}
