# 0006: Path of Building runs as a hidden LuaJIT process

- **Status:** proposed
- **Date:** 2026-12-14
- **Issue:** #32

## Context

The upgrade check (#33) and market upgrade finder (#35) need whole-build calculations: skills, supports, passives, conversion and other gear. [Path of Building PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) (MIT) already models that. It has a headless entry point (`src/HeadlessWrapper.lua`, used by its own tests), an item-swap calculator (`calcsTab:GetMiscCalculator()` with `repSlotName`/`repItem`), and releases that follow game patches every few days. Its release installers are about 380 MB and leave out the headless wrapper, so the git source at a release tag is the usable form. Full findings, with links, are in the research comment on #32.

## Decision

- **PoB is internal-only.** There is no PoB window, tree view, branding or install step for players, and players never need PoB. Results are shown as our engine's results. PoB is credited only where its licence requires (credits/About, README, and its `LICENSE.md` shipped with the app), never in the answer panel. Exposing PoB, or running alongside a player's own PoB, would be a separate decision.
- **Run PoB in a bundled LuaJIT child process** started and stopped by our engine, talking newline-delimited JSON over stdio. A Lua crash cannot take down the Electron app.
- **We own a small bridge script** (derived from `HeadlessWrapper.lua`, kept in this repo) that exposes a few operations: load a build, compare an item in a slot, read stats. It never modifies PoB's files.
- **Our profile (#15) is converted to PoB build XML** by our engine. Share-code compression (base64 + zlib) is done in Node, because PoB's `Inflate`/`Deflate` are stubs in headless mode. Items go in as the same copied item text we already parse (#3).
- **Updates track upstream releases.** The engine bundle is built in CI from a pinned PoB release tag, with only what headless needs (Lua code, data tables, tree data; no images, exporter or history). A scheduled job opens a PR to bump the tag, runs our regression builds, and publishes a new bundle, delivered like the game database in [decision 0003](0003-versioned-game-data.md). Answers state the PoB version used. We never patch PoB.
- **We build `luajit.exe` and `lua-utf8.dll` in CI** from pinned commits (both MIT), since PoB's Windows runtime has no standalone interpreter.
- **Alternatives rejected:** wasmoon and fengari (PoB is tested on LuaJIT/Lua 5.1; the interpreters are slower, so the 1 s target is at risk); a native Node binding (ABI churn, in-process crashes); porting the calculations to TypeScript (years of work); driving PoB's own executable (needs its UI and 400 MB install). wasmoon's Lua 5.1 build stays a fallback if shipping a native binary becomes a problem.

## Consequences

- Whole-build answers become possible without owning the calculation code, and every PoB release brings patch changes with no work from us beyond a tested bump.
- We ship and maintain a LuaJIT build and a bridge script, and the installer grows by an estimated 15 to 30 MB compressed (not yet measured).
- We depend on PoB's internal Lua names (`build`, `calcsTab`, output keys). CI smoke tests on each bump are how we notice breakage.
- **Not yet verified:** the under-1-second target per comparison after warm-up, the startup time, and the exact output keys for requirements. The first implementation PR must measure these and amend this record if they fail.
- PoB's data derives from game files, so the licensing review (#20) must cover shipping it, separately from PoB's MIT licence.
