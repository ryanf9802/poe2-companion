# 0023: Where the player is comes from the game log

- **Status:** proposed
- **Date:** 2026-12-15
- **Issue:** #12
- **Builds on:** [0005](0005-game-interaction-limits.md), [0009](0009-character-profile.md), [0019](0019-answer-pipeline-and-evals.md)

## Context

"Who's the boss here", "where do I go next" and "is there a hidden room" can't be answered without the area, and players shouldn't have to say it. `Client.txt` already tells us ([0005](0005-game-interaction-limits.md) allows reading it), and the app already reads it on hotkey presses for the character ([0009](0009-character-profile.md)).

## Decision

- **Lines used**, all the player's own (a party member's move isn't logged this way): `Generating level N area "ID"` (the id and area level, the reliable part), `[SCENE] Set Source [Name]` and `[LOADING SCREEN] (Name) Duration` (the display name, about a second later), `Name has been slain.`, and the client-start line `src/engine/version` already knows. `Set Source [(null)]` is ignored. A name counts only when it follows a move and arrives within 60 s of it, so `Set Source [Act 5]` (the act map opened) is never taken for a place.
- **Tracker** (`src/engine/place/`, no Electron): the visits of this game session in order (at most 60), each with id, level, name, time, and deaths by name. Character select and `NULL` are "nowhere". Deaths are counted only under the saved character's name.
- **One reader.** `src/app/logTail.ts` replaces the offset code in `profile.ts`: the last 4 MB on the first read, then only what was appended, whole lines only, one read at a time. A log that was truncated, replaced by a longer one (the 64 bytes before our offset no longer match), or that grew past the window is read again from its tail and everything built from it is rebuilt. The character and the place share it, so neither can drift.
- **Staleness is decided by the game session, not by a clock.** A client-start line clears the tracker. After a restart or a reset, if the window holds no client-start line, the reader goes back 4 MB at a time (up to 32 MB) until it finds one, so a session that began before the window still has all its areas, and one that ended before it isn't current. An area is never presented from an earlier session. The log is read when a question is asked (not only on hotkey presses with an item), so the area is as of that moment.
- **Resolving the id** goes through `areaById(id)` (`src/engine/place/areas.ts`). The table is game data and belongs in the versioned database ([0003](0003-versioned-game-data.md)), built by #65 from `world_areas.json`; `setAreaLookup()` plugs it in. Until then a stand-in knows only what an id's shape says (`G6_1` is act 6, `G6_town` its town, `Hideout...` a hideout), and the log's name and level fill the rest. The log's level always wins: it is the instance the player is in. An area the table doesn't know still works from the log.
- **The line the model gets** is one compact block with the rule for using it, in the question's message (so a follow-up after moving has the new area), and nothing at all when the area is unknown:

  ```
  <place>
  The player is in Corrupted Expanse (Act 6, area level 61), entered 4 min ago. Before that: All That Remains (town). The player has died 2 times here this session.
  Context only: use it when the question is about a place, a route, a quest step, a boss or drops here; ignore it for everything else. Never open an answer with where the player is, and don't repeat it unless it is the answer.
  </place>
  ```

  Up to three earlier areas are listed, most recent first. A table with waypoints, bosses and exits adds them (`There is a waypoint here.`, `Bosses here: ...`, `Connects to: ...`, not for towns). The system prompt is unchanged.
- **First wiki search.** For a question about the place or the way ahead (matched by wording only: "where do I go", "boss here", "hidden room", "what's next", "area level", "I'm stuck"), the area's name is added as a hint, like an item's name. It isn't added to other questions, or when the question names something itself (a capitalised word after the first), so "who is the boss of the Grelwood" isn't pulled to the area the player is in.
- **History.** Each question is saved with its area name (`area` on the turn, optional, old files load). The history list shows the latest question's area next to the time when the thread has no item.
- **Evals.** A case may give `area` (id, level, name, minutes ago, areas before it); the runner builds the same line and hint as the app. The `place-` cases cover the way on, the boss, the area level, an area named that isn't the current one, a follow-up after moving, an unknown id, no known area, and two unrelated questions in which the area must not appear.
- **Map objectives** (the named side encounters the world map lists, like Tolling Bells in Noble Terraces) are in neither the repoe-fork export nor, so far, the wiki. For those questions the system prompt allows a web search, the one exception to keeping it for meta questions ([0021](0021-web-search-for-meta.md)). Without a search, or when it finds none, the answer says its sources don't list them and never implies the boss and waypoint are all there is.
- Nothing is added to the question panel.

## Consequences

- An area is only as fresh as the last read: a move made after the question was asked doesn't change that answer.
- Outside the campaign the stand-in knows no act or town; answers there rest on the log's name and level until #65's table is plugged in.
- A player who stays logged in at character select for hours, then asks, has "nowhere" until the first area of their next visit; a session left running with the game closed can't be told apart from one still running (the hotkey only works with the game or the panel in front).
- Deaths are counted by the saved character's name; with no saved character they aren't mentioned.
