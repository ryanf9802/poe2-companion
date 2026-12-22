import type { ActiveFilter, BlockRef, Candidate, Evaluation, FilterItem } from "./types";

// The model's facts: what filter the player is on, and what it does to one item.

const WORDS = { show: "SHOWN", hide: "HIDDEN", minimal: "SHOWN SMALL (a Minimal block)", unknown: "can't be settled" } as const;
const VERBS = { show: "SHOWS", hide: "HIDES", minimal: "shows small (a Minimal block)", unknown: "can't be settled for" } as const;

const clip = (s: string, n = 140): string => (s.length > n ? `${s.slice(0, n)}...` : s);
const MAX_CANDIDATES = 8;

export function describeActive(a: ActiveFilter): string {
  if (a.status !== "ok") return [`No filter to read (${a.status}).`, ...a.notes].join("\n");
  const bits = [
    a.source === "online" ? "online filter (followed on pathofexile.com)" : "local filter file",
    a.strictness ? `strictness ${a.strictness.label ?? a.strictness.raw}${a.strictness.level !== undefined ? ` (${a.strictness.level} of 6)` : ""}` : undefined,
    a.style ? `style ${a.style}` : undefined,
    a.filterVersion ? `filter version ${a.filterVersion}` : undefined,
    a.version && a.version !== a.filterVersion ? `for game version ${a.version}` : undefined,
    a.updated ? `last updated ${a.updated}` : undefined,
    a.author ? `by ${a.author}` : undefined,
    a.filterType ? `type ${a.filterType}` : undefined,
  ].filter(Boolean);
  return [`Active filter: "${a.name}" (${bits.join(", ")}). File: ${a.file}.`, a.loadedOk ? "The game reports it loaded it successfully." : "", ...a.notes.map((n) => `Warning: ${n}`)].filter(Boolean).join("\n");
}

function blockText(b: BlockRef): string {
  const where = [b.section, b.tag].filter(Boolean).join(" / ");
  return `${b.kind} block at line ${b.line}${where ? ` [${where}]` : ""}`;
}

function conditions(b: BlockRef): string {
  return b.conditions.length ? `conditions: ${b.conditions.slice(0, 8).map((c) => clip(c)).join("; ")}${b.conditions.length > 8 ? "; ..." : ""}` : "no conditions";
}

function candidateText(c: Candidate): string {
  if (c.block.line === 0) return `- ${c.block.tag} -> ${WORDS.show}`;
  return `- ${blockText(c.block)} would make it ${c.outcome === "unknown" ? "unknown" : WORDS[c.outcome]}; ${conditions(c.block)}${c.unknown.length ? `. Can't be read: ${c.unknown.map((u) => clip(u, 200)).join(" | ")}` : ""}`;
}

/** One item against the active filter, as the model's facts. */
export function describeEvaluation(a: ActiveFilter, fi: FilterItem, e: Evaluation, areaLevel: number | undefined): string {
  const it = fi.item;
  const name = it.name ?? it.baseType;
  const lines = [
    describeActive(a),
    `Item: ${name}${it.name && it.baseType ? ` (${it.baseType})` : ""}, ${it.rarity || "unknown rarity"}, class ${it.itemClass || "unknown"}${it.itemLevel !== undefined ? `, item level ${it.itemLevel}` : ""}. Area level: ${areaLevel !== undefined ? `${areaLevel} (from the game log, where the player is now)` : "not known"}.`,
  ];
  if (e.certain) {
    lines.push(`Result: the filter ${e.defaulted ? "has no block for it, so the game shows it as it comes" : `${VERBS[e.outcome]} it`}.`);
    if (e.decidedBy) lines.push(`Decided by the ${blockText(e.decidedBy)}; ${conditions(e.decidedBy)}. All of them match this item.`, e.decidedBy.actions.length ? `Its actions: ${e.decidedBy.actions.slice(0, 6).join("; ")}.` : "");
    if (e.alsoMatched.length) lines.push(`Also matched, with Continue (style only; the block above decides): ${e.alsoMatched.map(blockText).join("; ")}.`);
    if (e.stylingOnly.length) lines.push(`Blocks that might also restyle it but can't be settled, which don't change whether it shows: ${e.stylingOnly.map((c) => `line ${c.block.line}`).join(", ")}.`);
  } else {
    lines.push(e.outcome === "unknown" ? "Result: CAN'T TELL. Blocks that decide this use conditions the app can't read from a copied item, and they disagree. Don't state a definite answer; say what it depends on." : `Result: the item would be ${WORDS[e.outcome]} either way, but which block decides it can't be settled.`);
    lines.push("The possible deciding blocks, first one the game would reach first:", ...e.candidates.slice(0, MAX_CANDIDATES).map(candidateText), ...(e.candidates.length > MAX_CANDIDATES ? [`- and ${e.candidates.length - MAX_CANDIDATES} more blocks later in the filter`] : []));
  }
  lines.push("A copied item doesn't hold everything a filter can test; the app reads the filter's text and applies the game's matching rules, it doesn't ask the game.");
  return lines.filter(Boolean).join("\n");
}
