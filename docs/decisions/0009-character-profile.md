# 0009: Character profile comes from the game log and items the player copies

- **Status:** accepted
- **Date:** 2026-12-14

## Context

Upgrade checks (#33) and the market finder (#35) need the player's build and current gear. GGG's developer API has `GET /character/poe2/<name>` (scope `account:characters`), but it needs OAuth, and the developer docs say new applications can't currently be registered. Public profile endpoints for characters don't exist. Using a session cookie (POESESSID) is not allowed. Path of Building must not be required (#15).

## Decision

The profile is built only from sources inside our limits ([0005](0005-game-interaction-limits.md)):

- **Character name, class and level** come from `Client.txt` level-up lines (`Name (Class) is now level N`). The app reads only the appended part of the file on each hotkey press (the last 4 MB at startup), with no background timer. The log prints level-ups for everyone nearby, so a name counts as the player's only if it was never seen joining or leaving the area and has levelled more than once (more often than that to replace a character we already have, unless it is low level). "Not your character?" in the gear list corrects a wrong guess.
- **Log lines never delete gear.** Switching character parks the old one's gear and build under its name and brings back the new one's.
- **Gear** is set by the player: on an item just captured, "Wearing this?" saves it to the slot its item class allows (rings and weapon sets ask which). One action per click, no extra hotkey.
- **Record gear** is a mode the player starts from the item view or settings. Each hotkey press over an item (one copy keypress, as always) saves it straight to its slot: rings fill Ring 1 then 2, weapons and off-hands fill set 1 then 2 (off-hands skip a set holding a two-hander). It also covers flasks and charms (17 slots). It ends on Esc, Done, or 2 minutes without a press; the timer only ends the mode and reads nothing.
- **Build** is one line of free text the player writes (settings, or a link in the ask footer). It is sent first in the `<character>` block, and works before any character is read from the log. Like gear, it belongs to one character.
- The log gives one name for class or ascendancy, so `className` is stored as printed. `ascendancy`, `damageTags` and `skills` are optional and stay empty until a later source (PoB import, a panel control) fills them. Defence tags are derived from gear.
- The profile is stored as `profile.json` in the app's user data folder. It holds the raw copied text per slot and re-parses it on load, so parser improvements apply to old saves. `schemaVersion` is 3 (v2 added `build` and made `character` optional; v3 added parked characters and the names of other players, and dropped the character stored by v2, which could be a party member). The file is replaced atomically and the previous one is kept as `profile.json.bak` at startup; any change needs a migration step in `src/engine/profile/profile.ts`.
- Gear is "probably stale" after 5 levels or 7 days since it was synced.

The GGG API can be added later as an extra source if the maintainer registers an application. It would fill the same schema.

## Consequences

- No setup: the character appears as soon as the log shows a level-up line (the game must be logging to `Client.txt`).
- Gear is only as current as the player's last "Wearing this" click, so the UI shows its age and warns when it's likely out of date.
- The log is found in common Steam and standalone install paths, or via the `POE2_CLIENT_LOG` environment variable.
