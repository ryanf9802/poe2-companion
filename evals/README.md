# Evals

Real and hand-written questions with checks, run through the same answer pipeline the app uses (decision [0019](../docs/decisions/0019-answer-pipeline-and-evals.md)). `npm run eval -- --help` lists every option. **Runs spend API money; CI never runs them.**

## Cases

`cases/*.json`: arrays of cases. A case has a question, optional hovered `item` (the item attached to the question) or several `items` (the question writes them as `{1}`, `{2}`, which the runner turns into `[item1: Name]` as the app sends them; a question with none is about the latest items), a `memory` (what the app remembers, and whether the case offers the remember and forget tools; see [development.md](../docs/development.md#memory)), a `character`, earlier turns in `history` (a turn may name the `item` or `items` it held: `follow-item-changed-mid-thread`), the `gameVersion` it was written for, `checks`, and `notes` saying where its facts come from.

| File | What it is |
|---|---|
| `item`, `mechanics`, `build`, `currency`, `data` | The first 25: real failures and common questions. |
| `following` | Follow-ups that make no sense alone (#98): the Sandblast socket conversation and others across topics, and one that changes the subject. Ids start `follow-sockets-` and `follow-ctx-`. |
| `gamedata` | Counts, lists, definitions and stats from the game's own tables (decision [0022](../docs/decisions/0022-game-data-tables.md)). Ids start `gd-`. |
| `meta` | No single right answer. Offered the web search; scored per criterion, not as a pass rate (decision [0021](../docs/decisions/0021-web-search-for-meta.md)). |
| `traps`, `multistep`, `reasoning`, `profile`, `honesty`, `following` | Harder cases, where a weaker model plausibly goes wrong. Ids start `trap-`, `multi-`, `reason-`, `profile-`, `honest-`, `follow-`. |
| `patchnotes` | 13 questions about what changed and when, answered from the official notes (decision [0024](../docs/decisions/0024-patch-notes.md)). Ids start `patch-`. |
| `market` | What to search for in the in-game Market (decision [0025](../docs/decisions/0025-market-filters.md)): the model picks the stats, the engine makes the card. Checked on the card (`marketCard`), not on the prose. Ids start `market-`. |
| `pricecheck` | "Price check", "what's this worth" for the hovered item (decision [0026](../docs/decisions/0026-price-check.md)): a card from the engine, never a price. Ids start `price-`. |
| `multi-item` | Several items in one message (decision [0016](../docs/decisions/0016-ask-first-panel.md), #86): two drops compared by their position in the sentence, "which of these is best" with four items (compact facts), a follow-up about "the second one", and a Market search for one of two named items. Ids start `items-`. |
| `filters` | The player's item filter (decision [0033](../docs/decisions/0033-game-settings-folder.md)): which filter, why an item is hidden, what depends on the area level, which strictness, and that a Path of Building code doesn't work in game. A case's `filters` names a fixture settings folder (`src/engine/filter/fixtures.ts`). Ids start `filter-`. |
| `place` | Where the player is (decision [0023](../docs/decisions/0023-player-location.md)). A case gives `area`: the id and level from the log, the name, minutes since entering and the areas before. Ids start `place-`. |
| `passives` | Which passives fit a build, and modifiers the build rules out (decision [0032](../docs/decisions/0032-build-synergy.md)): a fire Strike build, a minion build, a spell build, an ascendancy question, a synergy question and a ring with Iron Reflexes. Made-up builds and items. Checked in code against the app's own shortlist for the build (`passivesFromShortlist`, `noRuledOutPassives`); needs the real tables (`npm run data`). Ids start `passives-` and `gear-conflict-`. |

The harder cases:

- **Traps:** a false premise (`trap-efficiency-spirit-premise`, `trap-weapon-set-extra`), similar names or tiers (`trap-similar-names-ea`, `trap-rageforged-tiers`), a misleading first search result (`trap-misleading-first-hit`), unused rows and duplicates in counts (`trap-towns-count`, `trap-act4-waypoints`).
- **Several steps:** totals and comparisons across pages (`multi-skulls-spirit`, `multi-three-skills-spirit`, `multi-spirit-enough`, `multi-three-way-tie`) and currency chains (`multi-currency-chain`, `multi-currency-sum`).
- **Item reasoning:** corrupted, item level cap, best available tier, no open affix, a false premise about the item (`reason-*`).
- **Profile:** advice that must respect the saved level or weapon (`profile-*`).
- **Honesty:** nothing in any source, so the right answer says so (`honest-*`).
- **Following instructions:** a one-word question and follow-ups that need the earlier turn (`follow-*`).
- **Patch notes:** a nerf (`patch-nerf-snipe-explosion`, `patch-hotfix-nerf`), a buff, a removal (`patch-removed-interludes`, `patch-removed-refutation`), something new, a change history over four versions, a small version's summary, a false premise (`patch-false-premise-removed-cyclone`), a hotfix whose notes don't exist yet (`patch-unknown-*`, which set `playerVersion` to `1.0.0b`: a made-up change fails, and so does "unchanged") and two wiki pages that predate 1.0 and are corrected by the notes (`patch-corrects-*`). Their proof is a quoted entry of the notes in `notes`.
- **Place:** the way on, the boss and the level of the area the player is in (`place-where-next-campaign`, `place-boss-here`, `place-area-level`), an area named that isn't the current one (`place-other-area-named`), a follow-up after moving (`place-follow-after-moving`), an id the table doesn't know (`place-unknown-id`), no area known (`place-no-area-known`), and unrelated questions in which the area must not appear (`place-ignored-mechanic`, `place-ignored-item`). Their facts come from the wiki's Cruel page and the area table (`world_areas.json` of the repoe-fork export), which the wiki index has no pages for: until the area table is a tool the model can query (#65), a model answers the boss and way-on questions from the line and its own memory.
- **Game data:** a filtered count (`gd-count-support-gems`, `gd-count-red-supports`, `gd-keystone-count`), a definition from the keywords with the player's level (`gd-kalguur-limit`, `gd-freeze-duration`), a support's exact effect at a tier (`gd-tier-brutality-ii`), areas the wiki's table lacks (`gd-act5-waypoints`, `gd-act6-waypoint-names`), a number per gem level (`gd-spark-mana-level-20`), a class's ascendancies (`gd-monk-ascendancies`), recommended supports with and without a saved skill (`gd-recommended-saved-skill`, `gd-recommended-spark`), and names that the wiki and the data give different facts for (`gd-tier-brutality-ii`, `gd-conflict-combo-finisher-ii`, `gd-conflict-cooldown-recovery-ii`, `gd-recommended-spark`). A case never names the tool to use: the game data and the wiki are both fair routes, and the check is on the answer.

An expected number that comes from the game data isn't written down: the check says how to compute it from the tables when the case runs (`gamedata:count:areas:waypoint=true,act<=6`, `gamedata:field:skills:Spark:manaCost20`), so the case follows the data. Several values separated by `|` are alternatives, for a count that is fairly 96 or 101 depending on whether side areas are counted.

Every one has its proof in `notes` (engine output or game data on a named game version, or a wiki page or table with the date it was read), and `examples`: one correct and one plausible wrong answer. `npm test` checks that the case's code checks pass the correct one and fail the wrong one, and that differently worded correct answers still pass. When you add a case, add its examples; when a check rejects a fair answer in a live run, fix the check and add that wording to the test.

Checks that code can't decide are `judge` checks with a written rubric. They run only with `--judge`, use one fixed grader model and are reported apart from accuracy.

## Running

```
npm run eval -- --dry-run                       # estimate only, nothing sent
npm run eval -- --list                          # the cases, with "web" on those that search
npm run eval:app -- <options>                   # same, with the key saved in the app
npm run eval -- --fake                          # scripted model: free, tests the runner
```

Patch notes only, both models (13 cases, measured on 2026-12-15 without the grader: $0.16 on Sonnet, $0.01 on Haiku):

```
npm run eval:app -- --models claude-haiku-5-5,claude-sonnet-5-5 --cases "patch-*" --judge --max-cost 2.00
```

The affected cases after the game data change (the `gd-*` cases and the three recomputed counts), on Sonnet, lookups recorded (the tool's estimate is about $0.63; Haiku about $0.03):

```
npm run eval:app -- --models claude-sonnet-5-5 --cases "gd-*,data-waypoint-count,trap-towns-count,trap-act4-waypoints" --tools record --max-cost 1.00
```

Small run, the 26 harder cases on the two cheaper models, lookups recorded so later runs see the same facts (about $0.30 to $0.50; the tool's own estimate is higher because it is conservative):

```
npm run eval:app -- --models claude-haiku-5-5,claude-sonnet-5-5 --cases "trap-*,multi-*,reason-*,profile-*,honest-*,follow-*" --tools record --judge --max-cost 1.00
```

Full run, everything on both models, three runs each, to see how often each case passes (a few dollars, mostly the nine searching meta answers per model; web searches are billed separately on top and their price isn't confirmed):

```
npm run eval:app -- --models claude-sonnet-5-5,claude-haiku-5-5 --runs 3 --tools record --judge --max-cost 5
```

`--tools record` reuses lookups already in `evals/recordings/tools.json` and adds the new ones, so every model and run sees the same facts; `replay` refuses any it doesn't have. Add `--web off` to run the meta cases without the search, or `--web on` to offer it on every case.

## Reading a report

`reports/<time>/report.md` (gitignored) has accuracy by category and by case type, cost and time per answer, and:

- **How often each case passes**, per model, with `--runs`: which cases **split the models** (these are the ones that tell them apart), which **every model passed every time** (candidates to retire, with at least 3 graded answers as evidence, so one run on one model never retires a case), which **none ever passed** (a wrong check, or too hard for all) and which are flaky.
- Meta criteria one by one, with the pages the search returned and their ages.
- Unverified checks (shown, not scored) and every failed case with its answer.

Web searches can't be recorded, so each run sees the web as it is that day. Their price isn't confirmed (`searchPerK` in `src/answer/models.json`), so costs leave them out and the report says how many ran.
