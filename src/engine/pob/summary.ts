import type { PobItem, PobSkill } from "./build";
import type { FoundBuild } from "./select";

// The build as the model is told it, in the <character> block (decision 0036). Names and the lines PoB saved; no maths.

export interface PassiveName {
  name: string;
  /** "keystone", "notable", "choice option", "small"... as the game tables have it. */
  kind: string;
  /** The ascendancy it belongs to, or "" for the main tree. */
  area: string;
}

const MAX_NOTABLES = 40;
const MAX_MODS = 10;
const MAX_JEWELS = 8;

export function ageText(savedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - savedAt) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / (24 * 60))} days ago`;
}

export const buildTitle = (f: FoundBuild): string => (f.pasted ? "a PoB code the player pasted" : `the PoB build "${f.name}"`);

const SLOT_NAMES: Record<string, string> = { "Weapon 1": "Weapon", "Weapon 2": "Off hand", "Weapon 1 Swap": "Weapon (second set)", "Weapon 2 Swap": "Off hand (second set)" };

function itemText(item: PobItem, withMods = true): string {
  const name = item.title ? `${item.title}, ${item.base}` : item.base;
  // A unique's modifiers are in the game data under its name, and PoB saves them with roll ranges, so only its name is sent.
  const mods = withMods && item.rarity !== "UNIQUE" && item.rarity !== "RELIC" ? item.mods.slice(0, MAX_MODS) : [];
  return `${name} (${item.rarity.toLowerCase()})${mods.length ? `: ${mods.join("; ")}` : ""}`;
}

function skillLines(skills: PobSkill[]): string[] {
  const gem = (g: PobSkill["gems"][number]): string => `${g.name} (level ${g.level})`;
  const linked: string[] = [];
  const alone: string[] = [];
  for (const s of [...skills].sort((a, b) => Number(b.main) - Number(a.main))) {
    const actives = s.gems.filter((g) => !g.support);
    const supports = s.gems.filter((g) => g.support).map((g) => g.name);
    if (supports.length || s.main) linked.push(`- ${actives.map(gem).join(", ") || "(no active skill)"}${s.main ? " [main]" : ""}${supports.length ? ` supported by ${supports.join(", ")}` : ", no supports"}`);
    else alone.push(...actives.map((g) => g.name));
  }
  return [...(linked.length || alone.length ? ["Skills:", ...linked] : []), ...(alone.length ? [`- Without supports: ${[...new Set(alone)].join(", ")}`] : [])];
}

/** The <character> block: what it held already (the player's line, the logged character), then the build. */
export const withBuild = (block: string | undefined, build: string | undefined): string | undefined => [block, build].filter(Boolean).join("\n") || undefined;

export function buildSummary(found: FoundBuild, passive: (id: number) => PassiveName | undefined, now: number): string {
  const b = found.build;
  const out = [
    `From ${buildTitle(found)}, ${found.pasted ? "pasted" : "saved"} ${ageText(found.savedAt, now)}. It may be out of date; when your advice rests on it, say which build and how old it is.`,
    `Build class: ${[b.className, b.ascendancy].filter(Boolean).join(" / ") || "not set"}, level ${b.level}`,
    ...skillLines(b.skills),
  ];
  const gear = b.gear.map((g) => `- ${SLOT_NAMES[g.slot] ?? g.slot}: ${itemText(g.item, !/^(Flask|Charm)/.test(g.slot))}`);
  if (gear.length) out.push("Gear:", ...gear);
  if (b.jewels.length) out.push("Jewels:", ...b.jewels.slice(0, MAX_JEWELS).map((j) => `- ${itemText(j)}`));

  const passives = b.nodes.flatMap((n) => passive(n) ?? []);
  const names = (list: PassiveName[]): string[] => [...new Set(list.map((p) => p.name))];
  const ascendancy = names(passives.filter((p) => p.area && p.kind !== "small" && p.kind !== "ascendancy start"));
  const keystones = names(passives.filter((p) => !p.area && p.kind === "keystone"));
  const notables = names(passives.filter((p) => !p.area && p.kind === "notable"));
  if (ascendancy.length) out.push(`Ascendancy passives: ${ascendancy.join(", ")}`);
  if (keystones.length) out.push(`Keystones: ${keystones.join(", ")}`);
  if (notables.length) out.push(`Notable passives: ${notables.slice(0, MAX_NOTABLES).join(", ")}${notables.length > MAX_NOTABLES ? `, and ${notables.length - MAX_NOTABLES} more` : ""}`);
  return out.join("\n");
}
