# 0006: Interaction model: the player asks, the app attaches context

- **Status:** accepted
- **Date:** 2026-12-14
- **Issue:** #23

## Context

The same item comes with very different questions: "which affix to tier up", "can I desecrate this", "why is this worse than my current one". Guessing the question from the item would usually be wrong. What players shouldn't have to do is *explain the context*. That's the slow part of asking a chatbot.

## Decision

**One hotkey collects context and opens an ask box. The app never answers a question nobody asked.**

- **Tap the hotkey** (over an item or not): a small panel opens with the text box focused. Type the question and press Enter.
- **Hold the hotkey:** speak while holding, release to send. The panel shows the transcript as the question, so a misheard word is visible and can be corrected with a follow-up (#25).
- **Context is attached automatically** and shown as chips above the box: item (copied with one Ctrl+Alt+C, decision 0005), zone, character. Each chip can be removed before asking.
- **Suggested questions:** 2-3 per item type, asked by pressing 1-3 (#24). They're shortcuts only and never run on their own.
- **Follow-ups** go in the same panel and keep the context, like a thread.
- **Compare:** with the panel open, press the hotkey over a second item to add it.
- **Screen region:** a second hotkey attaches a capture of what can't be copied as text (e.g. crafting windows).
- **Esc** closes the panel and returns keyboard focus to the game.

## Consequences

- Questions can be short ("which affix to tier up?") because the context is already there.
- The overlay must take keyboard focus and give it back reliably. This is the riskiest part and must be tested in the game early (#11).
- Voice adds a speech-to-text engine. A local engine is preferred, so there's no extra account and audio stays on the machine. The choice gets its own decision record (#25).
- Telling a tap from a hold adds a short delay before the panel appears. It must stay unnoticeable.
