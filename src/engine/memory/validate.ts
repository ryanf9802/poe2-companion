import { normalizeItemText } from "../item/parse";

export const MAX_TEXT = 240;
export const MAX_QUOTE = 240;
export const MIN_QUOTE = 4;
export const MAX_RAW = 6000;
export const MAX_SUPPORTS = 12;
export const MAX_NAME = 80;

/** Text we keep as data: control characters and line breaks become spaces, runs of spaces collapse. */
export function cleanText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
}

/** Copied item or gem text: keeps its lines, drops other control characters. */
export function cleanRaw(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return normalizeItemText(raw).replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, "");
}

/** Whitespace, case and quote style don't matter when checking a quote against what the player wrote. */
export function normalizeForQuote(text: string): string {
  return text
    .replace(/[‘’‚‛′`]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Does this quote really occur in one of the player's own messages? Too short a quote never counts. */
export function quoteIsReal(quote: string, playerMessages: string[]): boolean {
  const q = normalizeForQuote(quote);
  if (q.length < MIN_QUOTE) return false;
  return playerMessages.some((m) => normalizeForQuote(m).includes(q));
}

/** Is `raw` one of the attached texts? Compared after the same cleaning item text always gets. */
export function isAttached(raw: string, attached: string[]): boolean {
  const key = (t: string) => normalizeItemText(t).replace(/\s+/g, " ");
  const target = key(raw);
  return target.length > 0 && attached.some((a) => key(a) === target);
}
