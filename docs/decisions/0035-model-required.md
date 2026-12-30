# 0035: The companion always needs a model

- **Status:** accepted
- **Date:** 2026-12-29
- **Issue:** #167

## Context

The app shipped as useful with or without AI: with no key, questions returned a wiki or game data excerpt, and since 0.1.1 the model list ended with "Off (no AI)", with one gate that stopped every provider call while it was chosen. In practice the companion is not much use without a model, and keeping two ways of working meant a second path to build, word and test for every feature. A new player also had to find Settings before the app did what it was for.

## Decision

The companion always needs a model.

- "Off (no AI)", the engine-only answers for players without a key, and the gate that enforced "off" are removed. A saved "off" becomes the default model when settings load.
- While no provider has a usable key, the hotkey and the companion icon open a one-screen setup in the panel (provider, key, where to get one, model, **Check and start**) in place of the question box. No item is copied and no question or price check runs.
- With no key, setup also opens by itself when the app starts, without taking focus from the game, so a new player needn't find the hotkey first.
- The key is checked with the provider's model list, which costs nothing, and stored encrypted as before. Settings keeps its key management; removing the last key brings setup back.
- If the chosen model's provider has no key but another has, the app moves to that provider's model at startup and when a key is removed.
- The engine still does the exact work: its tools are the model's tools, and item cards, plain price requests and rankings are still answered by the app without a model call, once set up.

This supersedes the parts of [0012](0012-wiki-search.md), [0016](0016-ask-first-panel.md), [0026](0026-price-check.md) and [0029](0029-rank-by-value.md) that describe working without a key or with AI off.

## Consequences

One way of working to build and test, and a new player is led straight to a working app. In return, nothing works before the player has an API key with credit, and there is no switch to stop all AI requests: removing the key or quitting the app does that.
