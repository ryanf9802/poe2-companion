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

## Consequences

- Rates are up to about an hour old: the current hour isn't published.
- Each hour is about 2.5 MB, fetched only when someone asks (two for a day's change).
- It covers what trades on the exchange, not gear.
- A private league isn't detected; the player has to name a league other than the default.
