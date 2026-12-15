import type { Listing, SearchResponse, StatEntry, TradeApi } from "./client";
import { PriceService } from "./service";

/**
 * Listings recorded earlier, for eval cases (decision 0027): the same answer every time, no request to the trade site.
 * The searches are not interpreted: every search returns the recorded listings, so a case checks the estimate and the answer, not the site.
 */
export interface RecordedTrade {
  league: string;
  /** How many Exalted one of each currency is worth, by name, as the exchange said when recorded. */
  rates: Record<string, number>;
  /** The stat list entries the item's modifiers match: { id, text }. */
  stats: Array<{ id: string; text: string }>;
  /** Asking prices as the site gave them. Omit the price for an unpriced listing. */
  listings: Array<{ amount?: number; currency?: string }>;
}

export function recordedApi(r: RecordedTrade): TradeApi {
  const listings: Listing[] = r.listings.map((l, i) => ({ id: `r${i}`, ...(l.amount && l.currency ? { price: { amount: l.amount, currency: l.currency } } : {}) }));
  return {
    stats: async (): Promise<StatEntry[]> => r.stats.map((s) => ({ ...s, type: "explicit" })),
    begin: () => ({
      search: async (): Promise<SearchResponse> => ({ id: "recorded", total: listings.length, result: listings.map((l) => l.id) }),
      fetch: async () => listings,
    }),
  };
}

export const recordedService = (r: RecordedTrade): PriceService =>
  new PriceService({ api: recordedApi(r), enabled: () => true, league: async () => r.league, exaltedPer: async (c) => r.rates[c] });
