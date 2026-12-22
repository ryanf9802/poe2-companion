# 0005: How the app may interact with the game

- **Status:** accepted
- **Date:** 2026-12-14
- **Note (#86):** with the panel focused and the cursor outside it, a hotkey press hands focus to the game, waits 40 ms and sends the one copy keypress as always; a press during a copy is ignored, never queued ([0016](0016-ask-first-panel.md)).
- **Note (#85):** the app no longer captures the screen. The only use was reading support names while recording gear ([0009](0009-character-profile.md)), and that was removed.
- **See also:** [0033](0033-game-settings-folder.md) adds read-only access to the game's settings folder (config keys, item filters, build files).

## Context

Grinding Gear Games allows third-party tools that don't automate gameplay or read game memory. The project will be public, and players must not risk their accounts by using it.

## Decision

The app may only:

- read the clipboard after sending **one** copy keypress (Ctrl+C or Ctrl+Alt+C) per hotkey press,
- read the game's log file (`Client.txt`),
- capture the screen,
- draw an overlay window.

Capturing the screen is within the limits but unused today: the app uses the clipboard, the log file and its own windows.

It never reads or writes game memory, never injects into the game process, never sends more than one key action per user hotkey press, and never automates gameplay or trading.

## Consequences

- Some context (like the open crafting window's mode) has to come from screen capture instead of game state.
- The same limits apply to every contributor and feature. A feature that needs more is out of scope.
