# 0017: The companion icon, and where the panel opens

- **Status:** accepted
- **Date:** 2026-12-14
- **Issue:** #55

## Context

The panel only exists while open, so nothing tells the player whether the companion is thinking, has an answer waiting, or is recording gear. The panel also opened "away from the cursor", which put it somewhere different every time.

## Decision

- A small round **companion icon** window sits over the game. Click toggles the panel (on the unread or running answer if there is one, else the question box); it never copies an item. Dragging with the left button (more than 4 px) moves it and never counts as a click. The position is saved relative to a display's work area and clamped on start and when displays change.
- Like the panel it is never hidden: when not wanted it has opacity 0 and ignores the mouse (a shown/hidden window makes Windows flip a borderless game's presentation mode). It is `focusable: false`, so clicking it never takes focus from the game. It sends no input to anything (decision 0005).
- It shows only while the game or the panel is the active window, checked every 300 ms with nothing done when nothing changed; it hides only after about 1 s of being unwanted, so focus moving between the game and the panel doesn't flicker it. A setting, "Show companion icon" (on by default), turns it off.
- States, in priority order: recording, problem (last question failed, until the panel is opened), thinking (moving ring, the only animation), answer ready (badge until read), idle (dimmed). Each has its own shape, not only a colour. Transitions are 100 to 140 ms and respect `prefers-reduced-motion`.
- The panel always opens beside the icon (`panelPlacement`), by hotkey as well as by click, also with the icon turned off (it uses the spot the icon would have). The side with more room is used. The panel keeps its top edge when the icon is in the upper half of the screen and its bottom edge in the lower half, so growing answers never move the edge nearest the icon. While the panel is open and the icon is dragged, the panel follows.
- Default position: the left edge, 55% of the way down. PoE2's HUD has the life and mana globes in the bottom corners, flasks and skills along the bottom, the minimap top right, the quest tracker on the right and the party list top left; the left edge below the middle is clear in the default layout. This comes from the default layout, not from measuring the game; the player can move it.

## Consequences

- One extra small always-present window and a 300 ms foreground check.
- Panel placement no longer depends on the cursor, so it is predictable; the cursor-travel auto-hide still applies when the hotkey opens the panel without focus.
