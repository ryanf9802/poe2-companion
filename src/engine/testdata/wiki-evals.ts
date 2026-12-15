/**
 * Questions from evals/questions.md (the text must appear there verbatim) and the wiki pages a good
 * answer needs. A question passes when at least one acceptable page is among the top results
 * (or, for `all`, when every listed page is).
 */
export interface WikiEval {
  /** Verbatim text from evals/questions.md, or the extra question's own text. */
  question: string;
  /** In evals/questions.md? The Efficiency II question came from a later chat. */
  seed: boolean;
  /** At least one of these titles must be in the top results. */
  any?: string[];
  /** Every one of these titles must be in the top results. */
  all?: string[];
}

export const WIKI_EVALS: WikiEval[] = [
  { question: "Do runes on weapon set 2 apply while I'm using weapon set 1?", seed: true, any: ["Weapon set"] },
  { question: 'What does "Bonded" mean on a modifier?', seed: true, any: ["Rune"] },
  {
    question: 'Does "% increased attack damage while moving" apply during skills that move the character?',
    seed: true,
    any: ["Movement", "Movement speed"],
  },
  { question: "What does desecration do to an item? Is it worth using on a good weapon?", seed: true, any: ["Desecrated modifier"] },
  { question: "Desecrated mod choice: Adds 2-69 lightning, Adds 7-13 fire, or +61 accuracy?", seed: true, any: ["Desecrated modifier"] },
  { question: "Buckler or targe for Parry?", seed: true, any: ["Parry (shield)", "Shield"] },
  { question: "Str/Dex Duelist: keep building armour + evasion?", seed: true, any: ["Armour", "Evasion", "Defences"] },
  {
    question: "Walking Calamity: does Elemental Armament still make sense with a pure physical talisman?",
    seed: true,
    any: ["Elemental Armament I", "Walking Calamity"],
  },
  {
    question: "Walking Calamity: is added physical on my talisman worth as much as added fire, point for point?",
    seed: true,
    any: ["Walking Calamity", "Talisman", "Damage conversion"],
  },
  {
    question: "will the Efficiency II support gem's reduced cost apply to the Glory cost of the War Banner skill",
    seed: false,
    all: ["War Banner", "Efficiency II", "Glory"],
  },
];
