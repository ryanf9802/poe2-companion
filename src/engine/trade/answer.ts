import { priceHeadline, type InstantPrice } from "../market";
import type { MarketCardData } from "../market/types";
import type { PriceOutcome, PriceService } from "./service";

// Decision 0027. The price check answer with a price on top: the bold line, one detail line, and the filters behind "Show filters".
// With no price (no listings, rate limited, offline) the reason comes first and the filters show straight away.
// With lookups off nothing changes: the card and its headline, as before.

export interface PricedAnswer {
  answer: InstantPrice;
  outcome?: PriceOutcome;
}

export async function withEstimate(base: InstantPrice, service: PriceService | undefined): Promise<PricedAnswer> {
  const card = base.components["market:p1"];
  if (!service || !card || card.type !== "market") return { answer: base };
  const outcome = await service.check(card);
  return { answer: applyOutcome(base, card, outcome), outcome };
}

export function applyOutcome(base: InstantPrice, card: MarketCardData, outcome: PriceOutcome): InstantPrice {
  if (outcome.kind === "off") return base;
  if (outcome.kind === "estimate") {
    return { text: `**${outcome.headline}**\n\n${outcome.detail}\n\n[[market:p1]]`, components: { "market:p1": { ...card, collapsed: true } } };
  }
  return { text: `**No price: ${outcome.reason}.**\n\n${priceHeadline(card)}\n\n[[market:p1]]`, components: { "market:p1": card } };
}
