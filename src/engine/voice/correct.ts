// Puts the game's spelling on names a general speech model got wrong (decision 0034). Deliberately timid: a wrong "correction" changes what the player
// asked, while a missed one the player can still read and the model can usually work out. Pure.

interface Name {
  name: string;
  words: string[];
  joined: string;
  sound: string;
}

/**
 * Ordinary words, in English and in a player's mouth. A stretch made only of these is never changed for merely sounding like a name (it can still be
 * an exact name said as separate words, such as "head hunter").
 */
const COMMON = new Set(
  `a about above accuracy act after again against all almost also always am amount an and any anyone are area armour around arrow arrows as ask at attack attacks
away axe back bad base be because been before being belt below best better between big blade bleed block blood body bone boots boss both bow build but buy by
call came can cap chance chaos charge charm class claw clear cold come cost could craft crit critical curse damage day dead deal deals death defence did die do
does doing done down drop drops during each early easy effect either elemental else end enemies enemy energy enough essence evasion even ever every exalt
exalted exalts far farm fast feel few fight find fine fire first fix flask for found freeze from game gave gear gem gems get gets getting give gives glove gloves go
goes going gold good got great ground group had hand hard has have having he head health heart heavy help helmet here high higher him his hit hits hold hour
how i if ignite in increase increased into is it item items its jewel just keep kill kind know large last late later least leave left less level life light lightning like
little long look looking lose lot low lower mace made magic main make makes mana many map maps market master max maximum may me mean might minion minions minute
mod mods monster monsters more most mostly move much must my near need needs never new next nice night no not nothing now number of off often old on once
one only open or orb orbs other our out over own part passive passives past path pay penalty per phys physical pick place plan play player point points poison poor
power price pretty problem proc quality quarterstaff quest question quickly rarity rare rate rather reach read really reason red reduce reduced
reflect regen remove required requirement res resist resistance resistances rest right ring rings roll rolls run running same save say says second see seem seems
sell set shield shock shot should show side since skill skills slam slot slow small so socket some something sort spear speed spell spells spend spirit staff
stack stand start stat stats stay still stone stop storm strength strong stun such summon support supports sure sword take takes taking talk tank tell than that
the their them then there these they thing things think this those though three through time to tree together told too top total totem toward trade
tried try trying turn two type under unique until up upgrade upon us use used uses using very wait want wants was way we weak weapon weapons well went
were what whats when where whether which while white who why will wind wisdom with without work worked working works worse worst worth would yes yet you
your`
    .split(/\s+/)
    .filter(Boolean),
);

/** Words a name may not be stretched over at its start or end unless it has them itself. */
const EDGE = new Set("a an and are at be do does for from how i in is it my of on or should the to use what with your".split(" "));

const clean = (word: string): string =>
  word
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** How a word sounds, roughly: consonants only after the first letter, with the usual spellings of one sound folded together. */
function soundOf(joined: string): string {
  const s = joined
    .replace(/ph/g, "f")
    .replace(/ck/g, "k")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/[cq]/g, "k")
    .replace(/x/g, "ks")
    .replace(/z/g, "s");
  return (s.slice(0, 1) + s.slice(1).replace(/[aeiouyhw]/g, "")).replace(/(.)\1+/g, "$1");
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}
const similarity = (a: string, b: string): number => 1 - distance(a, b) / Math.max(a.length, b.length);

export interface NameCorrector {
  correct(text: string): string;
}

/** Longest stretch of heard words looked at as one name. */
const MAX_WORDS = 6;

