# 0003: Game data lives in a versioned database built by CI

- **Status:** accepted
- **Date:** 2026-12-14

## Context

Patches change numbers, skills, mods and sometimes whole mechanics. The app has to stay correct without a new release each time, and say so when it might be out of date. Sources lag a patch by different amounts: datamined data within hours, the wiki within days.

## Decision

- **No game numbers in code.** That includes formula constants (resistance caps, armour coefficients). Code holds the formula's shape; the database holds its numbers.
- **One SQLite file**, rebuilt by a scheduled GitHub Action when upstream sources change, and published as a release asset with a manifest (game version, build number, checksum). The app checks the manifest at launch and every few hours and downloads updates in the background.
- **Every record stores its game version and fetch date**, and answers show which version they used.
- **The app detects the player's game version** and warns when its data is older. Official patch notes are ingested as soon as they're posted, so answers that touch changed things can say so.
- **Ingest validates every source** against a schema. If validation fails, the build fails and the last good database stays live.
- **Community posts are mapped to patches** by date, and older ones are ranked lower or flagged. League-specific content is tagged with its league.
- **Evals re-run against every new database**, and changed answers are flagged.

## Consequences

- Balance patches need no app release. Only a formula whose shape changes needs a code change.
- More moving parts in CI (ingest, validation, release), but none on players' machines.
- The patch-day gap can't be fully closed. It's made visible instead.
