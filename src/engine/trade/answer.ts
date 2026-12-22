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
  if (outcome.kind === "estimate" || outcome.kind === "asking") {
    return { text: `**${outcome.headline}**\n\n${outcome.detail}\n\n[[market:p1]]`, components: { "market:p1": { ...card, collapsed: true } } };
  }
  return { text: `**No price: ${outcome.reason}.**\n\n${priceHeadline(card)}\n\n[[market:p1]]`, components: { "market:p1": card } };
}

/** The exchange's own wording when it has no market for the item: not a failure to reach it. */
export const NOT_LISTED = /^(Nobody traded|No currency called)/;

export interface CurrencyAnswer {
  text: string;
  components: Record<string, MarketCardData>;
  outcome?: PriceOutcome;
}

/**
 * Currency, runes, soul cores, essences, omens: the exchange's rate when it lists the item. When it doesn't, the trade site is
 * searched by name (lookups on) or the card says what to search for (lookups off). `rate` returns the exchange's text, or throws.
 */
export async function priceCurrency(base: InstantPrice, rate: () => Promise<string>, service?: PriceService): Promise<CurrencyAnswer> {
  try {
    return { text: `**${await rate()}**`, components: {} };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    const card = base.fallback;
    if (!card || !NOT_LISTED.test(message)) return { text: `**Can't reach the currency exchange.** ${message}`.trim(), components: {} };
    const asCard: InstantPrice = { text: `**${priceHeadline(card)}**\n\n[[market:p1]]`, components: { "market:p1": card } };
    const priced = await withEstimate(asCard, service);
    return { text: priced.answer.text, components: priced.answer.components, ...(priced.outcome ? { outcome: priced.outcome } : {}) };
  }
}
