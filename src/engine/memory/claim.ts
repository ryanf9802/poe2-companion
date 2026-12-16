import { normalizeForQuote } from "./validate";

/** A clause that says something is a question, hypothetical, a request or about the past. Unsure means no. */
const QUESTION_START =
  /^(?:and |but |so |also |ok |okay |hey |btw )*(?:is|are|am|was|were|do|does|did|can|could|should|would|will|shall|may|might|what|what's|whats|which|how|why|where|who|whose|when|whether|any|anyone|find|show|tell|compare|rate|check|suggest|recommend|help|give|look|search|price|upgrade|improve|replace|craft|buy|sell)\b/;
const NOT_A_CLAIM =
  /\?|n't\b|\b(?:not|no longer|never|cannot|stopped|sold|sell|selling|dropped|dropping|trashed|vendored|gave away|got rid|replaced|unequipped|took off|removed|anymore|any more|used to|was|were|if|whether|maybe|might|would|could|should|better|worse|worth|than|upgrade|price|do you think|tell me|let me know|wondering|curious)\b|n't\b/;
const CLAIM = [
  /\b(?:i am|i'm|im|i)\s+(?:currently |now |still |just |also |always )*(?:wearing|using|running|wielding|equipped|equipping|slotted|socketed)\b/,
  /\bi\s+(?:currently |now |still |just |also |always )*(?:wear|use|run|wield|equip|play|main|slot|socket)\b/,
  /\b(?:equipped|switched to|swapped to|swapped in|put on|slotted in|socketed)\b/,
  /\b(?:this|these|that|it|they) (?:is|are) (?:my|the one i)\b/,
  /\bhere(?:'s| is| are) my\b/,
  /\b(?:remember|save|note) (?:this|these|that|it|them)\b/,
  /\bmy\b/,
];

/** Does one clause read as the player stating (or asking to remember) their own setup? Pure; refuses when unsure. */
export function claimsOwnSetup(clause: string): boolean {
  const c = normalizeForQuote(clause);
  if (!c || QUESTION_START.test(c) || NOT_A_CLAIM.test(c)) return false;
  return CLAIM.some((re) => re.test(c));
}

/**
 * The clauses of the player's messages that contain the quote, each widened to its surrounding clause (up to the
 * nearest . ! ? ; , or line break either side), so quoting a fragment of a question still judges the question.
 */
export function clausesAround(quote: string, message: string): string[] {
  const q = normalizeForQuote(quote);
  const out: string[] = [];
  for (const line of message.split(/\r?\n/)) {
    const text = normalizeForQuote(line);
    for (let at = text.indexOf(q); q && at >= 0; at = text.indexOf(q, at + 1)) {
      let start = at;
      while (start > 0 && !/[.!?;,]/.test(text[start - 1]!)) start -= 1;
      let end = at + q.length;
      while (end < text.length && !/[.!?;,]/.test(text[end - 1]!)) end += 1;
      out.push(text.slice(start, end));
    }
  }
  return out;
}

/** Does the quote, in its clause, claim the item or skill as the player's own setup (or ask to remember it)? */
export function quoteClaimsSetup(quote: string, playerMessages: string[]): boolean {
  return playerMessages.some((m) => clausesAround(quote, m).some(claimsOwnSetup));
}

export const NOT_A_CLAIM_REASON =
  "The player's words there aren't a clear statement that this is what they use (it reads as a question, a request, a negation or about the past). Ask the player whether they are wearing or using it, and save it only when they say so.";
