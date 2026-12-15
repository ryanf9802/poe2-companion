# 0006: Character profile comes from the game log and items the player copies

- **Status:** accepted
- **Date:** 2026-12-14

## Context

Upgrade checks (#33) and the market finder (#35) need the player's build and current gear. GGG's developer API has `GET /character/poe2/<name>` (scope `account:characters`), but it needs OAuth, and the developer docs say new applications can't currently be registered. Public profile endpoints for characters don't exist. Using a session cookie (POESESSID) is not allowed. Path of Building must not be required (#15).

## Decision

The profile is built only from sources inside our limits ([0005](0005-game-interaction-limits.md)):

- **Character name, class and level** come from `Client.txt` level-up lines (`Name (Class) is now level N`). The app reads only the appended part of the file on each hotkey press (the last 4 MB at startup), with no background timer. A level line for a different character starts a fresh profile.
- **Gear** is set by the player: on an item just captured, "Wearing this?" saves it to the slot its item class allows (rings and weapon sets ask which). One action per click, no extra hotkey.
- The log gives one name for class or ascendancy, so `className` is stored as printed. `ascendancy`, `damageTags` and `skills` are optional and stay empty until a later source (PoB import, a panel control) fills them. Defence tags are derived from gear.
- The profile is stored as `profile.json` in the app's user data folder. It holds the raw copied text per slot and re-parses it on load, so parser improvements apply to old saves. `schemaVersion` is 1; any change needs a migration step in `src/engine/profile/profile.ts`.
- Gear is "probably stale" after 5 levels or 7 days since it was synced.

The GGG API can be added later as an extra source if the maintainer registers an application. It would fill the same schema.

## Consequences

- No setup: the character appears as soon as the log shows a level-up line (the game must be logging to `Client.txt`).
- Gear is only as current as the player's last "Wearing this" click, so the UI shows its age and warns when it's likely out of date.
- The log is found in common Steam and standalone install paths, or via the `POE2_CLIENT_LOG` environment variable.
