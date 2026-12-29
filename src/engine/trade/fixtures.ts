import { analyzeItem } from "../analyze";
import { parseItem } from "../item/parse";
import { priceCheck } from "../market";
import { PRICE_BOW, PRICE_HELM, PRICE_UNIQUE, priceIndex } from "../market/pricefixtures";
import type { MarketCardData } from "../market/types";
import type { StatEntry } from "./client";

/** A price check card from a sample item. */
export function cardOf(text: string): MarketCardData {
  const r = priceCheck(analyzeItem(parseItem(text), priceIndex));
  if (!("card" in r)) throw new Error(JSON.stringify(r));
  return r.card;
}

export const HELM_CARD = (): MarketCardData => cardOf(PRICE_HELM);
export const BOW_CARD = (): MarketCardData => cardOf(PRICE_BOW);
export const UNIQUE_CARD = (): MarketCardData => cardOf(PRICE_UNIQUE);

/** A small stat list in the shape the site returns. */
export const STATS: StatEntry[] = [
  { id: "explicit.stat_life", text: "+# to maximum Life", type: "explicit" },
  { id: "explicit.stat_fire", text: "+#% to Fire Resistance", type: "explicit" },
  { id: "explicit.stat_cold", text: "+#% to Cold Resistance", type: "explicit" },
  { id: "explicit.stat_pdmg", text: "#% increased Physical Damage", type: "explicit" },
  { id: "explicit.stat_pdmg_local", text: "#% increased Physical Damage (Local)", type: "explicit" },
  { id: "explicit.stat_aspd", text: "#% increased Attack Speed", type: "explicit" },
  { id: "explicit.stat_aspd_local", text: "#% increased Attack Speed (Local)", type: "explicit" },
  { id: "implicit.stat_life", text: "+# to maximum Life", type: "implicit" },
  { id: "pseudo.pseudo_total_elemental_resistance", text: "+#% total Elemental Resistance", type: "pseudo" },
  { id: "pseudo.pseudo_total_life", text: "+# total maximum Life", type: "pseudo" },
  { id: "explicit.stat_cold_attacks", text: "Adds # to # Cold damage to Attacks", type: "explicit" },
  { id: "explicit.stat_mana", text: "+# to maximum Mana", type: "explicit" },
  { id: "desecrated.stat_lightning", text: "+#% to Lightning Resistance", type: "desecrated" },
  { id: "desecrated.stat_cold_attacks", text: "Adds # to # Cold damage to Attacks", type: "desecrated" },
];
