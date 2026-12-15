# 0016: The panel opens on a question box, and answers carry components

- **Status:** accepted
- **Date:** 2026-12-15
- **Issue:** #53

## Context

The hotkey over an item opened an engine panel (mod tiers, upgrades) with the question box under it, reached by a second press. That showed information nobody asked for, and long answers were plain text. The maintainer decided that the hotkey always opens a question box with the cursor in it, and that history, gear and settings must be quick to reach by keyboard and mouse.

## Decision

- **Opening.** The box shows at once without focus, because the game must still receive the one copy keypress ([0005](0005-game-interaction-limits.md)). When the copy finishes the panel takes focus (about 0.1 s over an item, 0.2 s over nothing). The hovered item is a chip in the box; its x drops the item from the question's context. The chip can't be removed once a question was asked in the thread. A late copy attaches the chip only if nothing was typed or asked. Keys pressed before focus arrives go to the game, as they would without the app. The box is shown dimmed until then.
- **Quick access.** One quiet row under the box: History (Ctrl+H), Gear (Ctrl+G), Settings (Ctrl+,). They are shortcuts of the focused panel, not global hotkeys, and are plain buttons for Tab and Enter. Suggested-question chips are gone. The header bar shows only in the other views.
- **Components.** The model puts `[[item:REF]]` or `[[compare:REF_A,REF_B]]` on its own line; REF is `hovered` or a gear slot id. The app resolves them from engine data when the answer is final (`src/engine/components.ts`, markers in `src/engine/markers.ts`) and stores that data with the turn in history, so an old answer keeps its numbers. While streaming a marker line is a quiet placeholder, never raw text. Unknown or unresolvable components are dropped and logged.
- **Comparison rows** cover DPS, physical and elemental DPS, attacks per second, armour, evasion and energy shield, and every mod stat summed per stat (implicits and runes included), at most 8 rows, equal rows left out. Red and green appear only for stats where more is clearly better.
- **Enter on an empty box with a chip** shows the item card, the best upgrade, a comparison with each saved slot it could go in (not the same item), and "Wearing this?". No AI is involved, so it is also the path without an API key. Without a chip it does nothing.
- **What the model is told.** The engine's comparison of the hovered item against the saved gear in its slot(s), so the verdict matches the component, and the slot ids that hold gear. Answers are a bold verdict, then a component or 2-4 bullets, then sources, and don't repeat a component's numbers.
- **Panel motion and size.** The page fades and scales in and out (about 140 ms and 100 ms, transform and opacity only) from an origin point main provides; the window stays shown, and goes transparent only after the fade. Closing hands focus and clicks back to the game at once. The window grows with the content up to 80% of the work area height, away from the edge nearest the origin; beyond that only the conversation scrolls, with a "More" hint when text is below.
- **Unsent text is kept.** Closing the panel or visiting another view keeps what was typed until it is sent or cleared. The next opening brings back the thread and item it was typed for; over another item, the text stays and that item is attached. It isn't kept across a restart of the app.

## Consequences

- One press now takes the game's focus (it mutes its sound and hides its tooltip while the panel is up). That was the maintainer's call.
- Per-mod ranges and next-tier details of the old item view are gone from the card; the card shows tier, tier count and roll.
- The cursor-distance auto-close now only serves the gear summary that shows after recording.
- The app test can script the model (test mode only), so the whole ask path is covered without a key.
