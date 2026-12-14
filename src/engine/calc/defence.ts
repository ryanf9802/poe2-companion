import type { BaseProps } from "../data/types";
import type { LocalStats } from "./weapon";

export interface DefenceResult {
  armour: number;
  evasion: number;
  energyShield: number;
  working: string[];
}

const stat = (s: LocalStats, id: string): number => s[id] ?? 0;

/**
 * Local defences on armour pieces: (base + flat) × (1 + % increased + quality).
 * Hybrid "% increased Armour and Evasion" style mods apply to each defence they name.
 */
export function defences(base: BaseProps, local: LocalStats, quality: number): DefenceResult {
  const both = {
    ae: stat(local, "local_armour_and_evasion_+%"),
    aes: stat(local, "local_armour_and_energy_shield_+%"),
    ees: stat(local, "local_evasion_and_energy_shield_+%"),
    all: stat(local, "local_armour_and_evasion_and_energy_shield_+%"),
  };

  const armourInc = stat(local, "local_physical_damage_reduction_rating_+%") + both.ae + both.aes + both.all;
  const evasionInc = stat(local, "local_evasion_rating_+%") + both.ae + both.ees + both.all;
  const esInc = stat(local, "local_energy_shield_+%") + both.aes + both.ees + both.all;

  const calc = (name: string, baseValue: number | undefined, flat: number, inc: number, working: string[]): number => {
    if (!baseValue && !flat) return 0;
    const value = Math.round(((baseValue ?? 0) + flat) * (1 + (inc + quality) / 100));
    working.push(`${name}: (base ${baseValue ?? 0} + flat ${flat}) × (1 + ${inc}% increased + ${quality}% quality) = ${value}`);
    return value;
  };

  const working: string[] = [];
  return {
    armour: calc("Armour", base.armour, stat(local, "local_base_physical_damage_reduction_rating"), armourInc, working),
    evasion: calc("Evasion", base.evasion, stat(local, "local_base_evasion_rating"), evasionInc, working),
    energyShield: calc("Energy Shield", base.energyShield, stat(local, "local_energy_shield"), esInc, working),
    working,
  };
}
