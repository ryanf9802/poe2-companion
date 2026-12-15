import type { ParsedGem } from "./types";

/** "level 14 (13 gem +1 bonus)" */
export function levelText(g: ParsedGem): string | undefined {
  if (g.level === undefined) return undefined;
  return g.bonusLevels && g.gemLevel !== undefined ? `level ${g.level} (${g.gemLevel} gem ${g.bonusLevels > 0 ? "+" : ""}${g.bonusLevels} bonus)` : `level ${g.level}`;
}

export function requirementsText(g: ParsedGem): string {
  const r = g.requirements;
  const bits = [r.level !== undefined ? `level ${r.level}` : "", r.str ? `${r.str} Str` : "", r.dex ? `${r.dex} Dex` : "", r.int ? `${r.int} Int` : ""].filter(Boolean);
  return bits.join(", ");
}

/** What the AI is told about a gem the player hovers: the parsed details plus the game's description. */
export function gemFacts(g: ParsedGem, owned?: { supports: string[] }): string {
  const lines: string[] = [];
  lines.push(`${g.name} (${g.kind === "support" ? "support gem" : g.kind === "skill" ? "skill gem" : "gem"})`);
  if (g.tags.length) lines.push(`Tags: ${g.tags.join(", ")}`);
  const stats = [
    levelText(g),
    g.quality !== undefined ? `quality ${g.quality}%` : "",
    g.cost ? `cost ${g.cost}` : "",
    g.reservation ? `reserves ${g.reservation}` : "",
    g.kind === "skill" ? `${g.supportSockets} support socket${g.supportSockets === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  if (stats.length) lines.push(stats.join(", "));
  const req = requirementsText(g);
  if (req || g.weapons.length) lines.push(`Requires: ${[req, g.weapons.length ? `weapon: ${g.weapons.join(" or ")}` : ""].filter(Boolean).join("; ")}`);
  if (g.description) lines.push(`Description: ${g.description}`);
  const more = g.details.join(" ").slice(0, 700);
  if (more) lines.push(`More: ${more}`);
  if (owned) lines.push(owned.supports.length ? `The player has this skill saved, with supports: ${owned.supports.join(", ")}.` : "The player has this skill saved, with no supports recorded.");
  return lines.join("\n");
}
