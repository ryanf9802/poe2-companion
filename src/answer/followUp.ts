import type { GameTables } from "../engine/data/tablesQuery";
import { tokenize, type WikiHit, type WikiSearch } from "../engine/wiki/search";

// The automatic search before each question uses the question's own words. A short follow-up ("what about a fourth slot?") has none
// worth searching for, so it was matched with random pages (#98). Here, in code and with no model call, the app decides whether a
// question leans on the conversation and, if so, adds the names from the earlier questions and the items, weighted below the question's own words.

const LEAD = /^\s*(?:and|but|so|then|also|ok|okay|what about|how about|what if|and what about|why|really|same|what else|anything else|if i|if we|how come)\b/i;
const REFERS = /\b(?:it|its|that|this|those|these|them|they|same|other|another|instead|again|either|both|first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|next|previous|above|former|latter)\b/i;

/**
 * Whether a question depends on what was said before it: it opens like a follow-up ("and", "what about"), points back with a pronoun,
 * ordinal or "other", or has too few words of its own to search with. A question that names its own subject never does.
 */
export function leansOnConversation(question: string, namesOwnSubject: boolean): boolean {
  if (namesOwnSubject) return false;
  if (LEAD.test(question) || REFERS.test(question)) return true;
  return new Set(tokenize(question)).size <= 3;
}

/** The share of a hit that must be matched before it is attached: a follow-up has less of its own to match, so it needs more. */
export const MIN_COVERAGE = 0.5;
export const MIN_COVERAGE_FOLLOW_UP = 0.75;

/**
 * Whether a section is relevant enough to attach: its page is named in the question (or by an extra term), or at least two content words
 * of the question are there and they cover enough of what was asked. "test" or "how much is this?" attach nothing.
 */
export function isRelevant(hit: Pick<WikiHit, "titled" | "coverage">, question: string, followUp: boolean): boolean {
  if (hit.titled) return true;
  return new Set(tokenize(question)).size >= 2 && hit.coverage >= (followUp ? MIN_COVERAGE_FOLLOW_UP : MIN_COVERAGE);
}

export interface FollowUpHints {
  followUp: boolean;
  /** Names from the earlier questions and the items: extra wiki search terms, weighted below the question's own words. */
  terms: string[];
  /** Earlier questions, for the game data names in them. */
  prior: string[];
}

const NONE: FollowUpHints = { followUp: false, terms: [], prior: [] };

export function followUpHints(o: { question: string; previous: string[]; tables?: GameTables; search?: WikiSearch; itemNames?: string[] }): FollowUpHints {
  if (!o.previous.length) return NONE;
  const ownSubject = (o.tables?.contextFor(o.question)?.entries.length ?? 0) > 0 || (o.search?.named(o.question).length ?? 0) > 0;
  if (!leansOnConversation(o.question, ownSubject)) return NONE;
  const prior = o.previous.slice(-2);
  const terms = [...(o.itemNames ?? [])];
  for (const q of prior) {
    for (const e of o.tables?.contextFor(q)?.entries.slice(0, 3) ?? []) terms.push(e.name);
    terms.push(...(o.search?.named(q).slice(0, 3) ?? []));
  }
  // Players say "slot" for what the game calls a socket.
  if (/\bslots?\b/i.test(o.question)) terms.push("socket");
  return { followUp: true, terms: [...new Set(terms)], prior };
}
