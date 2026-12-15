import type { BaseProps } from "../data/types";

/** Local stats on a weapon, summed across its mods, keyed by stat id. */
export type LocalStats = Record<string, number>;

export interface DamageRange {
  min: number;
  max: number;
}

export interface WeaponResult {
  physical: DamageRange;
  elemental: Record<"fire" | "cold" | "lightning", DamageRange>;
  attacksPerSecond: number;
  physicalDps: number;
  elementalDps: number;
  totalDps: number;
  /** How each number was produced, for display and for the model to quote. */
  working: string[];
}

const ELEMENTS = ["fire", "cold", "lightning"] as const;

const stat = (s: LocalStats, id: string): number => s[id] ?? 0;

/**
 * Weapon damage from its base and local mods. PoE2 rules: flat added physical
 * is added to the base, then % increased physical damage and quality scale it
 * additively. Results are rounded the way the item tooltip shows them.
 */
export function weaponDamage(base: BaseProps, local: LocalStats, quality: number): WeaponResult {
  const working: string[] = [];
  const baseMin = base.physMin ?? 0;
  const baseMax = base.physMax ?? 0;
  const flatMin = stat(local, "local_minimum_added_physical_damage");
  const flatMax = stat(local, "local_maximum_added_physical_damage");
  const increased = stat(local, "local_physical_damage_+%");
  const multiplier = 1 + (increased + quality) / 100;

  const physical = {
    min: Math.round((baseMin + flatMin) * multiplier),
    max: Math.round((baseMax + flatMax) * multiplier),
  };
  working.push(
    `Physical: (base ${baseMin}-${baseMax} + flat ${flatMin}-${flatMax}) × (1 + ${increased}% increased + ${quality}% quality) = ${physical.min}-${physical.max}`,
  );

  const elemental = {} as WeaponResult["elemental"];
  for (const el of ELEMENTS) {
    elemental[el] = {
      min: stat(local, `local_minimum_added_${el}_damage`),
      max: stat(local, `local_maximum_added_${el}_damage`),
    };
    if (elemental[el].max > 0) working.push(`${capitalise(el)}: ${elemental[el].min}-${elemental[el].max}`);
  }

  const baseAps = base.attackTime ? 1000 / base.attackTime : 0;
  const speed = stat(local, "local_attack_speed_+%");
  const attacksPerSecond = round2(baseAps * (1 + speed / 100));
  working.push(`Attacks per second: ${round2(baseAps)} × (1 + ${speed}%) = ${attacksPerSecond}`);

  const physicalDps = avg(physical) * attacksPerSecond;
  const elementalDps = ELEMENTS.reduce((sum, el) => sum + avg(elemental[el]) * attacksPerSecond, 0);
  const totalDps = physicalDps + elementalDps;
  working.push(
    `DPS: physical ${round1(physicalDps)} + elemental ${round1(elementalDps)} = ${round1(totalDps)}`,
  );

  return { physical, elemental, attacksPerSecond, physicalDps, elementalDps, totalDps, working };
}

/** Parse "54-106" into a range. */
export function parseRange(value: string | undefined): DamageRange | undefined {
  const m = value ? /(\d+)\s*-\s*(\d+)/.exec(value) : null;
  return m ? { min: Number(m[1]), max: Number(m[2]) } : undefined;
}

const avg = (r: DamageRange): number => (r.min + r.max) / 2;
const round1 = (n: number): number => Math.round(n * 10) / 10;
const round2 = (n: number): number => Math.round(n * 100) / 100;
const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
