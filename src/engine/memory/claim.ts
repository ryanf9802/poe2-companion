import { normalizeForQuote } from "./validate";

/** A clause that says something is a question, hypothetical, a request or about the past. Unsure means no. */
const QUESTION_START =
  /^(?:and |but |so |also |ok |okay |hey |btw )*(?:is|are|am|was|were|do|does|did|can|could|should|would|will|shall|may|might|what|what's|whats|which|how|why|where|who|whose|when|whether|any|anyone|find|show|tell|compare|rate|check|suggest|recommend|help|give|look|search|price|upgrade|improve|replace|craft|buy|sell)\b/;
const NOT_A_CLAIM =
  /\?|n't\b|\b(?:not|no longer|never|cannot|stopped|sold|sell|selling|dropped|dropping|trashed|vendored|gave away|got rid|replaced|unequipped|took off|removed|anymore|any more|used to|was|were|if|whether|maybe|might|would|could|should|better|worse|worth|than|upgrade|price|do you think|tell me|let me know|wondering|curious)\b|n't\b/;
/** Another person's setup ("my friend's monk uses ...", "he plays ..."): never the player's own. */
const SOMEONE_ELSE = /\bmy (?:friends?|brother|sister|mate|buddy|cousin|guildmate|partner|wife|husband|son|dad|mum|mom)\b|\b(?:friend|brother|sister|mate|buddy)'s\b|\b(?:he|she|they) (?:plays?|uses?|runs?|wears?|has|have)\b/;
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
  if (!c || QUESTION_START.test(c) || NOT_A_CLAIM.test(c) || SOMEONE_ELSE.test(c)) return false;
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

// ---- facts about the build, told in passing (decision 0028) ----

/** Hypotheticals, other people and doubt: what the player says there isn't about their own setup. */
const NOT_A_FACT =
  /\?|\b(?:if i|if i were|what if|suppose|imagine|pretend|would i|could i|should i|can i|do i|am i|is it worth|thinking (?:of|about)|considering|wondering|curious|want to try|might|maybe|my (?:friend|friends|brother|sister|mate|buddy|cousin|guildmate|partner|wife|husband|son|dad)|(?:he|she|they|people|everyone|streamers?|guides?|the wiki|wiki|someone|somebody|others|most players) (?:plays?|uses?|runs?|says?|said|recommends?|is|are|has|have)|used to|not|never|no longer|stopped|n't)\b|n't\b/;
/** First-person statements, or the noun phrases a player uses to describe a build. */
const FIRST_PERSON =
  /\b(?:i(?:'m| am| was going to)|im\b|i(?:'ve| have)|i (?:also |currently |now |still |just |always |mostly )*(?:play|use|run|took|take|prefer|main|chose|picked|went|like|want|need|wear|wield|equip|socket|slot|allocate|allocated|socketed|swapped|switched|put|am|have|got|speak)|my (?:build|main|class|ascendancy|character|char|setup|gear|skill|skills|weapon|weapons|tree|league|budget|goal|goals|playstyle|defen[cs]es?|offhand|helmet|boots|gloves|amulet|rings?|belt|body armou?r)\b|on (?:hardcore|hc|ssf|solo|softcore|standard)|on weapon set|weapon set (?:1|2|one|two)\b)/;
const BUILD_WORDS =
  /\b(?:warrior|mercenary|ranger|huntress|witch|sorceress|monk|druid|duelist|titan|warbringer|smith of kitava|witchhunter|gemling legionnaire|tactician|deadeye|pathfinder|amazon|ritualist|infernalist|blood mage|lich|stormweaver|chronomancer|disciple of varunastra|invoker|acolyte of chayula|shaman|oracle|armou?r\/evasion|weapon set|bleed|ignite|poison)\b/;

/** Parentheses are asides ("(that I don't care about)"): they don't change what the rest of the clause says. */
const withoutAsides = (c: string): string => c.replace(/\([^)]*\)/g, " ");

/**
 * Does one clause state a fact about the player's own build, habits or goals? Generous about wording, strict about questions, hypotheticals,
 * doubt and other people ("my friend plays Monk", "if I were a monk", "is bleed duelist good?"). Pure; refuses when unsure.
 */
export function statesOwnFact(clause: string): boolean {
  const c = normalizeForQuote(withoutAsides(clause));
  if (!c || QUESTION_START.test(c) || NOT_A_FACT.test(c)) return false;
  return FIRST_PERSON.test(c) || BUILD_WORDS.test(c);
}

/** Does the quote, in its clause, state such a fact? */
export function quoteStatesFact(quote: string, playerMessages: string[]): boolean {
  // A quote that spans several clauses ("I'm on hardcore SSF, how do I deal with ...?") says what its clauses say: one of them stating a fact is enough,
  // and a question or a hypothetical in another clause doesn't cancel it. Each clause is still judged on its own, so a message of only questions and
  // hypotheticals never passes.
  const q = normalizeForQuote(quote);
  const parts = q.split(/(?<=[.!?;,])\s*/).map((p) => p.trim()).filter((p) => p.length >= 3);
  return playerMessages.some((m) => {
    if (!normalizeForQuote(m).includes(q)) return false;
    return (parts.length ? parts : [q]).some((part) => {
      const clauses = clausesAround(part, m);
      return (clauses.length ? clauses : [part]).some(statesOwnFact);
    });
  });
}

export const NOT_A_FACT_REASON =
  "The player's words there aren't a plain statement about their own build or habits (they read as a question, a hypothetical, doubt or about someone else). Save only what the player says they do, play or want.";

export const NOT_A_CLAIM_REASON =
  "The player's words there aren't a clear statement that this is what they use (it reads as a question, a request, a negation or about the past). Ask the player whether they are wearing or using it, and save it only when they say so.";
