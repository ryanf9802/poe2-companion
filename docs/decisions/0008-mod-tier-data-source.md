# 0008: Mod tier and item base data source

- **Status:** proposed
- **Date:** 2026-12-14
- **Issue:** #5

## Context

Exact tier answers need mods by item class, mod group and item level with roll ranges, plus item bases. [Decision 0003](0003-versioned-game-data.md) says this data is rebuilt by CI from upstream sources and published in the game database. The candidates were compared against their live sources on 2026-12-14 (game version 1.0.0.4); the full table is in the findings comment on #5.

- A RePoE-style export for PoE2 exists: [repoe-fork/poe2](https://github.com/repoe-fork/poe2). It re-exports within minutes of each new build, with mods (groups, required level, ranges, spawn weights by tag, desecrated mods) and item bases as JSON on GitHub.
- Path of Building PoE2's data files are current to the 1.0 export, but updated by hand, in Lua, and only a curated subset.
- poe2db.tw is HTML only. poe2wiki.net's Cargo tables sit behind a bot challenge that blocks automated requests.
- Datamining ourselves is possible with open tooling but has the highest upkeep and the weakest terms position.
- No source explicitly permits redistribution. All of the data is Grinding Gear Games' (GGG's).

## Decision

- **Primary:** `repoe-fork/poe2` (`mods.json`, `base_items.json`). CI checks its `exported-version.txt` and rebuilds the database when it changes. The ingest keeps only item-domain prefixes and suffixes plus desecrated and essence mods, and computes tiers by ranking each group by required level.
- **Fallback:** Path of Building PoE2's `src/Data` (`ModItem.lua` and `Bases`), parsed in CI. It is also used as a cross-check: if the two sources disagree on a mod's level or range, the build reports it.
- **Contingency, not built now:** our own extraction from the patch CDN using dat-schema, if repoe-fork stops updating.
- **Not used from CI:** poe2db.tw (HTML only) and poe2wiki.net Cargo (blocked). poe2wiki prose can still be a source for #7 if the wiki allows it.
- **What goes in the public release asset:** only fields the engine needs (ids, groups, levels, ranges, weights, item class, tags). No art, flavour text or descriptions. Whether to publish even this is for the licensing review in #20.
- The database records the source, its version and fetch date on every row, per 0003. A failed schema check keeps the last good database live.

## Consequences

- Patch-day freshness of minutes, with no extraction code of our own to maintain.
- We depend on one small volunteer project. The fallback and the contingency limit that risk but cost some work if triggered.
- Tiers are our own derivation, so the ingest needs a rule for groups that mix generic and item-class-specific mods (#6).
- Essence mods have no dedicated table in the PoE2 export yet, so they need mapping work in #6.
- Redistribution rests on GGG tolerating derived data. If #20 concludes otherwise, the database would be built on the player's machine instead of shipped.
