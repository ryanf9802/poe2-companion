import { itemName } from "./build";
import { namedGroups, slotName, type BuildData } from "./describe";
import { itemLines } from "./lines";
import type { Choice } from "./select";

// Finding a word anywhere in the build (decision 0036): every item of every set, every skill and support, every passive with its
// effect, config and notes, each line with where it is.

export interface Hit {
  where: string;
  text: string;
}

/** Every line of the build worth searching. */
export function buildIndex(choice: Choice, data: BuildData): Hit[] {
  const b = choice.found.build;
  const out: Hit[] = [];

  const places = new Map<string, string[]>();
  const place = (id: string, where: string): void => void places.set(id, [...(places.get(id) ?? []), where]);
  for (const g of b.gear) place(g.item.id, slotName(g.slot));
  for (const j of b.spec?.jewels ?? []) place(j.itemId, "Jewel in the tree");
  for (const set of b.itemSets) if (!set.active) for (const s of set.slots) place(s.itemId, `${slotName(s.slot)} in item set "${set.title}"`);
  for (const item of b.items) {
    const where = `${places.get(item.id)?.join(", ") ?? "Not equipped"}: ${itemName(item)}`;
    out.push({ where, text: itemName(item) }, ...itemLines(item).map((text) => ({ where, text })));
  }

  const named = new Set(namedGroups(b, data));
  for (const s of b.skills) {
    const actives = s.gems.filter((g) => !g.support).map((g) => g.name).join(" + ") || s.gems[0]!.name;
    for (const g of s.gems) {
      const where = `${g.support ? `Support on ${actives}` : "Skill"}${named.has(s) ? "" : " (bare default attack)"}${s.enabled && g.enabled ? "" : " (switched off)"}`;
      const about = data.gemText(g.name);
      out.push({ where, text: about ? `${g.name}: ${about}` : g.name });
    }
  }

  for (const id of new Set(b.spec?.nodes ?? [])) {
    const p = data.passive(id);
    if (!p || p.kind === "ascendancy start") continue;
    const effect = data.passiveText(p.name, p.area);
    out.push({ where: `Passive (${p.area ? `${p.area} ascendancy` : p.kind})`, text: effect ? `${p.name}: ${effect}` : p.name });
  }

  out.push(...b.config.map((c) => ({ where: "Config", text: `${c.name}: ${c.value}` })));
  out.push(...b.customModifiers.flatMap((m) => m.split("\n")).map((text) => ({ where: "Custom modifier", text })));
  out.push(...b.notes.split(/\r?\n/).filter((l) => l.trim()).map((text) => ({ where: "Notes", text: text.trim() })));
  return out;
}

/** Lower case words, plurals and possessives folded. */
export const words = (text: string): string[] =>
  (text.toLowerCase().match(/[a-z0-9']+/g) ?? []).map((w) => w.replace(/'s?$/, "")).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));

/** Lines holding every word of the term; with none, lines holding any of them, those with more first. */
export function searchBuild(index: readonly Hit[], term: string): { hits: Hit[]; partial: boolean } {
  const wanted = [...new Set(words(term))];
  const scored = index.map((hit) => {
    const has = new Set(words(`${hit.where} ${hit.text}`));
    return { hit, n: wanted.filter((w) => has.has(w)).length };
  });
  const all = scored.filter((s) => wanted.length && s.n === wanted.length);
  if (all.length) return { hits: all.map((s) => s.hit), partial: false };
  return { hits: scored.filter((s) => s.n).sort((a, c) => c.n - a.n).map((s) => s.hit), partial: true };
}

/** Words of a question that say nothing about which lines of a build it is about. */
const COMMON = new Set(
  words(
    "a about all am an and any are as at be been best better build but by can character check could did do does doing don dont for from get getting give gives gain generate good got has have having help how i if im improve in into is it its just know like look make me mine more most much my need not now of on one only or other our out over should show so some tell than that the their them then there these they thing this to too up upgrade us use used using very want was way we what whats when where which who why will with would you your",
  ),
);

const MAX_MATCHES = 10;
/** A lone word has to be this rare in the build to bring its lines in. */
const RARE = 6;

/** The build's lines that the question's own words point at, to send along with it. */
export function buildMatches(choice: Choice, data: BuildData, question: string): string | undefined {
  const wanted = [...new Set(words(question))].filter((w) => w.length > 2 && !COMMON.has(w));
  if (!wanted.length) return undefined;
  const index = buildIndex(choice, data).map((hit) => ({ hit, has: new Set(words(hit.text)) }));
  const count = new Map(wanted.map((w) => [w, index.filter((l) => l.has.has(w)).length]));
  const picked = index
    .map(({ hit, has }) => {
      const found = wanted.filter((w) => has.has(w));
      return { hit, found: found.length, score: found.reduce((sum, w) => sum + 1 / count.get(w)!, 0), rare: found.some((w) => count.get(w)! <= RARE) };
    })
    .filter((l) => l.found >= 2 || l.rare)
    .sort((a, b) => b.found - a.found || b.score - a.score)
    .slice(0, MAX_MATCHES);
  return picked.length ? picked.map((l) => `- ${l.hit.where}: ${l.hit.text}`).join("\n") : undefined;
}
