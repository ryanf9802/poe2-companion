# 0026: Price check: a few filters that find comparable items

- **Status:** proposed
- **Date:** 2026-12-15
- **Issue:** #71, amended by #86 (the item is chosen among several) and #124 (a view of its own, replaced in #129 by typed requests)
- **Builds on:** [0016](0016-ask-first-panel.md), [0019](0019-answer-pipeline-and-evals.md), [0025](0025-market-filters.md)
- **Extended by:** [0027](0027-price-estimate.md): with the experimental trade lookups turned on, the answer leads with an estimated price. With them off (the default) everything below is unchanged.

## Context

The game's own price check (Shift+Alt+click on an item) fills the Market with every modifier of the item at its exact roll, so it usually finds nothing. The maintainer wants a quicker and more useful check. Unless the experimental trade lookups of [0027](0027-price-estimate.md) are on, the app can't see listings or prices ([0005](0005-game-interaction-limits.md), #35), so what it can do is say which few modifiers to search on and at what minimum, as the card of [0025](0025-market-filters.md).

## Decision

- **Engine** (`src/engine/market/pricecheck.ts`, pure): from the analysed item (`ItemReport`: its modifiers with the tier each rolled in, from the game data) it builds a `MarketCardData`. No profile, level, model or network is needed. The card is the same component as 0025's, with a few more optional fields (`name`, `searchName`, `facts`, `leftOut`, `twoNumber`), a new row basis `item` (the row's `current` is the item's own roll) and the same Copy buttons and pinned panel.
- **The rule, for a rare item.** Each explicit modifier line with one number is a candidate.
  - **Minimum:** the lower bound of the tier the line rolled in (never above the item's own roll). So an item of that tier or better matches, and the item itself always does.
  - **Weight of the line:** its kind times the height of its tier (T1 counts 1, falling to 0 at the bottom of the ladder). Kinds, by the words of the stat text (`WEIGHTS`, no game numbers): skill levels, physical damage, attack and cast speed and critical stats first, then movement speed, spirit, life and skill speed, then resistances, then everything else. Filler (accuracy, light radius, attribute requirements, single attributes, regeneration, leech, flask lines) weighs nothing.
  - **Left out, but named with the reason:** filler, lines in the lower half of their ladder ("low tier"), lines whose tier can't be found in the game data, and anything past five rows.
  - **Start with two filters** (`START_FILTERS`): every filter must match at once, so three or four strong rolls on one item are rare. Up to three more are listed as "Too many results? Add:". No third starting filter was found worth its cost, so "three at most" is not used.
  - **Resistances together:** of several single elemental resistances only the best starts the search, the others wait behind the rest, and a total ("total Elemental Resistance", at least the sum of their minimums) is offered as one filter. That wording is unverified and the card says so; it counts any mix, so it is looser than the rows.
  - **No results?** Lower the least important starting filter to the lower bound of the next tier down, then drop it. A corrupted item adds "allow uncorrupted items".
- **Weapons:** the same rule over the weapon's modifiers (damage, speed and critical weigh most), and the card shows the item's DPS from the existing calculator. Lines with two numbers (`Adds # to #`) can't take one minimum: they are named on the card under "Also rolls, no minimum", with their tier, and never dropped. With only low tiers the card says nothing stands out, with the DPS.
- **Uniques:** searched by name (a Copy button). A unique has no tiers in the data, so only rolls whose range the copy showed and that sit in the upper half of their range become filters, two at most, with a minimum halfway between the bottom of the range and the roll, rounded down. Other rolls are named as left out. A copy that shows no ranges gives the name alone and a note saying so.
- **Other items** ([0027](0027-price-estimate.md) extends this to every item a player can list): a normal item, a magic item and a gem get a card of their own (the base type or name to copy, and for a magic item its modifiers as rows), not a sentence; currency, runes, soul cores, essences and omens show the existing exchange rate for the stack (`describeRate`), and a card with the name to copy when the exchange has no market for them. What can never be listed (an unidentified item, a quest item, one bound to a character or account) gets one plain sentence naming the item. Hidden (unrevealed) modifiers aren't searched and the card says so.
- **A rare with no modifier in the top half of its tiers**, in a slot with no DPS or defence to compare on (ring, amulet, belt, jewel), starts from its best one or two modifiers anyway, whatever their tier, and the card says so; with the site's list, the total elemental resistance can stand in. Weapons keep their DPS and armour its defence.
- **Elemental damage** is read from the `Elemental Damage` line or from the `Fire`, `Cold` and `Lightning Damage` lines (a tooltip such as "Cold Damage: 7-8 (cold)"), and `Chaos Damage` counts in the DPS but not as elemental.
- **No model, no key.** A price request typed in words (see "Amended: asked for in words" below) is answered by the engine with the card as a normal answer, in the conversation and in history. The same card is available to the model as `price_check` (an optional `item` ref; without one it uses the item added last in the latest question that had items, and the result says which item it used) for "price check", "what's this worth", "how much is this". The tool text tells the model it knows no price and must never state, estimate or compare one; it may say which stats matter and which are filler. The prompt says the same. The existing filter-advice remover ([0025](0025-market-filters.md)) still runs on those answers, and everything that matters is on the card.
- **A question that is only a price question skips the model.** See "Amended: asked for in words": `isPriceQuestion` accepts a short list of shapes ("price check", "pc", "how much is this worth", ...) and anything more goes to the model. The eval runner routes these the same way, so the cases test what the player gets, and reports them with no model call and cost 0.
- **No value judgements, in code.** Live runs showed models calling items "low-value" or "not worth much" with no data. After a `price_check` result (not a currency rate), `withoutValueJudgements` (next to `withoutFilterAdvice`) removes sentences that call an item worthless, low or high value, vendor trash, cheap or expensive, "not worth much", or say something raises or cuts its price or resale value. If that removes the verdict, or everything, the engine's headline takes its place; an answer is never empty. Answers without a `price_check` result and exchange rates are not touched. The engine's own wording follows the same rule: the normal and magic item messages say what can't be searched, not what the item is worth.
- **Evals** (`evals/cases/pricecheck.json`): rare helmet, "what's this worth", a weapon, a unique, a magic item, currency; checked on the card and for any price stated.

### Amended: asked for in words (#129, replacing the view and window of #124 and #126)

The Price check button and Ctrl+P are gone, and so are the view and the window that briefly replaced them: a price check is a turn of the conversation again, asked for in words.

- **No key, button or window.** The player types a price request with an item in the question (or, with none, about the thread's latest item).
- **The detector** (`isPriceQuestion`, pure, with tests): after lowercasing and dropping punctuation, the question's own words (its items taken out) must be one of a few shapes and nothing more: "price check" / "pricecheck" / "pc" / "p/c" / "price" / "value" / "cost" / "estimated cost|price|value" / "worth" (each optionally "this", "it", "that", "please"); "price this", "value it"; "what's (this|it|its) worth|price|value"; "how much" with optionally "is this", "does it cost", "is this worth"; "how much should/can I sell|list|ask for|get for (it)"; "what can I sell this for"; "is this worth anything|selling|much". Anything else goes to the model: "is it worth using?", "is this worth equipping", "what's this worth to my build", "how much damage", "price check this and tell me if I should use it". The model has the `price_check` tool, so a mixed question still gets a price.
- **Which items** (`priceTargets`): every item the question holds, in order, each once ("pc [a] [b]" checks both, each under its name with a card of its own); with none, the thread's latest item (the one added last).
- **The turn** shows the player's own words ("[Doom Crown] price check"), not "Price check: [item]". It is answered by the engine (no model, no key, also with AI off), with the trade estimate on top when that setting is on and the exchange rate for currency, saved in the thread and in history with its cards, and reported with Something wrong? like any answer. Saved threads that hold the old "Price check: ..." turns, including ones that carry a `context` for the model (from "Ask about this"), still open.

## Not verified in the live game

- The Market's stat wording ([0025](0025-market-filters.md)), the pseudo total's wording, and whether it has a name search that takes a unique's name or a corrupted filter, as the card assumes.
- Whether the minimums find comparable items in practice: the tier lower bound and the weights are our rule, not measured against listings.
- The rule for uniques (halfway) is a judgement, not data.

## Consequences

- The check is instant and works without a key; its advice is the engine's, so a small model can't turn it the wrong way round.
- It will say "nothing stands out" for ordinary rares, which is honest but offers nothing to search except the base type and the DPS.
- Weights are by stat words, so a new stat the game adds counts as "everything else" until one is added.