export function nameCorrector(names: readonly string[]): NameCorrector {
  const list: Name[] = [];
  const exact = new Map<string, Name>();
  for (const name of names) {
    const words = name.split(/[\s-]+/).map(clean).filter(Boolean);
    const joined = words.join("");
    if (joined.length < 5 || exact.has(joined)) continue;
    const entry = { name, words, joined, sound: soundOf(joined) };
    list.push(entry);
    exact.set(joined, entry);
  }

  // Families of names that differ in one word only ("Herald of Ice", "Herald of Ash"), by the name with that word blanked.
  const blanked = (words: readonly string[], i: number): string => words.map((w, j) => (i === j ? "*" : w)).join(" ");
  const family = new Map<string, number>();
  for (const n of list) for (let i = 0; i < n.words.length; i++) family.set(blanked(n.words, i), (family.get(blanked(n.words, i)) ?? 0) + 1);

  /** The score of hearing `said` for this name, or 0 when it isn't near enough to change anything. */
  function score(said: readonly string[], joined: string, n: Name): number {
    if (joined.length < 8 || n.joined.length < 8) return 0;
    const longest = Math.max(joined.length, n.joined.length);
    if (Math.abs(joined.length - n.joined.length) > longest * 0.3) return 0;
    if (said.every((w) => COMMON.has(w))) return 0;
    if (Math.abs(said.length - n.words.length) > 2) return 0;
    if (EDGE.has(said[0]!) && said[0] !== n.words[0]) return 0;
    if (EDGE.has(said.at(-1)!) && said.at(-1) !== n.words.at(-1)) return 0;
    // Word for word, no word may be a different word altogether, and an ordinary word is not swapped for another.
    if (said.length === n.words.length && said.length > 1) {
      for (let i = 0; i < said.length; i++) {
        const [a, b] = [said[i]!, n.words[i]!];
        if (a === b) continue;
        if (similarity(a, b) < 0.5 || (COMMON.has(a) && COMMON.has(b))) return 0;
        // A short word that is all that tells a name from its relatives has to be nearly right.
        if (b.length < 5 && family.get(blanked(n.words, i))! > 1 && similarity(a, b) < 0.75) return 0;
      }
    }
    const s = similarity(joined, n.joined);
    const enough = n.words.length > 1 ? 0.8 : 0.84;
    if (s >= enough) return s;
    return s >= 0.7 && soundOf(joined) === n.sound ? enough : 0;
  }

  interface Found {
    from: number;
    to: number;
    score: number;
    /** Undefined: these words are right as they are, and nothing may overlap them. */
    name?: string;
  }

  return {
    correct(text) {
      const tokens = [...text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)].map((m) => ({ word: clean(m[0]), raw: m[0], at: m.index, end: m.index + m[0].length }));
      const found: Found[] = [];
      for (let from = 0; from < tokens.length; from++) {
        for (let to = from; to < Math.min(tokens.length, from + MAX_WORDS); to++) {
          // A name is never read across a comma or a full stop.
          if (to > from && !/^[\s-]+$/.test(text.slice(tokens[to - 1]!.end, tokens[to]!.at))) break;
          const said = tokens.slice(from, to + 1).map((t) => t.word);
          const joined = said.join("");
          const is = exact.get(joined);
          if (is) {
            // One word that is a name stays as it was typed; several that spell a name get its spelling.
            const respell = said.length > 1 ? (is.words.length > 1 || joined.length >= 7 ? is.name : undefined) : is.words.length > 1 ? is.name : undefined;
            found.push({ from, to, score: 2 + said.length, ...(respell ? { name: respell } : {}) });
            continue;
          }
          // "Astra mentis's": the name is heard without the owner's ending, which is put back.
          const bare = /['’]s$/i.test(tokens[to]!.raw) ? [...said.slice(0, -1), said.at(-1)!.slice(0, -1)] : undefined;
          // A plural ("Divine Orbs", "Orbs of Alchemy") is left alone.
          if (!bare && joined.endsWith("s") && exact.has(joined.slice(0, -1))) {
            found.push({ from, to, score: 2 + said.length });
            continue;
          }
          if (!bare && said.some((w) => w.endsWith("s") && exact.has(said.map((x) => (x === w ? w.slice(0, -1) : x)).join("")))) {
            found.push({ from, to, score: 2 + said.length });
            continue;
          }
          let best: { n: Name; s: number } | undefined;
          let second = 0;
          for (const n of list) {
            const s = Math.max(score(said, joined, n), bare ? score(bare, bare.join(""), n) : 0);
            if (!s) continue;
            if (!best || s > best.s) {
              second = best?.s ?? 0;
              best = { n, s };
            } else second = Math.max(second, s);
          }
          // Two names as near as each other: which was meant isn't known.
          if (best && best.s - second >= 0.03) found.push({ from, to, score: best.s, name: best.n.name });
        }
      }
      const taken = new Set<number>();
      const chosen: Found[] = [];
      for (const f of found.sort((a, b) => b.score - a.score || a.to - a.from - (b.to - b.from))) {
        const span = Array.from({ length: f.to - f.from + 1 }, (_, i) => f.from + i);
        if (span.some((i) => taken.has(i))) continue;
        for (const i of span) taken.add(i);
        if (f.name) chosen.push(f);
      }
      let out = text;
      for (const f of chosen.sort((a, b) => b.from - a.from)) {
        const [start, end] = [tokens[f.from]!.at, tokens[f.to]!.end];
        // "Astramentis's" keeps its ending.
        const owner = /['’]s$/i.exec(out.slice(start, end));
        const plural = !owner && /s$/i.test(out.slice(start, end)) && !/s$/i.test(f.name!);
        const name = owner && !/['’]s$/i.test(f.name!) ? `${f.name}${owner[0]}` : `${f.name}${plural ? "s" : ""}`;
        out = out.slice(0, start) + name + out.slice(end);
      }
      return out;
    },
  };
}
