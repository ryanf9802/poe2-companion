# 0030: Documents: lists and tables the companion builds and keeps in a conversation

- **Status:** accepted
- **Date:** 2026-12-17
- **Issue:** #130
- **Builds on:** [0003](0003-versioned-game-data.md), [0016](0016-ask-first-panel.md), [0019](0019-answer-pipeline-and-evals.md), [0022](0022-game-data-tables.md), [0025](0025-market-filters.md)

## Context

Asked for every normal body armour base (for a knight-looking transmog), the model found 157 but listed about 20 and said some names were cut off. A long list does not belong in an answer: it gets cut, nothing can be ticked off as the player looks at pieces, and a name can't be copied for a search. The maintainer asked for documents the companion can create and maintain: a list with checkboxes and a Copy button, or a table with formulas, scoped to the session, with History showing which sessions have them.

## Decision

- **A document belongs to a thread** (`Thread.docs`, `src/app/history.ts`), up to five, saved with it in `history.json`, and back whenever the thread is reopened (History, Up and Down, an update restart). Files without `docs` load as before. Types and logic are pure, in `src/engine/docs/`.
- **One table, two looks.** A `Doc` has columns (text, number or check), rows with stable ids (`r1`...), and options: a column whose text the row's Copy button copies (`copyColumn`), a source label. A *list* is the table with a checkbox column first and Copy buttons; a *sheet* shows row numbers and column letters so formulas can use `B3`. One renderer (`src/app/renderer/docView.ts`).
- **Formulas are computed in code** (`formula.ts`): a tokenizer, a parser into a small tree and an evaluator; no `eval`, no `Function`, so a formula can run nothing but its own grammar. `+ - * / ( )`, comparisons, text and TRUE/FALSE, column names (a bare name is this row's cell, and a whole column inside a function: `=Qty*Price`, `SUM(Cost)`; `[Armour Class]` for names with spaces), cells and ranges (`B3`, `A1:B5`, counted from the first row), `SUM AVG MIN MAX COUNT COUNTIF ROUND IF`. `COUNTIF` takes TRUE, a value or a test (`">=30"`), so it counts ticked rows. A column can carry a formula for every row and a footer formula; the footer is not a row, so `SUM(Cost)` in it doesn't count itself. Errors are values shown in the cell (`#DIV/0!`, `#NAME?`, `#PARSE!`, `#VALUE!`, `#REF!`, `#CYCLE!`), never exceptions; formula length, nesting and node count are capped. A formula the model sets that can't be read, or names a column that isn't there, is turned away with the reason (the columns are listed).
- **One tool, `document`** (`src/answer/docsTool.ts`; offered with the other tools): `create` (title, kind, columns, typed rows as objects keyed by column name, `fill`), `update` (title, add and remove rows by id or main text, `remove_checked`, `set` cells, add or redefine columns, remove columns, sort, `copy_column`, `fill`), `read` (all, or only checked or unchecked rows, paged) and `delete`. A refusal is a message the model can act on. The result tells the model to put `[[doc:ID]]` on its own line and say in one line what changed. The app adds the marker for any document the answer created or changed if the model left it out.
- **A live document, drawn once.** `[[doc:d1]]` resolves to `{type: "doc", id}`; the document itself is the thread's current one. It is drawn in full under the latest answer that placed it; under earlier answers a line says it moved. An update changes the same document, never a copy.
- **Rows from the game data are built in code** (`fill.ts`): `bases` (every base of an item class from the bases data, not the runeforged ones, filtered by attributes and level, groups in the order the model asks, then the usual order Strength, Strength/Dexterity, Dexterity, ...; inside a group by level) or `table` (rows of any `query_game_data` table with its filters, sort and fields, through `GameTables.select`). The model never types a list a tool can give. Attributes come from the base's armour tag (`str_dex_armour`) or, for weapons, what it requires. The bases data holds no rarity: every base can drop as Normal, so there is no rarity filter.
- **The player edits without the model.** A tick goes over the `doc:edit` channel, is applied by main to the thread's documents and saved at once (also with AI off). Copy writes the row's text to the clipboard only on a click (the existing `copy` channel).
- **The model sees the state.** The thread's documents go at the start of the question's message (`<documents>`): a short list in full, a long one as its header and the ticked rows only, with how to read the rest, at most 3500 characters in all. "Which haven't I looked at" and "remove the ones I ticked" work from that and from `read`.
- **Look and size.** Compact table, at most 300 px high, scrolling inside itself with a sticky header (and footer), a filter box from 12 rows, "Copy all" (tab-separated text). It sits in the thread, so the panel's height cap stays with the main process and the page never reads the window's size back.
- **History** marks a thread that has documents with a table icon and the title (or "N documents"), the thread bar counts them, and History can show only those threads.
- **"All of them" makes the document, in code** (`src/answer/listAll.ts`). A question that asks for all, every, each or a list of a category the game data can enumerate (bases of a class, gems, uniques, passives, areas...) gets a `<lookup_required>` note, and the loop asks once more ("make the document; don't list or offer") when the model answers without creating or updating one. The same nudge follows any `query_game_data` list that matched more than 25 rows. This came from the first live run: the model searched the wiki's items table, wrote a partial list ("about 110", "157") and offered a checklist.
- **Bases come from the game data, never the wiki.** With the base data loaded, a `query_wiki_table` on the items table that filters by class or rarity is turned away with the route (document `fill`), as 0022 does for other replaced wiki tables, and the `query_game_data` text says base items are the document's. A `bases` table in `query_game_data` was not added: it would change the tables' schema and file for one use, and `fill` already reads the same bases data, so the count is one (152 body armour bases in 1.0.0.5.2). The answer states the count the tool gives in one line.
- **Grouping.** A document can name a `groupColumn`: its value heads each run of rows as a header line with the count (fill sets it to Type for bases) and it is not drawn as a column. Numeric headers are shortened for display (Lv, Arm, Eva, ES; the full name is the tooltip). A table still wider than the panel hides its right-most columns (never the checkbox, the first text column or Copy) instead of scrolling sideways; Copy all has every column.
- **A follow-up that refers back** ("also do helmets, same thing") makes a second document of the same shape (the prompt says so; eval case `docs-follow-up-same-shape-helmets`).
- **Prompt cost.** One short rules block (about 720 characters) and the tool's description and schema (about 2,700 characters) are sent with every question: roughly 960 tokens. The thread's document state is added when there is one.
- **Evals** (`evals/cases/documents.json`): all the body armour bases as a document, a follow-up that must use the ticks, a follow-up that removes the ticked rows, and a sheet whose total the app computes. New `document` check.

## Changed from the proposal

- No rarity parameter in `fill` (the data has none, see above).
- A sheet is not given a Copy column by default, and a list's Copy column defaults to its first text column.
- Added `delete`, because five documents per thread is a limit and the player may ask to drop one.

## Not verified in the live game

- How the in-game Market's name search takes a pasted base name. Copy only copies the text.
- Real model behaviour: the eval cases have not been run against a live model; the app test uses a scripted model.

## Consequences

- A long list is exact and complete, costs the model one short call, and the player can work through it.
- Documents add a few hundred tokens to every question (rules and tool schema) and a compact state block to questions in a thread that has a document.
- A document's rows are plain JSON in the history file (a 150-row list is about 15 KB), capped at 400 rows and 5 documents per thread.
