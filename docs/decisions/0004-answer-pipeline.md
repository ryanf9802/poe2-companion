# 0004: Answer pipeline

- **Status:** accepted; model and provider choice superseded by 0007
- **Date:** 2026-12-14

## Context

About 40% of real questions are crafting decisions on one item, and chat answers to them kept guessing tier ranges and doing math by hand. Answers need to arrive in a couple of seconds, and the tools are local (clipboard, database, character profile).

## Decision

- **Gather context first, then make one model call.** For an item, the engine parses the copied text, looks up tier tables for its base and item level, and runs calculators *before* calling the model. Most answers then need a single round trip.
- **The tool loop runs in the app** (Anthropic TypeScript SDK, Messages API with the tool runner, streamed into the panel), not in a hosted agent service: the tools are local and latency matters.
- **Model:** Claude Opus 5.5 with adaptive thinking. Effort `low` for lookups, `medium` for crafting and build reasoning. Prompt caching on the system prompt and tool list.
- **Sources in order of trust:** local database (datamined data, wiki) → calculators → build data (PoB, poe.ninja) → community (server-side web search limited to reddit.com, pathofexile.com, poe2wiki.net, poe2db.tw). Community claims are labelled as such.
- **Vision** only for screens that can't be copied as text.
- **The character profile** (class, ascendancy, skill, damage and defence type, resistances) is sent with every question.

## Consequences

- Answers to item questions are exact and fast.
- Engine tools are shared by the overlay and the MCP server, so they can be tested from coding agents before the overlay exists.
- v1 depends on one model provider. The engine itself has no LLM dependency.
