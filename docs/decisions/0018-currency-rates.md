# 0018: Currency rates come from GGG's public exchange data

- **Status:** accepted
- **Date:** 2026-12-14

## Context

Players ask what a currency is worth ("how many exalteds is a divine"). The answer changes by the hour, so neither the wiki, the model's memory nor web articles can give it. GGG publishes hourly totals of the in-game Currency Exchange through a public API that needs no registration, unlike the character API (0009).

## Decision

- The model gets a `currency_rate` tool and must use it for every question about what a currency is worth.
- The rate is the total traded on one side over the other in the last full hour. All arithmetic is in the engine (`src/engine/exchange.ts`); the model only reports it, with its age.
- Two items with no market of their own are linked through Divine, Exalted or Chaos Orbs, whichever path traded most, and the answer says so.
- The default league is the busiest softcore one. Hardcore, Standard or a named league on request.
- Names are matched to the game's ids through the wiki's item table, so anything on the exchange works without a list to maintain.
- An hour's data never changes, so each is fetched once and kept in memory. Nothing runs in the background.
- A `market_movers` tool compares every currency's value in Divine (Divine itself in Exalted) between the last full hour and the same hour 1, 3 or 7 days earlier (7 by default). It lists the biggest risers and fallers with % change and volume, ranks only the 50 busiest currencies (busy in both hours, at least 10 Divine worth each) and counts the thinly traded rest without listing them, and says which hours it compared. It costs one extra hour of data (a second only when the first isn't published), and the cache keeps eight days of hours. The model uses it first for "what's rising / should I hold my Divines"; the exchange holds no longer history, so it is two points in time, not a trend.

## Consequences

- Rates are up to about an hour old: the current hour isn't published.
- Each hour is about 2.5 MB, fetched only when someone asks (two for a day's change).
- It covers what trades on the exchange, not gear.
- A private league isn't detected; the player has to name a league other than the default.
