# 0005: How the app may interact with the game

- **Status:** accepted
- **Date:** 2026-12-14

## Context

Grinding Gear Games allows third-party tools that don't automate gameplay or read game memory. The project will be public, and players must not risk their accounts by using it.

## Decision

The app may only:

- read the clipboard after sending **one** copy keypress (Ctrl+C or Ctrl+Alt+C) per hotkey press,
- read the game's log file (`Client.txt`),
- capture the screen,
- draw an overlay window.

It never reads or writes game memory, never injects into the game process, never sends more than one key action per user hotkey press, and never automates gameplay or trading.

## Consequences

- Some context (like the open crafting window's mode) has to come from screen capture instead of game state.
- The same limits apply to every contributor and feature. A feature that needs more is out of scope.
