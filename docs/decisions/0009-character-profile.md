# 0009: Character profile comes from the game log

- **Status:** accepted
- **Date:** 2026-12-14
- **Amended by:** #61 (skills and supports), #83 (the gear screen records) and #85 (all of that removed: the profile is the character and the build line)
- **Superseded in part by:** [0036](0036-build-from-path-of-building.md) (skills, gear and passives can come from Path of Building, read only; they are still never recorded by hand)

## Context

Upgrade checks (#33) and the market finder (#35) need the player's build and current gear. Recording gear by hand turned out not to work: saved gear and gems are out of date as soon as the player swaps something, and out-of-date gear is worse than none, because the app then compares drops with items nobody wears (#85). GGG's developer API has `GET /character/poe2/<name>` (scope `account:characters`), but it needs OAuth, and the developer docs say new applications can't currently be registered. Public profile endpoints for characters don't exist. Using a session cookie (POESESSID) is not allowed. Path of Building must not be required (#15).

## Decision

The profile is built only from sources inside our limits ([0005](0005-game-interaction-limits.md)):

- **Character name, class and level** come from `Client.txt` level-up lines (`Name (Class) is now level N`). The app reads only the appended part of the file on each hotkey press (the last 4 MB at startup), with no background timer. The log prints level-ups for everyone nearby, so a name counts as the player's only if it was never seen joining or leaving the area and has levelled more than once (more often than that to replace a character we already have, unless it is low level). The engine can forget a wrong guess (`notMyCharacter`); no screen offers that for now.
- **Switching character parks the old one's build** under its name and brings back the new one's. Log lines never delete a build.
- **Build** is one line of free text the player writes (settings, or a link in the ask footer). It is sent first in the `<character>` block, and works before any character is read from the log. It belongs to one character.
- **No gear and no gems** (#85, replacing the gear screen of #83 and the skills of #61). The app doesn't record what the player wears or which skills and supports they use. Removed with them: the Gear and gems screen and Ctrl+G, recording, "Wearing this?", "Add to skill" and "+ support", skills granted by weapons, "Not your character?", the screen capture and Windows text recognition that read support names, and their prompts and settings. An upgrade starts from the item attached to the question ([0025](0025-market-filters.md)): hover the item to replace and ask for a better one. The player's own words about their gear are for the memory work (#87), which will supersede this record where they differ.
- The log gives one name for class or ascendancy, so `className` is stored as printed. `ascendancy` is optional and stays empty until a later source fills it.
- The profile is stored as `profile.json` in the app's user data folder, replaced atomically. `schemaVersion` is 5: v5 dropped `gear`, `skills`, `damageTags` and `defenceTags`, from the character and from the parked ones; everything else is kept (character, parked characters with their build, the names of other players, the log position, the build line). Saved gear and gems are not migrated. Before anything is written, a file older than v5 is copied once, untouched, to `profile.v4.json` next to it, and an existing copy is never overwritten. Any change to the shape needs a migration step in `src/engine/profile/profile.ts`. The `profile.json.bak` copy made at each start is gone too: it only existed so recorded gear wasn't lost.

The GGG API can be added later as an extra source if the maintainer registers an application. It would fill the same schema.

## Consequences

- No setup: the character appears as soon as the log shows a level-up line (the game must be logging to `Client.txt`).
- The app never claims to know what the player wears. Where a comparison needs an item, it is the one attached to the question.
- Players who recorded gear lose it from the app. Their old file stays as `profile.v4.json` if they want it back.
- The log is found in common Steam and standalone install paths, or via the `POE2_CLIENT_LOG` environment variable.
