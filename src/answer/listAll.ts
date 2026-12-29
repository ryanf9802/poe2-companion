// "List them all" questions (decision 0031): a list the game data can enumerate is a document, not an answer. Detected in code, because the
// model otherwise searched the wiki, wrote a partial list from it and offered to make a checklist.
import { STAND_ALONE } from "./lookupKind";

/** Things the game data lists: bases of an item class, gems, uniques, passives, areas, runes... */
const THING =
  /\b(?:bases?|base types?|armou?rs?|body armou?rs?|helm(?:et)?s?|helmets?|gloves?|boots?|shields?|bucklers?|quivers?|foci|focus|weapons?|swords?|axes?|maces?|bows?|crossbows?|spears?|staves|staffs?|quarterstaves|wands?|sceptres?|daggers?|claws?|flails?|talismans?|rings?|amulets?|belts?|(?:support |skill |spirit )?gems?|supports?|uniques?|notables?|keystones?|passives?|ascendancies|areas?|zones?|waypoints?|bosses|runes?|soul cores?|augments?|omens?|essences?|currenc(?:y|ies))\b/i;
const ALL = /\b(?:all|every|each|entire|complete|full list|list of|the whole)\b/i;

/** The question asks for every one of a category, not for a pick, a count or a comparison. */
export function asksForAll(question: string): boolean {
  const q = question.replace(/\[item\d+:[^\]]*\]/gi, " ").replace(/\s+/g, " ").trim();
  if (!q || q.length > 400 || !THING.test(q)) return false;
  // "Is this the best of all" and "how many of all" are not list requests; "which is better" is a pick.
  if (/^(?:is|are|does|do|can|should|would|will)\b/i.test(q) && !/\blist\b/i.test(q)) return false;
  if (/\bhow many\b/i.test(q) && !/\blist\b/i.test(q)) return false;
  if (/\b(?:best|better|worse|should i|compare|vs\.?|versus)\b/i.test(q)) return false;
  if (ALL.test(q)) return true;
  // "what are the individual different X", "show me the X sets": a plural category asked for as a whole.
  return /\b(?:what are|which are|show me|list|give me) (?:the |all |every |each )?(?:individual |different |separate |distinct )*\w+/i.test(q) && /\b(?:individual|different|distinct|separate|kinds? of|types? of|sets? of|options)\b/i.test(q);
}

/** A query_game_data call that listed rows, with more rows matching than a short list: better as a document. */
export function bigListResult(lookup: { name: string; input: Record<string, unknown>; output: string; error?: string }, over = 25): boolean {
  if (lookup.name !== "query_game_data" || lookup.error || lookup.input.count || lookup.input.group_by || lookup.input.route || lookup.input.near || lookup.input.name) return false;
  const m = /: (\d+) rows(?:,| \(|$)/m.exec(lookup.output.split("\n")[0] ?? "");
  return !!m && Number(m[1]) > over;
}

export const LIST_NOTE = `The player asked for all of a category. Make a document of them with the document tool (fill builds every row from the game data: bases of an item class, or a game data table), then answer in one line with the count the tool gave and the [[doc:ID]] line. Don't list the rows, don't write a partial list, and don't offer to make a list: make it. Base items come only from the game data (never the wiki's items table), so the count agrees with the document.`;

/** Asked once, when an "all of them" answer came without a document. */
export const DOCUMENT_NUDGE = "You haven't made the document. The player asked for all of them: don't list them in your answer and don't offer a checklist. Call the document tool now (create, with fill from the game data; or update the existing document), then answer in one line with the count the tool gave and its [[doc:ID]] line." + STAND_ALONE;
