# 0027: Price estimate from the trade site (experimental)

- **Status:** proposed
- **Date:** 2026-12-15
- **Issue:** #76
- **Builds on:** [0005](0005-game-interaction-limits.md), [0018](0018-currency-rates.md), [0025](0025-market-filters.md), [0026](0026-price-check.md)
- **Replaces:** the draft rules for the trade site in PR #37 (proposed decision 0010), which that PR can be closed for. Findings: [issue #34](https://github.com/ryanf9802/poe2-companion/issues/34).

## Context

The price check of [0026](0026-price-check.md) says which filters to search on. The maintainer wants it to say what the item is worth: what to list it for, in Exalted Orbs, or Regal Orbs when under one Exalted. That needs listings. The app can't read the Market off the screen without breaking the limits of [0005](0005-game-interaction-limits.md) more than a request does, and the maintainer ruled out that route.

The only source of listings is the trade site's search and fetch endpoints (`/api/trade2/...`). **GGG doesn't document them.** Its developer docs say only documented resources are supported and that reverse-engineering other endpoints is against the Terms of Use (section 7i); sections 7c and 7f also bar bots and data-extraction tools on the website, and section 22 requires respecting call limits. Exiled Exchange 2, Awakened PoE Trade and Path of Building all use these endpoints anyway, and GGG has not named them to allow or forbid them. That is tolerance by the tools' track record, not permission.

## Decision

**Use the trade site's search and fetch endpoints, knowingly against the letter of the terms, as an experimental setting that is off by default, under strict limits.** This is a risk, not a permission: GGG could object, change or close the endpoints, or act against accounts that use tools that rely on them. The player who turns it on carries that risk, and Settings says so beside the switch.

### The setting

- "Estimate gear prices from the trade site", inside a collapsed **Experimental** section at the bottom of Settings (`tradeLookups`, default `false`, so false for new and existing settings files). Directly under it, always visible when the section is open: it uses endpoints GGG doesn't document, which their terms of use don't allow, at the player's own risk; what is sent (the item's search filters: its category and a few modifier values, nothing about the account); and that the app isn't affiliated with or endorsed by Grinding Gear Games. That text replaces a separate first-use notice.
- Read at every request, so turning it on needs no restart and turning it off stops a check in flight before its next request.
- **Off means no request of any kind to the trade site**, the stat list included, and the price check behaves as in [0026](0026-price-check.md): the filter card for gear, the live rate for currency. Nothing in the price check hints that the setting exists.
- It is not advertised: not in the README, feature lists or release notes. This record and the PR say so plainly. The aim is not to promote it, not to hide it.
- The model doesn't mention or suggest it, except when the player asks how to get gear prices: then it may say there is an experimental setting and what the catch is (the prompt says so).

### Limits (all in code, with tests)

