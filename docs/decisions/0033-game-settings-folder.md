# 0033: Reading the game's settings folder

- **Status:** accepted
- **Date:** 2026-12-22
- **Issue:** #144
- **Extends:** [0005](0005-game-interaction-limits.md) (the list of what the app may read)

## Context

Players ask why an item didn't show, which item filter they are on, how strict it should be, and whether a build guide can go into the game. The answers are in files the game keeps in `Documents\\My Games\\Path of Exile 2`: the config names the selected filter, the filter is plain text, and the Build Planner reads `.build` files. GGG's developer documentation says apps must not interact with the game's files, and players placing files themselves is what GGG and filter authors already tell them to do. So the line is between reading what the player already has and putting anything there.

## Decision

- **The app may read** files in the game's settings folder: `poe2_production_Config.ini` (only the keys it needs: `item_filter` and `item_filter_loaded_successfully`), `.filter` files, `OnlineFilters\\*` (filters followed online, saved there by the game), and `BuildPlanner\\*.build`.
- **It never writes, creates, renames or deletes anything there**, in the app or in tests (tests use a temporary copy of a fixture). It never tells the player the app will place a file: it says where the player puts it.
- **Where the folder is.** Windows is asked for the Documents folder (`app.getPath("documents")`), so a redirected Documents (OneDrive, another drive) is found. The engine gets the path; it has no Electron code (`src/engine/filter/`).
- **When it reads.** Only while answering a question that needs it (the `item_filter` tool). There is no watcher and no polling. A parsed filter is kept until the file's size or modified time changes.
- **What it does with a filter.** It reads the header (name, version, update time, strictness) and applies the filter's own text to the copied item, top to bottom: the first matching block decides, unless it says `Continue`. A condition that a copied item can't settle (the area level, an item's size in the inventory, hidden modifier tiers) is reported as unknown with its reason, and the answer says it can't tell; it never guesses. It doesn't ask the game, so it can differ from the game where the app's reading of a rule is wrong.
- **Setup facts** (which strictness at which level, where files go, the Options path, what the Build Planner takes) are data with a source and a date, `src/engine/filter/advice.json`, not prompt text. The strictness bands separate what NeverSink says (Semi-Strict for beginners, nothing stricter than Strict while levelling) from community guides (endgame at Strict or stricter), and say what could not be confirmed.
- **"Is my filter right for my level?"** (`item_filter` with topic `fit`) compares the active filter's strictness (from its `# TYPE:` line, or the tag in a NeverSink filter's name) with those bands and the character's level. It answers fits, consider stricter or consider looser, names the filter to switch to, gives the link and the steps. It only knows NeverSink's scale: another author's filter gets general advice. The app tells the player how to switch and never does it.

## Consequences

- "Why didn't this drop show", "which filter am I on" and "which strictness at level 30" get exact, sourced answers.
- 0005's list grows by this folder, read only. Anything that writes there (placing a filter or a build file for the player) stays out of scope until GGG says otherwise.
- The filter and its file names go to the AI provider only as far as the tool's result does (the filter's name, version, the deciding block's text), like any other fact the model is given. The README says so.
- Reading a `.build` file (the next passive from a guide) needs a real exported file first; it is allowed here and not built.
