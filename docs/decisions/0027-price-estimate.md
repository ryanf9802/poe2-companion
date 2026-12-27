# 0027: Price estimate from the trade site (experimental)

- **Status:** proposed
- **Date:** 2026-12-15
- **Issue:** #76, amended for magic items, thin markets and a price the player sees, and #146 (below)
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

- **Only after the player asked.** A request is made only from a typed price request ([0026](0026-price-check.md)), a price question typed in the box, or the model's `price_check` tool during such an answer. No timers, polling, prefetching or background retries.
- **At most 3 searches and 1 fetch of up to 10 listings per price check** (`TradeClient.begin()` throws past that). The stat list (mod text to stat id) is a separate request, made once per game version and kept on disk (`trade-stats.json` in the app's data folder).
- **Rate limits are followed, not assumed.** `X-Rate-Limit-Rules`, `-<rule>` and `-<rule>-State` are read on every response, per kind of request (search, fetch, data), and the app stays one request below each limit. A wait of up to 3 seconds is sat out inside the check; a longer one stops the check and the player is told how long ("Too many price checks in a short time" when it is this app's own spacing, "The trade site is rate limiting this app" when the server said to wait). Hits the server counts in a longer window than ours (earlier sessions, a shared address) are placed just outside the next shorter window, so they can't fill it. On 429 the app honours `Retry-After`, sends nothing more of that kind until then, and says "Try again in N seconds". On 401 or 403 it stops sending trade requests until the app restarts. Nothing is retried.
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
- **Uniques:** by name and base type (amended below).
- Every other kind of item (normal, magic, gems, waystones, stackables...) is searched as in "Every item a player can list" below. The player's own listing can't be excluded without logging in, so it isn't. A modifier whose text isn't in the site's stat list is left out; if no starting filter can be matched and there is no DPS or defence, there is no price.

How the site normalises quality in its `dps`, `pdps` and `ar` figures is unverified; the second check suggests it uses the displayed values, which is what is compared now.

### Every item a player can list

A price that is only offered for gear is useless for a magic flask, a gem or a rune that is worth listing. Each kind has a plain way of being asked, still at most 3 searches and 1 fetch, still "at least as good as this one". The card (`MarketCardData.trade`) holds what a search needs beyond its rows: the base type or name (`type`), the site's own category id, the rarity and the plain properties that matter. The ids and options below come from the site's own filter list (`/data/filters`, read once by the maintainer, not from a response to our queries).

| Item | Searched by | If there are too few results |
|---|---|---|
| **Magic item** (flask, charm, jewel; gear only as the second opinion, see "Amended: magic gear") | `query.type` = its base type, with the prefix and suffix names taken out (`splitMagicName`: the advanced copy's affix names, the game data's base, or the game's naming for flasks, charms and jewels); rarity `magic`; its own modifiers, each with a minimum a little under its roll (90%, rounded down) | the buyout-or-in-person search lowers the less important modifier to 70%; the third drops it. With one modifier: the same search twice, then lowered |
| **Rare of a kind the game data has no bases for** (jewel, tablet, waystone) | the same, with rarity `nonunique`; waystones by their tier or higher (`map_tier`) instead of a type | as above; tablets and waystones drop all modifiers last and keep the base type or tier |
| **Normal item** | `query.type` = its base type, rarity `normal`, and at least its item level, quality and rune sockets (`rune_sockets`) where it has them | the third search asks for the base type alone |
| **Gem** | `query.type` = its name, at least its level (`gem_level`), quality and support sockets (`gem_sockets`), its corrupted state | the third search keeps the name and level only |
| **Rune, soul core, essence, omen, other stackable** | the currency exchange's rate when it lists the item ([0018](0018-currency-rates.md)); if not, `query.type` = its name. Each listing's price is divided by its stack size and multiplied by the amount the player holds | none: two searches |
| **Rare with no modifier in the top half of its tiers** (ring, amulet, belt) | its best one or two modifiers anyway; if the site's stat list has no match for them, the pseudo total elemental resistance | as for a rare |
| **Unidentified, quest, bound to a character or account** | not searched: one plain sentence about that item | |

Modifiers of items the game data has no tiers for (flasks, charms, jewels, tablets, waystones) are matched directly on the copied text against the site's stat list (`StatIndex`, the same matching as for rares), never from game numbers in code. Only real modifiers count: lines under a Prefix or Suffix header (or crafted, fractured, desecrated), never implicits or what the base prints above its requirements (a charm's built-in "+25% to Fire Resistance", "Cannot be Stunned") or about its own use ("Recovers...", "Consumes...", "Currently has..."); in a copy without headers, what sits above the requirements or item level is a property. Lines with two numbers (named on the card; flat damage to attacks is the exception, see "Amended: two-number modifiers") and lines with none are left out. A flask's or charm's stat may carry a suffix in the site's list ("#% increased Duration (Charm)"), which is tried for those categories. A "reduced" or "less" line is searched in the site's "increased" or "more" wording with the sign flipped ("16% reduced Charges per use" is a maximum of -14 on "#% increased Charges per use"), looser as a higher maximum; if the site only has the copied wording, that is used with the bounds flipped back. The example flasks and charms are real copies from the live check; `trade-try.ts --all --stats=<saved stat list>` shows which modifiers the site's list matches.

With lookups off nothing is sent. A magic item still gets the card, not a sentence: its base type as a Copy line and its modifiers as Copy rows. The same card is what the player sees when no listing is found.

### The estimate (pure, `src/engine/trade/estimate.ts`)

The fetch takes the 10 cheapest of the best search. Every listing is converted to Exalted with the exchange rates of [0018](0018-currency-rates.md); a listing with no price, or in a currency with no rate, is ignored (and counted; see "Amended: listings in a currency with no rate"). Then:

1. **Isolated bait only.** The cheapest listing is dropped only when it is far below the next one up (under 40% of it), and at most one listing in five (none under 5 listings) is dropped this way. Two or more cheap listings close together are the market, and being under the median is never a reason. This replaces an earlier rule (anything under 40% of the median) that threw away real cheap listings on the first live check.
2. **Suggest a price to sell fast**: the second cheapest listing that remains (see "Amended: priced to sell fast"). The range is the cheapest kept listing to the dearest.
3. **Too scattered, no price.** If the 75th percentile is more than 10 times the 25th (for example 5, 8, 200, 300, 600), the answer is "no price: priced too far apart" rather than a number in the middle of nowhere.
4. **Round** down, never past the listing it competes with (to 0.01 under 1, 0.1 under 10, 1 under 100, 5 under 1,000, then 50; half a percent of room for conversion noise).
5. **Fewer than 3 usable listings: no price**, with the reason. Never a made-up number.
6. **Rough guess** with fewer than 5 usable listings, a spread above 3 times (75th percentile over the 25th), a looser search (results then include worse items, and the line says so) or ignored corruption.
7. **The site's total** is shown when larger than the sample: "The cheapest 10 of 84 ask 2 to 6 Exalted".

This rule is our judgement, not measured against real sales; tune it with more live checks.

**A glut at the floor.** Sellers dump items at 1 Exalted, the customary lowest price, and they pile up there unsold. "List it for about 1 Exalted" overstates that, since at that price it probably won't sell. Live checks (the cheapest ten, hours since each was listed):

| Item | Similar listings | Cheapest ten | Ages |
|---|---|---|---|
| Magic flask | 1,162 | all 1 Exalted | 57, 29, 1, 37, 41, 27, 54, 38, 10, 81 |
| Ring | 2,428 | all 1 Exalted | 2, 0, 31, 0, 3, 6, 21, 36, 7, 8 |
| Body armour | 10,000 (the site's cap) | one at 1 Regal, nine at 1 Exalted | 0, 1, 51, 13, 3, 5, 3, 16, 55, 18 |
| Unique helmet | 2,825 | all 1 Exalted | 4, 4, 10, 24, 2, 11, 6, 13, 50, 1 |
| Ruby charm | 109 | all 1 Exalted | 6, 1, 54, 58, 34, 9, 62, 8, 61, 38 |

All five are gluts. Must not trigger: a Stone Charm (146 similar listings from 4 Exalted up) and waystones (10,000 at 3 to 4 Exalted, listed within the hour). From what is already fetched (the site's total, the prices and each listing's `indexed` time; no extra request, and nothing about the seller is read or kept) the estimate carries a `glut` when all of these hold (constants in `estimate.ts`, `findGlut`):

- `GLUT_MIN_TOTAL` = 100 similar listings on the site (a crowd, not a thin market);
- `GLUT_AT_FLOOR` = 80% of the fetched priced listings at or below `GLUT_FLOOR` = 1.1 Exalted (1 Exalted, with room for conversion);
- from `GLUT_CROWD` = 1,000 similar listings, that is enough: with thousands of equal or better items at the floor, age isn't needed (the ring, body armour and helmet). Below it, at least `GLUT_MIN_AGED` = 4 of the floor listings have a known age and `GLUT_OLD_SHARE` = 50% of them were listed more than `GLUT_OLD_HOURS` = 24 hours ago (the ruby charm, 6 of 10).

The headline price is what most of the floor listings ask (their median); the cheapest, like each end of the normal range line, is shown in the unit it reads best in on the same scale ("the cheapest at 1 Regal Orb", "1 Regal Orb to 1 Exalted", never "0.48 Exalted"). "many for over a day" is said only when that age condition holds. A total at the site's cap (`SITE_CAP` = 10,000) reads "over 10,000". **These thresholds are a judgement**, picked to separate the examples above, not measured against sales: tune them with more live checks. When a glut applies the headline and detail change (below); the price, range and confidence are still computed but not shown. Below 1,000 listings with no listing time (or too few), nothing changes.

### What the player sees

One bold line: "**List it for about 3 Exalted to sell fast.**" (now in the listings' own currency, see "Amended: priced to sell fast") Divine, Exalted and Regal Orb are the fixed main units; the unit is the largest the price reaches one of (the Divine from about 0.8), at its live rate (a missing Divine or Regal rate drops that unit). Below 1 Regal Orb come the Orb of Alchemy, then the Orb of Augmentation, then the Orb of Transmutation, each only when it has a rate and is worth less than the unit above it, so an Alchemy worth as much as a Regal or more is never used (the first live check had Alchemy at 1.28 Exalted and Regal at 0.48). Divine shows the Exalted amount too ("about 1.5 Divine (about 150 Exalted)"). Below 1 of the smallest unit it says "List it for less than 1 Orb of Transmutation." (or whichever is last; with no rate for any of them, Exalted in decimals). With a glut at the floor the bold line is instead "**Worth 1 Exalted at most, and it may not sell.**" (the top of the floor listings' prices, in the same units) and the detail "1162 similar ones are listed, the cheapest at 1 Exalted, many for over a day." (without "many for over a day" when the age condition doesn't hold) Otherwise: Then "The 9 similar listings ask 2 to 6 Orbs of Alchemy" in the same unit as the headline ("ask under 1 Orb of Alchemy" when every listing is), plus "rough guess" when confidence is low. Many of the items above are worth well under 1 Exalted. The filter card sits behind a "Show filters" control and is shown straight away only when there is no price (no listings, rate limited, offline, a block), with the reason. "Checking prices..." shows while it works; the panel stays usable.

### The model

`price_check` returns the same estimate. With a glut at the floor it carries the same two sentences, so an answer to "sell or keep" agrees with the panel, and `withoutValueJudgements` lets both through (their numbers are the estimate's). The prompt and the tool text let the model state that price and its numbers, so "is this worth selling or keeping" is answered from it, and nothing else about prices. `withoutValueJudgements` now takes the estimate: judgements of worth are allowed, but a sentence containing a price that isn't one of the estimate's own numbers is removed. With no estimate (setting off, no listings, offline) it behaves as in [0026](0026-price-check.md) and removes every judgement of worth.

### Tests and evals

Unit tests for the limiter, the client (User-Agent, no cookies, 3+1 request budget, 429, 403, off, stat cache on disk), the searches, the estimate and the service (cache, loosening). The hidden app test uses a fake trade client for: normal, glut (old listings at the floor), cheap (Regal Orbs), cheaper (Orbs of Alchemy), dust (less than 1 Orb of Alchemy), expensive (Divine), no listings, rate limited, a magic flask with lookups on and off, and the setting off, with no request leaving the test. Unit tests cover the scale in either order and with a rate missing, and the searches for every kind of item above. `scripts/trade-try.ts` takes one example item from `scripts/examples` (`--all` prints the searches for every one, with no request). Eval cases use recorded listings (`evals/trade/`), never live ones. `scripts/trade-try.ts` is a by-hand live check: it prints the requests, the rate-limit headers and the estimate.

### Amended: magic gear is priced against the ceiling

The rule above ("the cheapest results are the ceiling a buyer would pay") was broken for magic gear: a magic Warmonger Greathelm (item level 65, 325 armour, +131 maximum Life, +29% of Armour also applies to Elemental Damage) was searched by its base type and the magic rarity and priced at about 1 Divine (about 200 Exalted) from 7 listings (20 chaos, five at about 1 Divine, then 2 and 4 Divine): a handful of crafting bases at hopeful prices. Any helmet of any non-unique rarity with 260 armour (80%) or more and the same two minimums (life 117, 26%), not corrupted, had 10,000 and more results, the cheapest ten at 1 Regal Orb to 1 Exalted, several with better rolls. A buyer pays that.

- **Equipped magic items with modifiers to search by** (armour, weapons, jewellery, quivers, foci, sceptres: any category under `armour.`, `weapon.` or `accessory.`) take the rare's searches: their category, non-unique, the same modifier minimums, the displayed defence or DPS at the same shares, their corrupted state. That price is the headline, with the glut rule as usual. A magic item whose modifiers the site's stat list can't all match keeps the same-base search (a ceiling that dropped a modifier would be looser than the item).
- **The same-base search stays as a second opinion**, last, only for a base that may carry value (item level 65 or more and a modifier in its top three tiers), only when the ceiling already found enough and a search of the three is left, and it is never fetched: the limits are unchanged (3 searches, 1 fetch). If it finds listings, the detail adds one sentence, "Some sellers ask more for it as a crafting base.", and no number, since none was fetched.
- **Left as they were:** flasks, charms, jewels, waystones and tablets (their base is what they are: a life flask's size, a jewel's type), gems (by name), stackables and unique items. **Normal items** stay on their own base and rarity: a normal base is what crafters buy, so the cheapest rare of the same base is not what a buyer would pay for it.
- **A thin market is never a confident price.** When the site lists fewer than 10 similar items (`THIN_TOTAL`) the headline reads "Only 7 like it are listed, the cheaper ones asking about X.", never "List it for about X", and the estimate is a rough guess.
- **What the player sees in the Market wins.** When a player answers a price with a price they see ("I see a bunch similar in game for around 1 chaos", `isReportedPrice` in `src/answer/lookupKind.ts`, only after an answer that priced something), the answer accepts it and says to list near the cheapest similar one they see, defends no estimate, says nothing about listings it hasn't seen, and `price_check` isn't offered to it. A prompt line says the same; an eval case (`price-player-sees-lower`) checks it.

### Amended: two-number modifiers are compared on the average

The site's minimum for a "# to #" stat applies to the average of the two numbers, so searching on the first one ("Adds 3 to 56" as at least 1) filtered nothing. Every value compared is now an average: the roll (29.5), the tier's range (its two low ends averaged, to its two high ends averaged), and the lower minimum for the looser search (the next tier's low ends averaged). The minimum is the lower end of that range, never above the roll's average, as for any line; magic gear takes 90% and 70% of the average. This covers flat damage added to attacks on rings, amulets, gloves and quivers, weighed and tiered like any other line (so a low tier is left out). Other two-number lines are still only named: flat damage on a weapon is in its DPS, and the game data has no flat spell damage modifier. The card shows the roll as the item does ("rolled Adds 3 to 56, average 29.5").

### Amended: uniques are searched on their base type

The same unique is listed at very different prices by base (poe.ninja shows about 10 and about 352 Exalted for one). A unique in hand is searched by name and `query.type`, the base line of the copy, still in at most 3 searches:

1. instant buyout, with the rolls;
2. buyout or in person, with the rolls; skipped when the first found nothing;
3. buyout or in person, without the rolls;
4. only if all of those found nothing and a search is left: by name alone, on any base. The copy may name the base differently from the site, so a search the site refuses counts as nothing found. The answer says "None were found on this base, so other bases are included." and is a rough guess.

A check by name alone, with no item in hand, sends no base type. Modifiers on unique jewels that vary in more than their number are still not searched.

## Confirmed by the first live check, and still open

The maintainer's first live check (a corrupted level 45 rare two-hand sword) confirmed the endpoints, the `poe2` realm segment, the response shapes, the league name, the category ids, the stat ids and the rate-limit headers. The Ip rule for search was `5:10:60,15:60:300,30:300:1800,600:21600:3600` and for fetch `12:4:10,16:12:300,50:300:300,1000:21600:1800`, which the limiter follows from the headers rather than from these numbers. That check also showed the first estimate rule was unusable, hence the changes above. Still to confirm:

- The category ids, option values and filter ids for the items above (`flask.life`, `flask.mana`, `flask.charm`, `jewel`, `map.waystone`, `map.tablet`, `sanctum.relic`, `gem.activegem`, `gem.supportgem`, `currency.rune`, `currency.soulcore`, `currency.omen`; `type`; `ilvl`, `quality`, `rarity` options `magic` and `normal`; `rune_sockets`, `map_tier`, `gem_level`, `gem_sockets`) come from the site's filter list. Whether `query.type` takes a gem's name, a rune's name and a waystone's or tablet's base, and whether a magic item's type is the base alone, is the first thing the live checks must show; so is whether `item.stackSize` is on a fetched stackable (the price is then divided by it) and whether the exchange lists runes, soul cores, essences and omens.
- The item class names of the kinds that have no sample copy (Life Flasks, Charms, Jewels, Waystones, Tablets, Runes, Soul Cores) and the layout of their copies: the example items in `scripts/examples` are constructed except where `index.json` says otherwise.
- The filter ids and values added since (`equipment_filters` `dps`/`pdps`/`edps`/`ar`/`ev`/`es`, `status` `securable`/`available`, `trade_filters.collapse`, `rarity` `nonunique`) come from the site's own filter list (`/data/filters`, read once by the maintainer), not from a response to our queries.
- Whether `query.type` takes the base of an upgraded unique ("Runemastered ...") as the copy writes it, and how the site answers one it doesn't know.
- Whether the 90%/80% shares find comparable items in practice, and whether the cheapest ten is a fair sample.

### Second live check

With the searches and the estimate as above, the maintainer checked two items again: a rare two-hand sword (Bramble Needle) was estimated at about 2 Exalted, range 1 to 3, from the cheapest 10 of 2,934 similar listings, every listing's pdps at 228 or more; a unique helmet (The Vile Knight) at about 1 Exalted, from the cheapest 10 of 2,785. Both were judged sensible. Two things came out of it:

- The fetch response's `item.extended` holds `dps`, `pdps`, `edps`, `ar` and `ev` (and presumably `es`).
- The item's own numbers had come from our model, not the item as displayed: the sword shows 125-260 physical at 1.45 attacks per second (279 pdps) but was compared at 250.9, and the helmet shows 190 armour and 170 evasion (the site's listings of it show 190-229 and 170-206) where the model said 110 and 98. They now come from the displayed lines (see above). Trimmed fetch shapes, with no seller, account or listing ids, are kept as test fixtures (`src/engine/trade/testdata/fetch-shapes.json`).

### Amended: listings in a currency with no rate

A unique (about 4,100 listed) came back "no similar listings with a price" although all ten fetched listings had one: one asked 3 Chaos Orbs and nine asked 3 Orbs of Chance, whose site id (`chance`) the service didn't know, so nine were ignored and one was too few to price from. The class names the game data uses for quarterstaves and targes (`Warstaff`, `Targe`) also had no site category, so those items were never searched (they now map to `weapon.warstaff` and `armour.shield`, and the Market card says Quarterstaff and Shield).

- The currency ids come from the trade site's own list (`GET /api/trade2/data/static`, read 2026-12-16): 38 ids (the orbs and their greater and perfect forms, scrolls, shards, jeweller's orbs, Hinekora's Lock and so on), including `chance` (Orb of Chance). Others are not guessed, and an id that isn't known is never printed. Names the exchange has no rate for are simply not converted.
- A currency with an exchange rate is converted like any other. A minority is not the market: the site lists cheapest first, so when more priced listings fail to convert than convert (listings with no price at all don't count), or fewer than 3 convert, the app does not estimate from the few. If at least 3 of the ones with no rate ask in one currency, the answer says what they ask in that currency, never a converted or estimated number: "Most similar ones ask 3 Orbs of Chance." (or "All", "Some", and "3 to 5" when they differ, but not when the highest is over 10 times the lowest). The detail line gives the count, the site's total and that the currency has no Exalted rate right now. A stackable held in an amount is scaled the same way as an estimate. It is kept in the cache like an estimate, and the model gets the same line and may state only those numbers.
- When they can't be read, the reason says why (including "only 3 of the 10 similar listings with a price could be converted"): a currency this app doesn't know, or listings with a price and no rate. "No similar listings with a price" is only said when the listings really have none.

### Amended: search tight first, and no price from the floor

Rare checks landed on the market's floor: with only two filters, gloves with flat lightning, flat physical and accuracy matched 6,550 listings from 1 Regal and read "may not sell"; adding accuracy gave 474 at 1 to 10 Exalted, and the item sold for about 14 (issue #146).

- **A rare's first search asks for up to four modifiers** (`START_FILTERS`), chosen by the weight of their kind times their tier. The weights are data in `weights.ts`, some per slot: accuracy and leech count on gloves, rings, amulets and quivers; attributes on anything worn. A low roll of life, accuracy, leech or attributes is searched when there is room.
- **Gear is searched on the site's totals** where it has them: total elemental resistance (as before), total maximum Life, total to Chaos Resistance, and total to Attributes (or to the one attribute the item has). They ask for 90% of the item's own total, then 80%.
- **Then it loosens, a step at a time,** still within three searches and one fetch: (1) instant buyout, all filters; (2) buyout or in person, every minimum lowered; (3) lowered, without the weakest filter, the DPS or defence minimum down a step, and corruption ignored for a corrupted item. Uniques are searched as before.
- **A broad search gives no price.** More than 1,000 results (`BROAD_TOTAL`) from two modifier filters or fewer (`FEW_FILTERS`; a defence minimum is mostly the base and doesn't count, and a weapon searched on DPS is priced anyway) says the price couldn't be narrowed down and what was searched, and fetches nothing. When an earlier, narrower search of the same check found at least 3 listings, the estimate comes from that one instead. This covers rares, not magic items (all of whose modifiers are searched), uniques or items priced by name.
- **A text with several stats is searched on any of them.** The site's list has different stats under one text ("#% more Spell Damage" is three, and a wand search on the wrong one found nothing). After the local or global preference, a line that still has more than one gets its own `count` group asking for at least one (same bounds on each); the others stay in the `and` group.

### Amended: priced to sell fast, in the listings' currency

The maintainer's rule: a price check is about selling the item. Selling fast is always the priority, and the suggestion is always at least competitive with the cheaper comparable listings, while still taking the item's rolls into account. A unique ring with poor rolls was told "about 170 Exalted" (10 Chaos, what most of the floor asked) while it was listed at 2, 5 and 10 Chaos (issue #146).

- **The suggestion is the second cheapest usable listing** (`COMPETE_AT`), after bait is dropped. One listing alone can be a mistake or a fixed price; two at or under a price mean a buyer can have it for that now. The lower quartile used before landed on the dearer listings when only two were cheap (5, 5, then eight at 10 gave 10). This holds for everything priced from the cheapest listings: rares, magic items, uniques and unlisted stackables.
- **A unique whose every variable roll is low** (all left out as not high enough to matter, and no two-number roll) is no better than the cheapest copies: the cheapest is suggested (unless it is under 40% of the next one up), with "Its rolls are low, so price it with the cheapest."
- **The listings' own currency:** see the paragraph below.
- **Instant buyout stays the market to compete with.** The first search is instant buyout only, and in-person listings are looked at only when it finds too few. A buyer gets an instant-buyout item at once; an in-person price needs its seller to answer and agree, and is where abandoned and fixed prices sit. Searching both at once would mix those into the floor, and searching them separately would need a second fetch the limits don't allow. The cost: a player may see a cheaper in-person listing than the suggestion.
- **A named check keeps the spread.** With no item in hand there are no rolls to compete on, and the ten sampled listings are not the floor, so no price is suggested. Its headline now says "to sell fast, price near the bottom" instead of giving the middle. A check of an item the player holds never uses the spread.

**Prices are shown as the listings ask them (the maintainer: "if the item is selling for vaals, use vaals").** This replaces every rule above about the unit a price is shown in (Exalted, the Regal, Alchemy and smaller orbs, the Exalted amount in brackets, the majority currency). The headline is the amount and currency of the listing the price is taken from; a range, spread or glut line gives each end its own, naming the currency once when both share it; a ranking's listing rows do the same (category and exchange values stay in Exalted, and rows are still ordered by their worth). Exchange rates are used only to order and filter listings, and the model converts nothing unless the player asks. Listings with no rate are handled as before; a named check whose listings all ask in one such currency shows their spread in it.

## Consequences

- A player who turns it on risks what GGG's terms say about undocumented endpoints. The code keeps requests few, identified and rate-limit-abiding to keep that risk as small as a tool using these endpoints can make it, but doesn't remove it. If GGG objects or changes the endpoints, the setting is removed or the lookup is turned off in a release, and the price check falls back to the card.
- No remote kill switch is built (draft 0010 proposed one with the data release). It would need a data flag read at startup: a later change if wanted.
- The estimate rests on asking prices of the cheapest listings, so it is a guide for listing, not a valuation, and the line says "rough guess" when thin.
- Nothing changes for players who leave the setting off.
