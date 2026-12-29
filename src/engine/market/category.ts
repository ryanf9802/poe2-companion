import type { CategoryPrices } from "../exchange";
import type { GameTables } from "../data/tablesQuery";

// Decision 0029, amended: "what's worth the most in general: abyssal eyes, omens or lineage supports" names kinds of items, not single items.
// A category is priced as a whole from the exchange's last full hour (its busy members, their median, the top three and the cheapest), with no trade search.
// Pure: what the exchange holds is passed in. Membership is by the exchange's item ids (GGG's own paths) and, where the game tables list the members by name
// (lineage supports, abyssal eyes), by those names, so a new member in the tables is a member here without an edit.

export interface TradeMember {
  name: string;
  /** The trade site's category of the item, when it is known. */
  category?: string;
}

export interface Category {
  key: string;
  /** What the row is called: "Omens". */
  label: string;
  /** The plural noun the measure counts: "median of 24 omens". */
  noun: string;
  /** Singular names it is asked by, lowercase ("omen", "abyssal eye"); a plural or "the" in front makes no difference. */
  names: string[];
  /** An exchange item id: true when it is a member, or its name when the game data knows it. */
  match(id: string): string | true | undefined;
  /** Members the game data names that are sold on the trade site; priced there (a few of them) when the exchange has too few. Empty: nothing to fall back on. */
  trade: TradeMember[];
}

const squash = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const tail = (id: string): string => id.split("/").at(-1)!;

/** The game's names matched to exchange ids: an id ends with its item's name without spaces, apostrophes and accents ("Uhtred's Augury" is ...SupportGemUhtredsAugury). */
function byName(names: readonly string[], inPath: RegExp, also?: RegExp): (id: string) => string | true | undefined {
  const keys = [...new Set(names)].map((n) => ({ n, k: squash(n) })).sort((a, b) => b.k.length - a.k.length);
  return (id) => {
    if (!inPath.test(id)) return undefined;
    const t = squash(tail(id));
    const hit = keys.find(({ k }) => k.length > 3 && t.endsWith(k));
    if (hit) return hit.n;
    return also?.test(id) ? true : undefined;
  };
}

export interface CategoryNames {
  /** Lineage support gems, by name (the game tables' skills with lineage set). */
  lineage: readonly string[];
  /** Abyssal eyes (the game tables' augments of that type). */
  eyes: readonly string[];
}

/** What the game tables name, for the categories that have a list. */
export function categoryNames(tables?: GameTables): CategoryNames {
  const text = (v: unknown): string => (typeof v === "string" ? v : "");
  const lineage = (tables?.rows("skills") ?? []).filter((r) => r.lineage === true && r.kind === "support").map((r) => text(r.name));
  const eyes = (tables?.rows("augments") ?? []).filter((r) => text(r.type) === "Abyssal Eye").map((r) => text(r.name));
  return { lineage: lineage.filter(Boolean), eyes: eyes.filter(Boolean) };
}

const idIn =
  (re: RegExp, not?: RegExp) =>
  (id: string): true | undefined =>
    re.test(id) && !(not && not.test(id)) ? true : undefined;

