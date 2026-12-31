# 0012: Wiki text search without a native database

- **Status:** proposed
- **Date:** 2026-12-14
- **Issue:** #7

> Superseded in part by [0035](0035-model-required.md): the app always needs a model, so what is said here about working without a key or with AI off no longer applies.

## Context

Mechanics questions (about 30% of what players ask) are answered by poe2wiki.net, and the model alone guesses at them. Issue #7 suggested an FTS5 (SQLite) index. SQLite in Electron means a native module (`better-sqlite3`) that has to be rebuilt for Electron's ABI on every Electron upgrade, which works against the "one installer, nothing to set up" principle. `koffi` and `uiohook-napi` already bring enough of that pain.

The text is small. The wiki's mechanics, keyword, gem and core item pages come to a few thousand short sections.

## Decision

- Fetch pages through the MediaWiki API (identifying User-Agent, one request per second, 50 titles per request, incremental updates by last-revision timestamp), clean the wikitext to plain text, and split it into sections of at most about 1200 characters.
- Store them as plain JSON in `data/wiki-index.json` (gitignored, built by `npm run wiki`, like `game-data.json`). Each page keeps its title, URL, last-edit time, licence (CC BY-NC-SA 3.0) and an attribution string.
- Search with our own BM25 (about 150 lines, no dependencies), rebuilt in memory at startup. Title and heading matches count extra, and a page whose title appears in the question gets a bonus.
- The top sections go to the model as a labelled, size-capped context block, and the page links are shown under the answer with the attribution. Without an AI key the best excerpt is shown directly. Without the index file the app behaves as before.

## Consequences

- No native module and no rebuild step. The index is a file the app can replace.
- BM25 with a light stemmer is lexical: it won't match synonyms the wiki doesn't use. If evals show that matters, embeddings or SQLite FTS can replace `WikiSearch` behind the same `search()` signature without touching the data file.
- Loading parses the whole file and tokenises every section at startup. That is fine at this size; if the index grows past a few tens of MB, store the postings in the file or move to SQLite.
- The wiki text is CC BY-NC-SA licensed. We show the source and licence with every use. The "NonCommercial" part is a constraint on what the project can become.
