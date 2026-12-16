# 0013: Each app release declares the game versions it targets

- **Status:** accepted
- **Date:** 2026-12-14

## Context

Decision 0003 says the app detects the player's game version and says so when it is behind. Patches change numbers and mechanics; an app release is only known to be right for the game versions it was built and tested against.

## Decision

**Detecting the game version.** The newest session start line in `Client.txt` (already read under decision 0005) carries it: `[HTTP2] User agent: PoE poe2_production/tags/1.0.0b Windows x64`. The app reads the last such line, scanning back from the end of the log the first time and only new bytes after that. Other sources were checked and rejected: the executables have no version resource, and the Steam `appmanifest` only holds an opaque `buildid`. If no line is found the version is unknown and the app says nothing.

**Declaring targets.** `TARGET_GAME_VERSIONS` in `src/app/compat.ts` lists the versions a release targets, for example `["1.0.x"]`. It is the only place to edit when a release is verified against a new patch.

**Comparing.** Versions are `major.minor.patch`. Hotfix letters (`1.0.0b`) and the data export's further numbers (`1.0.0.4`, `1.0.0.4.3`: any number of them) are ignored. A target `1.0.0` matches that patch only; `1.0.x` matches every patch of 1.0.

**States and what the player sees:**

- **Up to date** (game matches a target, game data and wiki are at or past the game's patch): nothing is shown.
- **Data outdated** (game matches a target, but the loaded game data or wiki is older than the game): the app refreshes the game data on its own. While that runs, nothing is shown. If it ends and the data or wiki is still behind, the panel shows one line, for example "Game 1.0.1 is newer than the game data (1.0.0.4). Answers may be out of date." The wiki index is rebuilt by a script, so a lagging wiki shows the line right away.
- **App outdated** (the game is newer than every target): the panel shows "Game 1.1.0 is newer than this app (built for 1.0.x). Answers may be out of date." A game older than the targets is not flagged.
- **Unknown** (no version found): nothing is shown.

The tray tooltip and menu show the detected game version. When there is a mismatch, one line stating it is added to the model's context for that question. Otherwise nothing is added, and answers never carry their own patch caveats.

## Consequences

- Each release needs a one-line edit to `TARGET_GAME_VERSIONS` after checking the new patch.
- The log only changes when the game starts, so a patch installed but not yet launched isn't noticed until the next launch.
- Hotfixes within a patch are treated as the same version, so a hotfix that changes numbers isn't flagged; the data refresh picks it up.
- Patch notes ingestion (#9) is separate and builds on this.
