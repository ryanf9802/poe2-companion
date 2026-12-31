import { STAND_ALONE } from "./lookupKind";
// A check on the passive and atlas node names in an answer (decision 0022). A model that read a web guide or an old wiki page names nodes the
// current tree doesn't have ("Pathkeepers", "Reverse Transcription"). A name is flagged only when all three hold: the question is about a tree, the
// answer sets the name off as a node name (bold, or a list item that opens with it), no table has it, and a web or wiki result the model read has it.
// The last one keeps game terms and the model's own headings out of it. The loop then asks once more.

/** Words that make a phrase a heading or a general term, not a node name. */
const NOT_NAMES = /^(sources?|note|tip|summary|answer|total|route|path|points?|cost|first|next|then|step|steps|before|after|why|how|what|where|yes|no|none|main tree|subtrees?|atlas|passive tree)$/i;

/** Names set off in an answer: **bold** phrases, and the start of list items ("- Name: ..." or "1. Name - ..."). */
export function candidateNames(answer: string): string[] {
  const out = new Set<string>();
  for (const m of answer.matchAll(/\*\*([^*\n]{3,48}?)\*\*/g)) out.add(m[1]!.replace(/[:.,]+$/, "").trim());
  for (const m of answer.matchAll(/^\s*(?:[-*]|\d+[.)])\s+([A-Z][^:\n–—(]{2,40}?)\s*(?:[:–—(]|\s-\s)/gm)) out.add(m[1]!.replace(/\*+/g, "").trim());
  return [...out].filter((n) => /^[A-Z]/.test(n) && n.split(/\s+/).length <= 6 && !/\d/.test(n) && !NOT_NAMES.test(n));
}

const SMALL = new Set(["of", "the", "and", "to", "in", "a", "an", "for", "with", "on", "at", "from", "by"]);
const VERBS = /^(take|get|use|pick|grab|go|start|skip|avoid|allocate|choose|then|also|next|path|route)\b/i;

/** "Edict's Aftermath", "Light of the Draíocht": every word that isn't a small one starts with a capital. */
const titleCase = (n: string): boolean => n.split(/\s+/).every((w) => SMALL.has(w.toLowerCase()) || /^[A-Z\u00C0-\u00DE]/.test(w)) && !VERBS.test(n);

/**
 * The names the answer sets off that no table has, written like a node name, and that came from outside the game data: the name is in a wiki
 * page the model read, or the model searched the web and it is a name of two words or more (a web result's text isn't visible to the app, so that
 * is the best the app can tell). `known` says whether a name is in any table; `wikiText` is what the wiki lookups returned.
 */
export function unknownNodeNames(answer: string, known: (name: string) => boolean, wikiText: string[], webSearched: boolean): string[] {
  const pool = wikiText.join("\n").toLowerCase();
  return candidateNames(answer).filter((n) => !known(n) && titleCase(n) && (pool.includes(n.toLowerCase()) || (webSearched && n.split(/\s+/).length >= 2)));
}

export function nodeNamesNudge(names: string[]): string {
  return `These names aren't in the current tree: ${names.join(", ")}. A web page or wiki page may have given them, and the game data (the current tree) has no node with those names. Remove them from your answer, or say plainly that they are from an older version of the tree. Name current nodes from the game data instead. Keep the rest of the answer.${STAND_ALONE}`;
}
