// Numbers a player gives from their character sheet ("my fire res is 25", "2400 life"). They know what the passives and the campaign's
// penalty add, which the items can't show, so they win over sums from the items and stay valid for the whole thread.

export interface SheetNumbers {
  fire?: number;
  cold?: number;
  lightning?: number;
  chaos?: number;
  life?: number;
}

const ELEMENT = "fire|cold|lightning|chaos|elemental|all elemental|all ele|all res(?:istances?)?";
// "cold and fire resistance is around 25%", "lightning is around 50", "fire/cold/lightning 75".
const RES = new RegExp(`((?:\\b(?:${ELEMENT})\\b\\s*(?:,|and|&|/|\\+)?\\s*)+)(?:res(?:istance)?s?\\b)?\\s*(?:are|is|at|=|:|sits at|sitting at)?\\s*(?:currently |now |only |just )?(?:around|about|roughly|approx\\.?|approximately|~|like|close to|near)?\\s*(-?\\d{1,3})\\s*%?`, "gi");
// "8% fire, 12% cold, 9% lightning": the number first, as an answer to "what are your three numbers?". Not "25% fire resistance enough" (a question).
const NUM_FIRST = /(-?\d{1,3})\s*%?\s*(fire|cold|lightning|chaos)\b(?!\s*(?:res|damage|dmg|penetration|exposure))/gi;
const LIFE_AFTER = /(?:\blife\b|\bhp\b|\bhealth\b)\s*(?:is|are|at|=|:|sits at)?\s*(?:currently |now |only |just )?(?:around|about|roughly|approx\.?|approximately|~|like)?\s*(\d[\d,]{2,5})\b(?!\s*%)/i;
const LIFE_BEFORE = /(\d[\d,]{2,5})\s*(?:max(?:imum)?\s*)?(?:life|hp|health)\b/i;

const num = (s: string): number => Number(s.replace(/,/g, ""));

/** The numbers a question states about the character, or undefined when it states none. The later of two statements in one text wins. */
export function parseSheet(text: string): SheetNumbers | undefined {
  const out: SheetNumbers = {};
  for (const m of text.matchAll(RES)) {
    const value = Number(m[2]);
    if (value > 100 || value < -100) continue;
    for (const w of m[1]!.toLowerCase().match(new RegExp(ELEMENT, "g")) ?? []) {
      if (w === "fire" || w === "cold" || w === "lightning" || w === "chaos") out[w] = value;
      else if (w !== "chaos") out.fire = out.cold = out.lightning = value;
    }
  }
  for (const m of text.matchAll(NUM_FIRST)) {
    const value = Number(m[1]);
    if (value <= 100 && value >= -100) out[m[2]!.toLowerCase() as "fire" | "cold" | "lightning" | "chaos"] = value;
  }
  const life = LIFE_AFTER.exec(text) ?? LIFE_BEFORE.exec(text);
  if (life && num(life[1]!) >= 100) out.life = num(life[1]!);
  return Object.keys(out).length ? out : undefined;
}

/** The numbers stated anywhere in the thread, the newest statement of each winning. `texts` are the player's questions, oldest first. */
export function sheetOfThread(texts: readonly string[]): SheetNumbers | undefined {
  const merged: SheetNumbers = {};
  for (const t of texts) Object.assign(merged, parseSheet(t));
  return Object.keys(merged).length ? merged : undefined;
}
