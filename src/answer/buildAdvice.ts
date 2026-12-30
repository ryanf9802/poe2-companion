import type { ItemReport } from "../engine/analyze";
import type { GameTables } from "../engine/data/tablesQuery";
import { asksAboutAtlasTree } from "../engine/data/trees";
import { gearFacts } from "../engine/build/gear";
import { buildPassives, facetsFor, namedIn, weaponOf, type BuildInputs } from "../engine/build/passives";
import { renderBuildPassives } from "../engine/build/render";
import type { Profile } from "../engine/profile";

// What the model is told about the build's passives and about gear that doesn't fit the build (decision 0032): worked out in code, from the
// player's profile and what they wrote, then given to the model to explain. Shared by the app and the eval runner.

/** The most characters of passive shortlist the first message carries (about 900 tokens). */
export const SHORTLIST_CHARS = 3600;
const GEAR_LINES = 6;

const PASSIVE_WORDS = /\b(?:passives?|notables?|keystones?|passive tree|skill tree|nodes?|ascendancy (?:points?|passives?|notables?|nodes?)|jewel sockets?)\b/i;
const ADVICE = /\b(?:should|which|best|recommend\w*|worth|take|pick|choose|allocate|prioriti[sz]e|next|good for|fits?|suits?|useful|my build|this build|for me|for my)\b/i;
const SYNERGY = /\b(?:synerg\w*|work(?:s)? (?:well )?with|good with|pairs? (?:well )?with|combos? with|goes? (?:well )?with|fits? with)\b/i;
const ROUTE = /\b(?:route|path to|how far|how many points|distance|reach|cost to)\b/i;
const LOOKUP = /\b(?:what (?:does|is)|how does|explain|describe|tell me about)\b/i;

/**
 * Whether a question asks which passives fit the player's build, or whether a passive fits it ("what passives should I take", "which nodes help my
 * build", "does Strike True synergise with Infernal Step"). A question about what one named passive does, a route between two nodes, or the atlas
 * tree is not. `namesPassive`: the question names a passive of the game data.
 */
export function asksForPassiveAdvice(question: string, namesPassive = false): boolean {
  const q = question.trim();
  if (!q || asksAboutAtlasTree(q)) return false;
  const advice = (PASSIVE_WORDS.test(q) || namesPassive) && ADVICE.test(q);
  const synergy = SYNERGY.test(q) && (namesPassive || PASSIVE_WORDS.test(q));
  if (!advice && !synergy) return false;
  // "How many points to reach Heavy Hitter" is a route question; "what does Heavy Hitter do" is a lookup, unless it asks about the build.
  const forBuild = /\b(?:my build|this build|for me|for my|should i|synerg\w*|work(?:s)? (?:well )?with|good with|fits?)\b/i.test(q);
  if (ROUTE.test(q) && !forBuild) return false;
  if (LOOKUP.test(q) && namesPassive && !forBuild) return false;
  return true;
}

export interface BuildAdviceInput {
  tables?: GameTables;
  profile?: Profile;
  /** What the player said about their build (from memory, decision 0030), as one line of their own words. */
  build?: string;
  /** The names of the skills on file in memory (decision 0030), used like the ones the build line names. */
  skills?: string[];
  /** The question as the player wrote it (items as [item1: Name]). */
  question: string;
  /** What the player said earlier in the conversation. */
  prior?: string[];
  /** The conversation's items: those attached to this question first. Weapons among them are only used when the build names no weapon. */
  items?: Array<{ ref: string; name: string; report?: ItemReport }>;
}

/** The inputs of the build advice, from the profile and what the player has said. */
export function inputsFrom(i: Pick<BuildAdviceInput, "profile" | "build" | "skills" | "question" | "prior" | "items">): BuildInputs {
  const c = i.profile?.character;
  const weapons = (i.items ?? []).flatMap((it) => (it.report ? [weaponOf({ name: it.name, itemClass: it.report.item.itemClass, report: it.report })] : [])).filter((w): w is NonNullable<typeof w> => !!w);
  return {
    ...(i.build ? { build: i.build } : {}),
    ...(i.skills?.length ? { skills: i.skills } : {}),
    ...(c?.className ? { className: c.className } : {}),
    ...(c?.ascendancy ? { ascendancy: c.ascendancy } : {}),
    question: [...(i.prior ?? []), i.question].join("\n"),
    ...(weapons.length ? { weapons } : {}),
  };
}

