import data from "./advice.json";

// Facts for filter and build guide setup questions. They live in advice.json with their sources and the date they were checked
// (principle 3), not in the prompt.

/** A stage of play with the strictness levels that suit it. Character level is the stand-in for the stage. */
export interface Stage {
  id: string;
  label: string;
  from: number;
  to: number;
  /** The levels (inclusive) that suit this stage. */
  fitsFrom: number;
  fitsTo: number;
  /** The level to suggest when the current one doesn't suit. */
  recommend: number;
  recommendText: string;
  avoid: string;
  basis: string;
}

export interface FilterAdvice {
  checked: string;
  gameVersion: string;
  sources: string[];
  strictness: {
    scale: Array<{ level: number; label: string; shows: string }>;
    stages: Stage[];
    stageNote: string;
    rule: string;
    scaleOf: string;
  };
  fit: {
    nameTags: Record<string, string>;
    nameSuffix: string;
    nameNote: string;
    links: Array<{ what: string; url: string; source: string; checked: string }>;
    steps: { online: string[]; local: string[] };
    official: Array<{ claim: string; source: string; checked: string }>;
    community: Array<{ claim: string; source: string; checked: string }>;
    communityNote: string;
    unconfirmed: string[];
    general: string[];
  };
  install: string[];
  menuNote: string;
  buildGuides: string[];
}

export const FILTER_ADVICE: FilterAdvice = data;

/** The stage for a character level (the last stage for a level beyond the table). */
export function strictnessFor(level: number): Stage {
  const rows = FILTER_ADVICE.strictness.stages;
  return rows.find((r) => level >= r.from && level <= r.to) ?? (level < rows[0]!.from ? rows[0]! : rows.at(-1)!);
}

export type AdviceTopic = "setup" | "build_guides";

/** The facts for a setup question, as the model's text. `level` is the character's, when known. */
export function adviceFacts(topic: AdviceTopic, level?: number): string {
  const a = FILTER_ADVICE;
  const src = `Sources, checked ${a.checked} for game version ${a.gameVersion}: ${a.sources.join("; ")}.`;
  if (topic === "build_guides") return [`Build guides in the game. ${src}`, ...a.buildGuides.map((l) => `- ${l}`)].join("\n");
  const rows = a.strictness.scale.map((s) => `- ${s.level} ${s.label}: ${s.shows}`);
  const pick = level !== undefined ? strictnessFor(level) : undefined;
  return [
    `Item filter setup. ${src}`,
    `Strictness (${a.strictness.scaleOf}):`,
    ...rows,
    a.strictness.rule,
    pick ? `For a level ${level} character (${pick.label}): recommend ${pick.recommendText}. Avoid: ${pick.avoid}. ${pick.basis} ${a.strictness.stageNote}` : `The character's level isn't known: give the rule, or ask the level.`,
    "Getting a filter into the game:",
    ...a.install.map((l) => `- ${l}`),
    `Note: ${a.menuNote}`,
  ].join("\n");
}
