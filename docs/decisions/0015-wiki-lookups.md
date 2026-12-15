# 0015: The model looks things up on the wiki before answering

- **Status:** proposed
- **Date:** 2026-12-14
- **Issue:** #7

## Context

Each question got one automatic search of the local wiki index (0012), and the model answered from whatever came back. "How many waypoints are in the game" got "no fixed count is listed", although the wiki holds the answer: its structured `areas` table has a `has_waypoint` flag. Many "how many", "which" and "highest" questions have answers like that, in tables or spread over several pages.

## Decision

- The first search still runs, so simple questions are answered in one call.
- The model also gets tools: search the wiki, read a page, query a fixed list of the wiki's structured (Cargo) tables, and list a table's fields. It can use them for up to 6 rounds, then has to answer.
- Search and pages use the local index first. Pages outside it, and tables, are read live: one request per second, an 8-second timeout, no retries, and results kept in memory.
- The model must look before saying the wiki doesn't cover something, and work the answer out when no page states it. If it still can't, it gives an estimate and says so.
- Only search words, page titles and table queries go to the wiki. The profile, gear and question text are not sent.
- The model names the pages it used on a last line, which the panel shows as links.

## Consequences

- Harder questions take several model calls, so they are slower and cost more. The panel shows what is being looked up.
- Table rows include unused entries and variants, so counts need checking; the prompt and tool description say so.
- Live lookups need poe2wiki to be reachable. When it isn't, the model is told and answers from the local index.
