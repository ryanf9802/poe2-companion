import { asksAboutAtlasTree, asksAboutPassiveTree } from "../engine/data/trees";
import type { Turn } from "./prompt";

// Questions where the model must look something up before it answers (decision 0022, amended for #88). Small models skip the
// lookup and describe the game from memory; for these two kinds that is how invented screen locations happen, so the app
// detects them in code, tells the model, and the loop asks again if it answers without having looked anything up.

/** Words that make "where do I find X" a question about the world, not the interface. */
const WORLD = /\b(waypoints?|boss(?:es)?|vendors?|npcs?|towns?|hideouts?|stash(?:es)?|portals?|quests?|acts?\s*\d|farm(?:ing)?|dropped?|drops?|spawns?|zones?|areas?|maps?|league|atlas|shops?|merchants?|trade|price|currency|craft(?:ing)?|unique|rune|essence|ritual|breach|abyss|delirium|expedition)\b/i;
/** Parts of the interface. */
const UI_NOUN = /\b(panel|tab|menu|screen|window|button|tooltip|interface|ui|hud|character sheet|stats? (?:page|sheet|panel)|inventory screen|setting|settings|option|options|toggle|hotkey|keybind|icon|bar|overlay)\b/i;

/** "Where do I see my stun threshold", "which tab shows X", "how do I open the X panel": about the interface, not the world. */
export function isScreenLocationQuestion(question: string): boolean {
  const q = question.toLowerCase().replace(/\s+/g, " ").trim();
  if (!q) return false;
  if (/\bwhich (?:button|tab|menu|screen|panel|window|key|hotkey|setting|option|icon|section)\b/.test(q)) return true;
  if (/\bhow (?:do|can|would|should) i (?:open|bring up|pull up|access|toggle|turn on|turn off|enable|disable)\b.*\b(?:panel|tab|menu|screen|window|sheet|page|setting|settings|option|interface|ui)\b/.test(q)) return true;
  const where = /\bwhere\b(?:'s| is| are| do| can| would| should| could| to| does| did|\s+(?:i|you|we|it|my|the|a))/.test(q);
  if (!where) return false;
  // "where do I see/check/view ...": looking at a number or a state on screen.
  if (/\bwhere (?:do|can|would|should|could|to|does|did)?\s*(?:i|you|we)?\s*(?:go to |have to |need to |)(?:see|view|check|read|look at|look up|tell|find out|monitor|track)\b/.test(q) && !WORLD.test(q)) return true;
  if (/\bwhere (?:is|are|does|do|can|would|will|should)\b.*\b(?:shown|displayed|listed|visible|show up|appear)\b/.test(q) && !WORLD.test(q)) return true;
  // An interface noun with "where", or "where do I find my ...".
  if (UI_NOUN.test(q) && /\bwhere\b/.test(q) && !/\b(?:waypoint|boss|vendor)\b/.test(q)) return true;
  if (/\bwhere (?:do|can|would|should) (?:i|you) (?:find|get|locate) (?:my|the) /.test(q) && !WORLD.test(q)) return /\bmy (?:current |total |actual )?(?:stats?|attributes?|resistances?|stun|threshold|spirit|life|mana|energy shield|armou?r|evasion|block|dps|damage|crit|level|exp|experience|gems?|skills?|passives?|points)\b/.test(q);
  return false;
}

const PUSHBACK: RegExp[] = [
  /\bi (?:do not|don't|dont|can't|cant|cannot|can not|couldn't|could not|still can't|still don't) (?:see|find|get|have) (?:it|that|this|them|one|any|the|a|an|such|anything)\b/,
  /\b(?:it|that|this|they)(?:'s| is| isn't| is not|'re| are| aren't| are not) not (?:there|here|showing|shown|visible|in the game|a thing|right|correct|true|how it works)\b/,
  /\b(?:it|that|this|there)(?: isn't| is not| doesn't| does not| doesn't exist| is no)(?: there| here| exist| show| appear| work)\b/,
  /\b(?:that'?s|that is|this is|you'?re|you are|thats|youre) (?:wrong|incorrect|not right|not correct|not true|false|mistaken|making (?:it|that|this) up|lying|hallucinating)\b/,
  /\bare you (?:sure|certain)\b/,
  /\b(?:is|was) that (?:right|correct|true|accurate|really)\b/,
  /\b(?:you sure|really\?|no it'?s not|no it isn'?t|nope)\b/,
  /\bdoesn'?t (?:work|exist|look right|seem right|match)\b/,
  /\bthere(?:'s| is) no (?:such|button|tab|menu|option|panel|setting)\b/,
  /\bnot what i (?:see|get|have)\b/,
  /\bthat'?s not (?:there|what|how|true|right)\b/,
  /\bno such (?:thing|option|tab|button|menu)\b/,
];

/** A reply that doubts or denies the last answer ("I don't see it", "that's wrong", "are you sure"). Only with an earlier answer to doubt. */
export function isPushback(question: string, history: readonly Pick<Turn, "role">[]): boolean {
  if (!history.some((t) => t.role === "assistant")) return false;
  const q = question.toLowerCase().replace(/\s+/g, " ").trim();
  if (!q || q.length > 220) return false;
  if (/^(?:what|why|how|which|who)(?:'s| is| are| do| does| did| can| should)? (?:is |are )?wrong with\b/.test(q)) return false;
  return PUSHBACK.some((re) => re.test(q));
}

/** An answer that says it couldn't find or confirm something. */
export const COULDNT_CONFIRM = /\b(?:couldn'?t|could not|can'?t|cannot|can not|unable to|not able to|didn'?t|did not|don'?t|do not|no source|no page|nothing)\b[^.\n]{0,80}\b(?:confirm|find|verify|locate|say|know|show|list|state|mention)|\b(?:isn'?t|not|un)\s?(?:confirmed|documented|verified)\b/i;

export const BUILD_SEARCH_NUDGE =
  'Before saying that, search the player\'s build: call build with section "search" and the word you couldn\'t settle as filter. Then answer the question again from what it finds, without mentioning this note.';

export const UNCHECKED_NUDGE =
  "You said you hadn't checked something. Check it now with your tools: the build tool for anything about the player's build (the whole section, such as every jewel or all passives), the game data or wiki for anything else. Then answer the question again, without mentioning this note.";

/** An answer disowning knowledge of something: searched for in the player's build before it is allowed to stand. */
const CANT_SEE = /\bcan(?:'?t|not)\s+see\b|\bdisregard\b/i;
/** An answer admitting it left something unread, or judging from a part of it. */
const UNCHECKED = /\b(?:didn['’]?t|did not|haven['’]?t|have not)\s+(?:\w+\s+)?(?:check|look(?:ed)?\s+(?:at|into|up|through)|look|review|see)(?:ed|n)?\b|\brests\s+on\s+(?:this|that)\s+one\b|\b(?:I(?:'ve)?\s+)?only\s+(?:looked\s+at|checked|reviewed)\b/i;

/** The sections of the build a disclaimer names, each with whether a lookup of it covers the whole of what is named. */
const NAMED: Array<{ names: RegExp; covers: (section: string, filter: string) => boolean }> = [
  { names: /\bjewels?\b/i, covers: (s, f) => s === "items" && (!f || /jewel/i.test(f)) },
  { names: /\b(?:tree|passives?|notables?|keystones?|ascendancy)\b/i, covers: (s, f) => s === "passives" && !f },
  { names: /\b(?:gear|items?|weapons?|rings?|amulet|helmet|gloves|boots|belt|armour)\b/i, covers: (s) => s === "items" },
  { names: /\b(?:skills?|supports?|gems?)\b/i, covers: (s) => s === "skills" },
  { names: /\bconfig\b/i, covers: (s) => s === "config" },
];

/**
 * What to send back to the model when its answer disowns something it could have looked up, or undefined when the answer stands.
 * `personal`: the question is about the player's own build.
 */
export function buildNudge(answer: string, lookups: ReadonlyArray<{ name: string; input: Record<string, unknown> }>, personal: boolean): string | undefined {
  const ran = lookups.filter((l) => l.name === "build").map((l) => ({ section: String(l.input.section), filter: typeof l.input.filter === "string" ? l.input.filter.trim() : "" }));
  // The sentences that admit it: what else the answer talks about says nothing of what was left unread.
  const unchecked = answer.split(/(?<=[.!?])\s+|\n+/).filter((line) => UNCHECKED.test(line));
  if (unchecked.length) {
    const named = NAMED.filter((n) => unchecked.some((line) => n.names.test(line)));
    return !named.length || named.some((n) => !ran.some((l) => n.covers(l.section, l.filter))) ? UNCHECKED_NUDGE : undefined;
  }
  return personal && (COULDNT_CONFIRM.test(answer) || CANT_SEE.test(answer)) && !ran.some((l) => l.section === "search") ? BUILD_SEARCH_NUDGE : undefined;
}

/** True when an earlier question of the thread asked where something is shown on screen: a pushback is then about that. */
export function threadIsAboutScreen(history: readonly Pick<Turn, "role" | "content">[]): boolean {
  return history.some((t) => t.role === "user" && isScreenLocationQuestion(t.content));
}

const INSTIL_WORD = /\b(?:instil|instill|instilled|instilling|instils|instills|anoint\w*)\b/i;
const RECOMMEND = /\b(?:best|better|good|great|recommend\w*|should i|which|what (?:notable|passive)s?|suggest\w*|worth|pick|choose|right for|ideal|optimal|top)\b/i;
const INFORMATION = /\b(?:how many|how does|how do (?:i|you|they)? ?\w* ?work|what is|what are|what does|how much)\b/i;

/** "Which notable should I instil", "best notable to anoint for my build": a recommendation, not a count or "how does it work". */
export function isInstilRecommendation(question: string): boolean {
  const q = question.toLowerCase();
  if (!INSTIL_WORD.test(q) || !RECOMMEND.test(q)) return false;
  return !INFORMATION.test(q) || /\b(?:best|recommend\w*|should i|suggest\w*)\b/.test(q);
}

/**
 * True when the passives queries made so far looked only at the notables that exist nowhere but through instilling (`access` equal
 * to "off the tree"): ordinary tree notables can be instilled too, so a recommendation has to consider them as well. False when
 * there were no passives queries or any of them wasn't limited to those.
 */
export function onlyOffTreeLooked(lookups: ReadonlyArray<{ name: string; input: Record<string, unknown> }>): boolean {
  const passives = lookups.filter((l) => l.name === "query_game_data" && String(l.input.table ?? "").toLowerCase() === "passives" && !(typeof l.input.name === "string" && l.input.name.trim()));
  if (!passives.length) return false;
  return passives.every((l) => {
    const where = Array.isArray(l.input.where) ? l.input.where : l.input.where && typeof l.input.where === "object" ? [l.input.where] : [];
    return (where as Array<Record<string, unknown>>).some((c) => String(c.field ?? "").toLowerCase() === "access" && /^off[ -]?(the )?tree$/i.test(String(c.value ?? "").trim()));
  });
}

/** Asked once, when a recommendation about instilling was made from the 17 instil-exclusive notables alone. */
export const ORDINARY_NOTABLES_NUDGE = "You only looked at the notables that exist nowhere but through instilling (access \"off the tree\"). Ordinary passive-tree notables can be instilled too, so they are candidates as well. Before you answer, search the ordinary notables that fit the player's build (passives with access normal, filtered on what their build wants), then compare both groups in your answer.";

/** A price the player says they see in the game's Market, after the app priced an item: what they see wins over the app's estimate (decision 0027). */
const PRICE = String.raw`\d+(?:[.,]\d+)?\s*(?:x\s*)?(?:ex(?:alt(?:ed)?s?)?|div(?:ine)?s?|chaos|c\b|regals?|alch(?:emy|s)?|aug(?:mentation|s)?|trans(?:mute|mutation|s)?|orbs?)\b`;
const SEE_PRICE = [
  new RegExp(String.raw`\b(?:i|we)(?:'m| am| can| just)? (?:see|seeing|saw|find|found|get|getting|noticed?)\b[^.?!]{0,100}\b${PRICE}`),
  new RegExp(String.raw`\b(?:similar|same|others?|ones|they|those|these|listed|listings?|selling|sell|sold|cost|costs|go(?:ing)? for|asking)\b[^.?!]{0,80}\b(?:for|at|around|about|under|only|from)\s+(?:like |just )?(?:around |about |roughly )?${PRICE}`),
];
const PRICE_WORDS = /\b(?:list it for|worth|asking|only \d+ like it|listed from|exalted|divine|regal|chaos|vaal)\b/i;

/** "I see a bunch similar in game for around 1 chaos": the player reports a price they see, after an answer that priced something. */
export function isReportedPrice(question: string, history: readonly (Pick<Turn, "role"> & { content?: string })[]): boolean {
  if (!history.some((t) => t.role === "assistant" && PRICE_WORDS.test(t.content ?? ""))) return false;
  const q = question.toLowerCase().replace(/\s+/g, " ").trim();
  if (!q || q.length > 220 || /\?\s*$/.test(q) && /^(?:what|how much|which|why)\b/.test(q)) return false;
  return SEE_PRICE.some((re) => re.test(q));
}

export type LookupKind = "screen" | "pushback" | "price" | "tree" | "place";

export function lookupKindOf(question: string, history: readonly (Pick<Turn, "role"> & { content?: string })[]): LookupKind | undefined {
  // A price the player sees beats the estimate: no lookup, and no defending it.
  if (isReportedPrice(question, history)) return "price";
  // A pushback about a screen location is both; the note for it covers screens too.
  if (isPushback(question, history)) return "pushback";
  if (isScreenLocationQuestion(question)) return "screen";
  if (asksAboutAtlasTree(question) || asksAboutPassiveTree(question)) return "tree";
  if (isWorldLocationQuestion(question)) return "place";
  return undefined;
}

const SCREEN_NOTE = `This question asks where something is shown on the game's screen. Search before you answer: the wiki (search_wiki, read_wiki_page) and, if you have it, the web. State a screen location (a panel, tab, menu or button) only if a source you read says so, and name it the way that source does. If no source you read says where it is shown, begin the answer by saying that you couldn't confirm where the game shows it, then give what you do know (what it is, how it is worked out). Never describe steps through the interface from memory.`;

const PUSHBACK_NOTE = `The player is doubting or disputing your last answer. Don't defend it or take it back from memory: look it up again first (the wiki, the game data and, if you have it, the web), then say what the sources show. If they back the player, say so plainly. If you can't find a source for what you said earlier, say that you can't confirm it and that you shouldn't have stated it as fact. Don't swap in a new unsourced claim, and never describe screen locations or menu steps you haven't read in a source.`;

const PRICE_NOTE = `The player says what they see in the game's Market for similar items. What they see beats the app's estimate, which came from a few listings: accept it plainly, don't repeat or defend the estimate, and don't say "the estimate still says". Tell them to list near the cheapest similar one they see, at the price they gave. You have not seen those listings: say nothing about them (that they are worse, bait, rare, unsold, a different roll or why they cost what they do), and give no other price. Don't call price_check again.`;

/** The block put in front of the question (decision 0022). */
/** "Where is the Reliquary Vault", "where can I find X": about the game world, not the interface. */
export function isWorldLocationQuestion(question: string): boolean {
  return /\bwhere(?:'s|\s+(?:is|are))\b/i.test(question.replace(/\s+/g, " "));
}

const PLACE_NOTE = `This question asks where something is in the game world or how to reach it. Look it up before you answer (the wiki, the game data and, if you have it, the web). Give a place, a direction or a way to get there only if a source you read says so, and name it the way the source does. If no source gives where it is, say so plainly in one line, and give what the sources do say (for example that it is reached through the Atlas, or what you need to get in). Never give compass directions or screen positions from memory.`;

const TREE_NOTE = `This question is about the passive tree or the atlas tree. Look in the game data (query_game_data: atlas_passives, passives, and route and near for routes and distances) before you answer: node names, what they do, how they connect and what a route costs come from it, and the tree changed in 1.0.0. A web guide or wiki page may give opinions on which nodes to take, but name only nodes the game data has: a name only a guide or old wiki page gives is from an older version, so leave it out or say so. Routes are counted from a fresh start: say the player's own allocated nodes aren't known.`;

/** Asked once when a tree question was answered without a single game data lookup (a web search alone isn't enough). */
export const GAME_DATA_NUDGE = "You haven't looked at the game data yet, and this question is about the passive tree or the atlas tree. Look it up now with query_game_data (atlas_passives, passives, route, near) and answer from what it returns, following the lookup_required note. Names that only a web page gave are from an older tree.";

export function lookupNote(kind: LookupKind): string {
  if (kind === "price") return `<player_report>\n${PRICE_NOTE}\n</player_report>`;
  if (kind === "place") return `<lookup_required>\n${PLACE_NOTE}\n</lookup_required>`;
  if (kind === "tree") return `<lookup_required>\n${TREE_NOTE}\n</lookup_required>`;
  return `<lookup_required>\n${kind === "screen" ? SCREEN_NOTE : PUSHBACK_NOTE}\n</lookup_required>`;
}

/** Asked once, when a screen-location answer says it couldn't confirm and the web search that was offered wasn't used. */
export const WEB_NUDGE = "You haven't searched the web yet, and the web search is available. Search it now for where the game shows this. Then answer from what you read: state a screen location only if a source says so, and a forum or guide post about an older version of the game must be marked with its date or version in your answer. If nothing confirms it, keep saying that you couldn't confirm it, and give no steps through the interface.";

/** Asked once more when the model answered without looking anything up, for the kinds above. */
export const LOOKUP_NUDGE = "You haven't looked anything up for this question yet. Search now (the wiki, the game data and, if you have it, the web), and answer from what you read, following the lookup_required note. Do not repeat the earlier answer.";

// Thin coverage and the web (decision 0021, amended for #108). Content of the current league, its quests, bosses and new items is
// on the wiki late and in stubs. A model that finds little says "I couldn't find it" and then, from memory, how things work. The app
// detects thin coverage in code: one nudge to search the web when it is offered, else one to say plainly what isn't known.

/** A page, section or table result shorter than this says too little to answer from (the stub for a new quest item was 264 characters). */
export const THIN_PAGE_CHARS = 800;

/** The league, in the player's words: its name (the apostrophe and plural vary) or the word league. */
const LEAGUE = /\bleagues?\b|\bconqueror'?s?'?\s+of\s+wraeclast\b/i;

/** Does the question, or the item facts the model was given, point at current league content or a quest item? */
export function isCurrentContentQuestion(question: string, itemFacts: readonly string[] = []): boolean {
  return LEAGUE.test(question) || itemFacts.some(isQuestItemFacts);
}

/** The engine's facts for an item name its class on the first line: "Item: Name, Base (Quest Quest Items)". */
export function isQuestItemFacts(facts: string): boolean {
  return /\(\s*[^()\n]*\bQuest Items?\s*\)/i.test(facts.split("\n")[0] ?? "") || /\bItem Class: Quest Items?\b/i.test(facts);
}

const WIKI_OR_DATA = /wiki|game_data|patch_notes/;

/**
 * Did the model read anything that covers the question? A wiki page or game data result of at least THIN_PAGE_CHARS counts; a wiki
 * search (a list of snippets, and the first automatic search) never does. With `names` (the items the question is
 * about), the result has to mention one of them: the generic "Quest item" page doesn't cover a particular quest item.
 */
export function wikiCovers(lookups: ReadonlyArray<{ name: string; output: string; error?: string }>, names: readonly string[] = []): boolean {
  const wanted = names.map((n) => n.trim().toLowerCase()).filter((n) => n.length >= 3);
  const mentions = (text: string): boolean => !wanted.length || wanted.some((n) => text.toLowerCase().includes(n));
  return lookups.some((l) => {
    if (l.error || !WIKI_OR_DATA.test(l.name) || l.output.length < THIN_PAGE_CHARS) return false;
    if (/^(?:Nothing found|There is no page|No rows)/i.test(l.output)) return false;
    // A list of search snippets is not coverage, even a long one that names the item: only a page or a table is.
    if (l.name === "search_wiki") return false;
    return mentions(l.output);
  });
}

const STEPS = /\b(?:you (?:can|can't|cannot|could|should|must|need to|have to|will|won't|may)|(?:can|cannot|can't|must|will|won't) be \w+|(?:drag|drop\w*|discard\w*|stash\w*|click|right-click|talk to|speak to|hand in|turn in|bring|insert|combine|place|stash|sell|trade|walk|go to|travel|open|use (?:it|them|the))\b)/i;

/** The parts of an answer, apart from the admission that something wasn't found, that say what to do or how something works. */
export function statesHowItWorks(text: string): boolean {
  const body = text.replace(/\n\s*Sources?:.*$/is, "").replace(/\*\*/g, "");
  return body.split(/(?<=[.!?])\s+|\n+/).some((raw) => {
    const m = COULDNT_CONFIRM.exec(raw);
    // In a sentence that holds the admission, only what follows it counts ("couldn't find what these are for, but you can drop them").
    const part = m ? raw.slice(m.index + m[0].length) : raw;
    return STEPS.test(part);
  });
}

/** Asked once, when the wiki had little on a league or quest-item question (or the answer says it couldn't find it) and the web search wasn't used. */
export const WEB_THIN_NUDGE = "The wiki had little on this, and the web search is available. Search the web now for it (the current league's content is new and the wiki is thin on it). Then answer from what you read, naming the sources. Don't say how it works or what to do from memory: if the search finds nothing either, say plainly what isn't known. What the player tells you about their own game stands.";

// Meta questions and offers to search (decision 0021, amended for #152). What players commonly do is never on the wiki, so a
// model that answers from it, or offers to search instead of searching, has not answered.

const META: RegExp[] = [
  // "the meta build", "what's meta for Titan"; a "meta gem" or "meta skill" is a game mechanic.
  /\bmeta\b(?![\s-]*(?:gems?|skills?)\b)/,
  /\b(?:most|other) (?:people|players)\b/,
  /\b(?:how|what|which|why) (?:(?:do|are|does|is|would) )?(?:people|players|everyone|everybody)\b/,
  /\b(?:everyone|everybody)(?:'s| is| seems to be)? (?:playing|using|running|doing|taking|picking|building|going)\b/,
  /\bpeople (?:are )?(?:usually |normally |mostly |generally )?(?:playing|using|running)\b/,
  /\b(?:popular|most (?:used|played|picked)|tier list)\b/,
];

/** "How are most people triggering it", "what's the meta Titan build": a question about what players or builds commonly do. */
export function isMetaQuestion(question: string): boolean {
  const q = question.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ");
  return META.some((re) => re.test(q));
}

const OFFERS_SEARCH: RegExp[] = [
  // "I can search the web for that", "I could look up guides".
  /\bi (?:can|could)(?!')\b[^.?!\n]{0,40}\b(?:search|look\b|check)[^.?!\n]{0,40}\b(?:web|online|internet|guides?|builds?)\b/,
  // "want me to search?", "shall I look it up?"
  /\b(?:want me to|would you like me to|shall i|should i)\b[^.?!\n]{0,20}\b(?:search|look (?:it|that|this|them) up)\b/,
  /\bif you(?:'d| would)? (?:want|like),? i (?:can|could) (?:search|look)\b/,
  /\bi (?:can|could) (?:search|look (?:it|that|this|them) up)\b[^.?!\n]{0,60}\bif you(?:'d| would)? (?:want|like)\b/,
  // "I haven't read which warcries the meta build uses". Not "your build": that is the player's own, which no search has.
  /\bi (?:haven't|have not|didn't|did not) (?:read|check(?:ed)?|search(?:ed)?|looked? (?:at|up|into))\b(?:(?!\byour\b)[^.\n]){0,80}\b(?:meta|builds?|guides?|web|online)\b/,
];

/** An answer that offers to search, or says it hasn't read what is online, instead of having searched. */
export function offersToSearch(text: string): boolean {
  const t = text.toLowerCase().replace(/[’]/g, "'").replace(/\*\*/g, "");
  return OFFERS_SEARCH.some((re) => re.test(t));
}

/** Asked once, when a meta question was answered with no web search, or an answer offered to search instead of searching. */
export const WEB_META_NUDGE = "You haven't searched the web yet, and the web search is available. This needs it: search now, without asking or offering first. Then answer from what you read, naming the sources. If the search finds nothing, say plainly what isn't known. What the player tells you about their own game stands.";

/** Asked once, when the answer says it couldn't find something and then says how it works or what to do, with no source for that. */
export const UNSOURCED_NUDGE = "You said you couldn't find this, and then said what to do or how it works. No source you read says that. Take out every step, rule or \"you can\" that no source gave, and say plainly what isn't known (and, if the web search is off in Settings, that the player can turn it on there). What the player tells you about their own game stands.";
