# 0029: Ranking several things by value

- **Status:** proposed
- **Date:** 2026-12-21
- **Builds on:** [0026](0026-price-check.md), [0027](0027-price-estimate.md), [0018](0018-currency-rates.md)

## Context

"Which of these is worth the most?" over several items never got a straight answer. The model called `price_check` on a few at once, some were rate limited, and the answer opened with one item's headline ("Worth 1 Exalted at most") because a single check's headline and numbers were forced onto the whole answer; the other items' prices were then removed by the stated-price filter, which knew only the first result's numbers.

## Decision

- **A ranking is made in code.** A question that asks for the highest, lowest or a ranking by value, over two or more attached items, the thread's latest items, or things it names (`which unique is worth the most: a, b, c`), is detected from its words (`src/engine/market/compare.ts`). If that is all it asks, the app answers it itself with no model, so it works with AI off for exchange items. The answer is one bold line (`Highest: Omen of X, about 60 Exalted.`), one table (rank, item, price in Exalted, where the number comes from) and a note of how many were priced. Prices are in Exalted, with Divine added from one Divine up. An item with no price keeps its row with the reason.
- **Sources.** Currency, omens and other exchange items use the exchange's rate (no trade site request). Other items use the trade lookup of 0027: the estimate, or for a named thing the middle of the sampled asking prices; a glut is shown as "at most". With the lookup off such rows say so.
- **One at a time.** Items are priced in sequence, never in parallel, exchange items first, each its own price check (3 searches and 1 fetch at most, saved results used). A batch waits up to 20 seconds on the site's limits per request (a single press still waits 3), with a progress line ("Checking 3 of 8"), within 3 minutes in all. After a rate limit longer than that the remaining trade items say so and are not tried. A batch is cut at 12 items and the ranking says how many were left out.
- **Mixed questions** ("which is worth most, and should I sell it") go to the model, whose `price_check` tool takes several things at once (`items`, `names` or `all`). It gets the whole ranking as facts and the bold line to open with; the app puts the table in the answer. The tool runner runs price checks one after another even when the model asks for several in one turn.
- **No single headline on a multi-item answer.** After several price checks the stated-price filter allows every number of every result (and of the ranking, and of any exchange rate checked in the same answer), and no one item's headline is put in front of the answer.