/** The tables carry the stat ids this needs (a file built before decision 0032 doesn't). */
const hasStatIds = (tables: GameTables): boolean => tables.rows("passives").some((r) => Array.isArray(r.statIds) && r.statIds.length > 0);

/**
 * The text for the first message: a short list of passives that fit the build when the question asks for one, and the modifiers of attached items
 * that the build rules out. Undefined when there is nothing to say (most questions).
 */
export function buildFactsFor(i: BuildAdviceInput): string | undefined {
  const tables = i.tables;
  if (!tables || !hasStatIds(tables)) return undefined;
  const passiveNames = tables.rows("passives").filter((r) => r.kind === "notable" || r.kind === "keystone").map((r) => String(r.name));
  const namesPassive = namedIn(i.question, passiveNames).length > 0;
  const parts: string[] = [];
  const base = inputsFrom(i);
  if (asksForPassiveAdvice(i.question.replace(/\[item\d+: [^\]]*\]/g, ""), namesPassive)) {
    const check = namedIn(i.question, passiveNames).slice(0, 4);
    const r = buildPassives(tables, base, { limit: 4, check });
    parts.push(renderBuildPassives(r, { maxChars: SHORTLIST_CHARS, version: tables.gameVersion }));
  }
  // Items attached to the question: what the build rules out about their modifiers. The build comes from what the player said, never from the item itself.
  const withReports = (i.items ?? []).filter((it) => it.report);
  if (withReports.length) {
    const { weapons: _weapons, ...noWeapons } = base;
    void _weapons;
    const facets = facetsFor(tables, noWeapons);
    if (facets.list().length) {
      const lines = gearFacts(facets, withReports, GEAR_LINES);
      if (lines.length) parts.push(`Modifiers the build rules out or changes (worked out in code from the build's facts: ${facets.summary()}):\n${lines.join("\n")}`);
    }
  }
  return parts.length ? parts.join("\n\n") : undefined;
}

/** One build_passives call. */
export function runBuildTool(tables: GameTables, base: BuildAdviceInput, input: Record<string, unknown>): string {
  if (!hasStatIds(tables)) throw new Error("The passive data on this PC is from before build advice: it is rebuilt at the next start.");
  const inputs = inputsFrom(base);
  const skills = Array.isArray(input.skills) ? input.skills.filter((s): s is string => typeof s === "string" && !!s.trim()) : typeof input.skills === "string" ? input.skills.split(",").map((s) => s.trim()).filter(Boolean) : [];
  const check = Array.isArray(input.passives) ? input.passives.filter((s): s is string => typeof s === "string" && !!s.trim()) : typeof input.passives === "string" ? input.passives.split(",").map((s) => s.trim()).filter(Boolean) : [];
  const limit = typeof input.limit === "number" ? Math.max(1, Math.min(10, Math.round(input.limit))) : 5;
  const focus = typeof input.focus === "string" ? input.focus : undefined;
  // A skill the caller names is in the build for this answer: the player's own skills (from the build line and memory) stay.
  const known = tables.rows("skills").map((s) => String(s.name).toLowerCase());
  const unknown = skills.filter((s) => !known.includes(s.toLowerCase()));
  const r = buildPassives(tables, { ...inputs, skills: [...(inputs.skills ?? []), ...skills] }, { focus, limit, check });
  const text = renderBuildPassives(r, { maxChars: 7000, version: tables.gameVersion });
  return unknown.length ? `${text}\nNo skill is named ${unknown.map((s) => `"${s}"`).join(", ")}: it was left out.` : text;
}