- **Only after the player asked.** A request is made only from the Price check button, a price question typed in the box, or the model's `price_check` tool during such an answer. No timers, polling, prefetching or background retries.
- **At most 3 searches and 1 fetch of up to 10 listings per price check** (`TradeClient.begin()` throws past that). The stat list (mod text to stat id) is a separate request, made once per game version and kept on disk (`trade-stats.json` in the app's data folder).
- **Rate limits are followed, not assumed.** `X-Rate-Limit-Rules`, `-<rule>` and `-<rule>-State` are read on every response, per kind of request (search, fetch, data), and the app stays one request below each limit. A wait of up to 3 seconds is sat out inside the check; a longer one stops the check and the player is told how long. On 429 the app honours `Retry-After`, sends nothing more of that kind until then, and says "Try again in N seconds". On 401 or 403 it stops sending trade requests until the app restarts. Nothing is retried.
- **Cache:** the same item (same filters, league and game version) is answered from memory for 10 minutes.
- **Honest User-Agent:** `poe2-companion/<version> (+https://github.com/ryanf9802/poe2-companion)`. No cookies, login, `POESESSID` or browser User-Agent, and no attempt to get around a block.
- **Never trades for the player:** no whispers, no buying, nothing opened or clicked in the game. The only input is the item the clipboard already gave.
- The league is the one `exchange.ts` finds (the busiest softcore league of GGG's exchange data), so it is the trade site's league name only if the two agree: unverified (below).

### The search

From the filters `priceCheck()` already chose ([0026](0026-price-check.md)): the starting filters at their minimums, in the item's category, with the item's corrupted state, status "online", sorted by price ascending. If there are fewer than 5 results, it loosens in the order the card already gives (lower the last starting filter to the next tier down, then drop it if another starting filter remains), up to 3 searches. Uniques: by name plus the important rolls, then by name alone. A search with 5 or more results stops the loosening; with none good, the one with most results is used. The fetch takes the 10 cheapest of it. Normal and magic items say plainly there is nothing to compare ([0026](0026-price-check.md)). The player's own listing can't be excluded without logging in, so it isn't. A modifier whose text isn't in the site's stat list is left out of the search; if no starting filter can be matched there is no price.

### The estimate (pure, `src/engine/trade/estimate.ts`)

Every listing is converted to Exalted with the exchange rates of [0018](0018-currency-rates.md); a listing with no price, or in a currency with no rate, is ignored (and counted). Then:

1. **Resist price fixing.** Listings priced under 40% of the median are ignored as bait or mistakes, so a lone very cheap listing can't set the price. Why the median: it doesn't move with a single outlier, and 40% leaves real spread (a 2 to 5 range) untouched.
2. **Take the lower quartile (25th percentile) of what remains** as the suggested price. Asking prices run above sale prices, and a player who wants to sell lists near the low end of the comparable listings, not at their average. The range shown is the cheapest kept listing to the 75th percentile (not the most expensive, which is often a hopeful outlier).
3. **Round** to a sensible figure (0.1 under 1, 0.5 under 5, then 1, 5, 10, 100 as the price grows).
4. **Fewer than 3 usable listings: no price**, with the reason. Never a made-up number.
5. **Low confidence ("rough guess")** with fewer than 5 usable listings, or when the 75th percentile is more than 3 times the suggested price. A looser search is said too ("a looser match").

This rule is our judgement, not measured against real sales; it is a starting point to tune after the first live checks.

### What the player sees

One bold line: "**List it for about 3 Exalted.**" Under 1 Exalted, Regal Orbs at the live rate; from about 0.8 Divine up, Divine with the Exalted amount ("about 1.5 Divine (about 150 Exalted)"). Then "2 to 6 Exalted across 9 similar listings", plus "rough guess" when confidence is low. The filter card sits behind a "Show filters" control and is shown straight away only when there is no price (no listings, rate limited, offline, a block), with the reason. "Checking prices..." shows while it works; the panel stays usable.

### The model

`price_check` returns the same estimate. The prompt and the tool text let the model state that price and its numbers, so "is this worth selling or keeping" is answered from it, and nothing else about prices. `withoutValueJudgements` now takes the estimate: judgements of worth are allowed, but a sentence containing a price that isn't one of the estimate's own numbers is removed. With no estimate (setting off, no listings, offline) it behaves as in [0026](0026-price-check.md) and removes every judgement of worth.

### Tests and evals

Unit tests for the limiter, the client (User-Agent, no cookies, 3+1 request budget, 429, 403, off, stat cache on disk), the searches, the estimate and the service (cache, loosening). The hidden app test uses a fake trade client for: normal, cheap (Regal Orbs), expensive (Divine), no listings, rate limited and setting off, with no request leaving the test. Eval cases use recorded listings (`evals/trade/`), never live ones. `scripts/trade-try.ts` is a by-hand live check: it prints the requests, the rate-limit headers and the estimate.

## Not verified live

The first live check has to confirm these (the endpoint shapes come from public tool code and PoB, not from GGG or from a request made by us):

- Search is `POST /api/trade2/search/poe2/<league>`, fetch is `GET /api/trade2/fetch/<ids>?query=<id>&realm=poe2`, and the stat list is `GET /api/trade2/data/stats`, with the response shapes used here (`id`, `result`, `total`; `listing.price.amount` and `.currency`; `result[].entries[].id/text/type`).
- That the exchange's league name is the trade site's league name for PoE2.
- Category ids (`armour.helmet` and so on), the `rarity`/`corrupted` option values, `status.option: "online"` and `sort: {price: "asc"}`.
- The wording of the stat texts against ours (`+# to maximum Life`), and how local ("(Local)") and global stats are told apart.
- The currency ids in listings (`exalted`, `divine`, `regal`, `chaos`...); any other id is left unpriced.
- The rate-limit header names and the numbers for search and fetch.
- That `sort price asc` on the fetched 10 gives a fair "lower part" when there are hundreds of results.

## Consequences

- A player who turns it on risks what GGG's terms say about undocumented endpoints. The code keeps requests few, identified and rate-limit-abiding to keep that risk as small as a tool using these endpoints can make it, but doesn't remove it. If GGG objects or changes the endpoints, the setting is removed or the lookup is turned off in a release, and the price check falls back to the card.
- No remote kill switch is built (draft 0010 proposed one with the data release). It would need a data flag read at startup: a later change if wanted.
- The estimate rests on asking prices of the cheapest listings, so it is a guide for listing, not a valuation, and the line says "rough guess" when thin.
- Nothing changes for players who leave the setting off.
