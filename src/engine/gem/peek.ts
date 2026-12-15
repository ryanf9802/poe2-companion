import { levelText, requirementsText } from "./describe";
import type { ParsedGem } from "./types";

/** What the small gem card shows for a hovered gem. */
export interface GemPeek {
  name: string;
  kind: "skill" | "support" | "unknown";
  tags: string[];
  level?: string;
  quality?: number;
  cost?: string;
  reservation?: string;
  sockets?: number;
  requires: string;
  weapons: string[];
  description?: string;
}

export function gemPeek(gem: ParsedGem): GemPeek {
  return {
    name: gem.name,
    kind: gem.kind,
    tags: gem.tags,
    ...(levelText(gem) ? { level: levelText(gem)!.replace(/^level /, "") } : {}),
    ...(gem.quality !== undefined ? { quality: gem.quality } : {}),
    ...(gem.cost ? { cost: gem.cost } : {}),
    ...(gem.reservation ? { reservation: gem.reservation } : {}),
    ...(gem.kind === "skill" ? { sockets: gem.supportSockets } : {}),
    requires: requirementsText(gem),
    weapons: gem.weapons,
    ...(gem.description ? { description: gem.description } : {}),
  };
}
