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

Each search asks for items **at least as good as this one**, in the item's category, non-unique for rares (`type_filters.rarity: nonunique`), with the item's corrupted state, one listing per seller (`trade_filters.collapse: true`), sorted by price ascending. So the cheapest results are the ceiling a buyer would pay for the item. At most three searches, in this order, stopping at the first with 5 or more results (else the one with the most results is used):

1. **Instant buyout only** (`status: securable`; "online" would mean in person only).
2. **Instant buyout or in person** (`available`), the same stats, only when there are too few.
3. **A looser match**, `available`: weapons ask for 80% of the item's DPS instead of 90%; armour pieces for 70% of the main defence instead of 80%; other items lower the last starting filter to the next tier (or drop it if another remains). A minimum is lowered, never dropped. For a **corrupted** item this last search also ignores corruption, and the answer says "including uncorrupted ones".

What is compared:

- **The item's own numbers** are read from the lines the copy displays (Physical Damage, Elemental Damage, Attacks per Second, Armour, Evasion Rating, Energy Shield), not from our model, because the site uses displayed values: quality, runes and a unique's own modifiers are in them. The model is the fallback only when a line is missing. The card's facts line shows the same numbers and says "(as shown on the item)" when they come from the displayed lines.
- **Weapons:** DPS (`equipment_filters.dps`, or `pdps`/`edps` when that kind is at least 80% of the item's DPS), at 90% of the item's own, plus only the card's starting modifiers that DPS doesn't capture (skill levels, critical chance...), never physical or elemental damage, attack speed or added damage. 
- **Armour pieces:** the card's starting filters, plus each defence that is at least half of the item's best one (`ar`, `ev`, `es`) at 80% of the item's own.
- **Jewellery, belts:** the card's starting filters.
- **Uniques:** by name plus the important rolls, then by name alone.
- Normal and magic items say plainly there is nothing to compare ([0026](0026-price-check.md)). The player's own listing can't be excluded without logging in, so it isn't. A modifier whose text isn't in the site's stat list is left out; if no starting filter can be matched and there is no DPS or defence, there is no price.

How the site normalises quality in its `dps`, `pdps` and `ar` figures is unverified; the second check suggests it uses the displayed values, which is what is compared now.

### The estimate (pure, `src/engine/trade/estimate.ts`)

The fetch takes the 10 cheapest of the best search. Every listing is converted to Exalted with the exchange rates of [0018](0018-currency-rates.md); a listing with no price, or in a currency with no rate, is ignored (and counted). Then:

1. **Isolated bait only.** The cheapest listing is dropped only when it is far below the next one up (under 40% of it), and at most one listing in five (none under 5 listings) is dropped this way. Two or more cheap listings close together are the market, and being under the median is never a reason. This replaces an earlier rule (anything under 40% of the median) that threw away real cheap listings on the first live check.
2. **Suggest the low end of the cheapest ten**: the 25th percentile of what remains. The searches ask for items at least as good as this one, so the cheapest results are the ceiling a buyer would pay, and asking prices run above sale prices. The range is the cheapest kept listing to the 75th percentile.
3. **Too scattered, no price.** If the 75th percentile is more than 10 times the suggestion (for example 5, 8, 200, 300, 600), the answer is "no price: priced too far apart" rather than a number in the middle of nowhere.
4. **Round** to a sensible figure (0.1 under 1, 0.5 under 5, then 1, 5, 10, 100).
5. **Fewer than 3 usable listings: no price**, with the reason. Never a made-up number.
6. **Rough guess** with fewer than 5 usable listings, a spread above 3 times (75th percentile over the suggestion), a looser search (results then include worse items, and the line says so) or ignored corruption.
7. **The site's total** is shown when larger than the sample: "from the cheapest 10 of 84 similar listings".

This rule is our judgement, not measured against real sales; tune it with more live checks.

### What the player sees

One bold line: "**List it for about 3 Exalted.**" Under 1 Exalted, Regal Orbs at the live rate; from about 0.8 Divine up, Divine with the Exalted amount ("about 1.5 Divine (about 150 Exalted)"). Then "2 to 6 Exalted across 9 similar listings", plus "rough guess" when confidence is low. The filter card sits behind a "Show filters" control and is shown straight away only when there is no price (no listings, rate limited, offline, a block), with the reason. "Checking prices..." shows while it works; the panel stays usable.

### The model

`price_check` returns the same estimate. The prompt and the tool text let the model state that price and its numbers, so "is this worth selling or keeping" is answered from it, and nothing else about prices. `withoutValueJudgements` now takes the estimate: judgements of worth are allowed, but a sentence containing a price that isn't one of the estimate's own numbers is removed. With no estimate (setting off, no listings, offline) it behaves as in [0026](0026-price-check.md) and removes every judgement of worth.

### Tests and evals

Unit tests for the limiter, the client (User-Agent, no cookies, 3+1 request budget, 429, 403, off, stat cache on disk), the searches, the estimate and the service (cache, loosening). The hidden app test uses a fake trade client for: normal, cheap (Regal Orbs), expensive (Divine), no listings, rate limited and setting off, with no request leaving the test. Eval cases use recorded listings (`evals/trade/`), never live ones. `scripts/trade-try.ts` is a by-hand live check: it prints the requests, the rate-limit headers and the estimate.

## Confirmed by the first live check, and still open

The maintainer's first live check (a corrupted level 45 rare two-hand sword) confirmed the endpoints, the `poe2` realm segment, the response shapes, the league name, the category ids, the stat ids and the rate-limit headers. The Ip rule for search was `5:10:60,15:60:300,30:300:1800,600:21600:3600` and for fetch `12:4:10,16:12:300,50:300:300,1000:21600:1800`, which the limiter follows from the headers rather than from these numbers. That check also showed the first estimate rule was unusable, hence the changes above. Still to confirm:

- The filter ids and values added since (`equipment_filters` `dps`/`pdps`/`edps`/`ar`/`ev`/`es`, `status` `securable`/`available`, `trade_filters.collapse`, `rarity` `nonunique`) come from the site's own filter list (`/data/filters`, read once by the maintainer), not from a response to our queries.
- Whether the 90%/80% shares find comparable items in practice, and whether the cheapest ten is a fair sample.

### Second live check

With the searches and the estimate as above, the maintainer checked two items again: a rare two-hand sword (Bramble Needle) was estimated at about 2 Exalted, range 1 to 3, from the cheapest 10 of 2,934 similar listings, every listing's pdps at 228 or more; a unique helmet (The Vile Knight) at about 1 Exalted, from the cheapest 10 of 2,785. Both were judged sensible. Two things came out of it:

- The fetch response's `item.extended` holds `dps`, `pdps`, `edps`, `ar` and `ev` (and presumably `es`).
- The item's own numbers had come from our model, not the item as displayed: the sword shows 125-260 physical at 1.45 attacks per second (279 pdps) but was compared at 250.9, and the helmet shows 190 armour and 170 evasion (the site's listings of it show 190-229 and 170-206) where the model said 110 and 98. They now come from the displayed lines (see above). Trimmed fetch shapes, with no seller, account or listing ids, are kept as test fixtures (`src/engine/trade/testdata/fetch-shapes.json`).

## Consequences

- A player who turns it on risks what GGG's terms say about undocumented endpoints. The code keeps requests few, identified and rate-limit-abiding to keep that risk as small as a tool using these endpoints can make it, but doesn't remove it. If GGG objects or changes the endpoints, the setting is removed or the lookup is turned off in a release, and the price check falls back to the card.
- No remote kill switch is built (draft 0010 proposed one with the data release). It would need a data flag read at startup: a later change if wanted.
- The estimate rests on asking prices of the cheapest listings, so it is a guide for listing, not a valuation, and the line says "rough guess" when thin.
- Nothing changes for players who leave the setting off.