/** The categories the app can price: GGG's exchange paths, plus the members the game tables name. */
export function categoriesFrom(names: CategoryNames): Category[] {
  const trade = (list: readonly string[], category?: string): TradeMember[] => [...new Set(list)].map((name) => ({ name, ...(category ? { category } : {}) }));
  return [
    { key: "omens", label: "Omens", noun: "omens", names: ["omen"], match: idIn(/\/Currency\/Omen/), trade: [] },
    {
      key: "eyes",
      label: "Abyssal Eyes",
      noun: "abyssal eyes",
      names: ["abyssal eye", "abyss eye", "eye", "abyssal gaze"],
      match: byName(names.eyes, /\/SoulCores\//),
      trade: trade(names.eyes),
    },
    {
      key: "lineage",
      label: "Lineage Supports",
      noun: "lineage supports",
      names: ["lineage support", "lineage support gem", "lineage gem", "lineage skill gem", "lineage"],
      // Lineage gems with a name the tables spell differently still carry "Lineage" in their id.
      match: byName(names.lineage, /\/Gems?\/SupportGem/, /\/Gems?\/SupportGem\w*Lineage/),
      trade: trade(names.lineage, "gem.supportgem"),
    },
    { key: "runes", label: "Runes", noun: "runes", names: ["rune"], match: idIn(/\/SoulCores\/Rune/), trade: [] },
    { key: "soulcores", label: "Soul Cores", noun: "soul cores", names: ["soul core"], match: idIn(/\/SoulCores\/(?:SoulCore|Carved|ThesisOf|Emergent)/), trade: [] },
    { key: "idols", label: "Idols", noun: "idols", names: ["idol"], match: idIn(/\/SoulCores\/Idol/), trade: [] },
    { key: "talismans", label: "Talismans", noun: "talismans", names: ["talisman"], match: idIn(/\/SoulCores\/Talisman/), trade: [] },
    { key: "essences", label: "Essences", noun: "essences", names: ["essence"], match: idIn(/\/Currency\/Currency\w*Essence/), trade: [] },
    { key: "emotions", label: "Distilled Emotions", noun: "distilled emotions", names: ["distilled emotion", "emotion", "liquid emotion"], match: idIn(/\/Currency\/\w*DistilledEmotion/), trade: [] },
    { key: "uncut", label: "Uncut Gems", noun: "uncut gems", names: ["uncut gem", "uncut skill gem", "uncut support gem", "uncut spirit gem"], match: idIn(/\/Gems\/\w*GemUncut/), trade: [] },
  ];
}

/** "the abyssal eyes" and "Abyssal Eye" meet: lowercase, no article, no apostrophes, the last word singular. */
function key(q: string): string {
  const words = q
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/^(?:(?:all|any|some|the|a|an|my) )+/, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const last = words.at(-1);
  if (!last) return "";
  words[words.length - 1] = last.endsWith("ies") ? `${last.slice(0, -3)}y` : last.length > 3 && last.endsWith("s") && !last.endsWith("ss") ? last.slice(0, -1) : last;
  return words.join(" ");
}

/** The category a name asks for, when it is one ("omens", "Abyssal Eye", "lineage supports"). A single item's name is never one. */
export function findCategory(query: string, categories: readonly Category[] | undefined): Category | undefined {
  const k = key(query);
  return k ? categories?.find((c) => c.names.includes(k) || key(c.label) === k) : undefined;
}

// ---------- what the exchange says of a category ----------

/** Fewest busy members the exchange must show for its median to stand for the category. */
export const CATEGORY_MIN_MEMBERS = 3;

export interface CategoryMemberValue {
  name: string;
  /** In Exalted. */
  exalted: number;
}

export interface CategoryResult {
  /** The median member's value in Exalted: the category's number. */
  exalted: number;
  /** What the number is: "median of 24 omens". */
  measure: string;
  /** The most valuable members, best first (up to three). */
  top: CategoryMemberValue[];
  /** The least valuable busy member. */
  cheapest?: CategoryMemberValue;
  /** How many members are priced, and how many the exchange listed at all. */
  priced: number;
  matched: number;
  /** Where the numbers come from, in a few words. */
  source: string;
}

const middle = (sorted: readonly number[]): number => {
  const m = sorted.length >> 1;
  return sorted.length % 2 ? sorted[m]! : (sorted[m - 1]! + sorted[m]!) / 2;
};

/** The median, top three and cheapest of a category from the exchange hour, in Exalted. Undefined when too few members were busy for a median to mean anything. */
export function summariseCategory(c: Category, p: CategoryPrices): CategoryResult | undefined {
  if (p.members.length < CATEGORY_MIN_MEMBERS || !p.divineInExalted) return undefined;
  const ex = (divine: number): number => divine * p.divineInExalted!;
  const of = (m: CategoryPrices["members"][number]): CategoryMemberValue => ({ name: m.currency.name, exalted: ex(m.divine) });
  const median = ex(middle([...p.members].map((m) => m.divine).sort((a, b) => a - b)));
  return {
    exalted: median,
    measure: `median of ${p.members.length} ${c.noun}`,
    top: p.members.slice(0, 3).map(of),
    cheapest: of(p.members.at(-1)!),
    priced: p.members.length,
    matched: p.matched,
    source: `exchange, last full hour (${p.league})`,
  };
}

/** Why a category has no price from the exchange. */
export function categoryGap(c: Category, p: CategoryPrices | undefined, error?: string): string {
  if (!p) return `the exchange could not be read (${error?.replace(/\.$/, "") || "no answer"})`;
  if (!p.matched) return `the exchange listed no ${c.noun} in the last full hour`;
  if (!p.divineInExalted) return "the exchange has no Divine to Exalted rate this hour";
  return `only ${p.members.length} of the ${p.matched} ${c.noun} the exchange lists traded enough in the last full hour (the median needs ${CATEGORY_MIN_MEMBERS})`;
}

/** The trade-site members to price when the exchange can't: the first three the game data names. There is no popularity data, so this is an arbitrary sample and the answer says so. */
export function tradeSample(c: Category, n = 3): TradeMember[] {
  return c.trade.slice(0, n);
}
