# Evals

Real and hand-written questions with checks, run through the same answer pipeline the app uses (decision [0019](../docs/decisions/0019-answer-pipeline-and-evals.md)). `npm run eval -- --help` lists every option. **Runs spend API money; CI never runs them.**

## Cases

`cases/*.json`: arrays of cases. A case has a question, optional hovered `item`, saved `gear`, a `build`, a `character`, earlier turns in `history`, the `gameVersion` it was written for, `checks`, and `notes` saying where its facts come from. `playerVersion` sets the version the player runs when it isn't the data's (a hotfix whose notes don't exist yet).

| File | What it is |
|---|---|
| `item`, `mechanics`, `build`, `currency`, `data` | The first 25: real failures and common questions. |
| `meta` | No single right answer. Offered the web search; scored per criterion, not as a pass rate (decision [0021](../docs/decisions/0021-web-search-for-meta.md)). |
| `traps`, `multistep`, `reasoning`, `profile`, `honesty`, `following` | Harder cases, where a weaker model plausibly goes wrong. Ids start `trap-`, `multi-`, `reason-`, `profile-`, `honest-`, `follow-`. |
| `patchnotes` | 13 questions about what changed and when, answered from the official notes (decision [0024](../docs/decisions/0024-patch-notes.md)). Ids start `patch-`. |

The harder cases:

- **Traps:** a false premise (`trap-efficiency-spirit-premise`, `trap-weapon-set-extra`), similar names or tiers (`trap-similar-names-ea`, `trap-rageforged-tiers`), a misleading first search result (`trap-misleading-first-hit`), unused rows and duplicates in counts (`trap-towns-count`, `trap-act4-waypoints`).
- **Several steps:** totals and comparisons across pages (`multi-skulls-spirit`, `multi-three-skills-spirit`, `multi-spirit-enough`, `multi-three-way-tie`) and currency chains (`multi-currency-chain`, `multi-currency-sum`).
- **Item reasoning:** corrupted, item level cap, best available tier, no open affix, a false premise about the item (`reason-*`).
- **Profile:** advice that must respect the saved level or weapon (`profile-*`).
- **Honesty:** nothing in any source, so the right answer says so (`honest-*`).
- **Following instructions:** a one-word question and follow-ups that need the earlier turn (`follow-*`).
- **Patch notes:** a nerf (`patch-nerf-snipe-explosion`, `patch-hotfix-nerf`), a buff, a removal (`patch-removed-interludes`, `patch-removed-refutation`), something new, a change history over four versions, a small version's summary, a false premise (`patch-false-premise-removed-cyclone`), a hotfix whose notes don't exist yet (`patch-unknown-*`, which set `playerVersion` to `1.0.0b`: a made-up change fails, and so does "unchanged") and two wiki pages that predate 1.0 and are corrected by the notes (`patch-corrects-*`). Their proof is a quoted entry of the notes in `notes`.

Every one has its proof in `notes` (engine output on a named game version, or a wiki page or table with the date it was read), and `examples`: one correct and one plausible wrong answer. `npm test` checks that the case's code checks pass the correct one and fail the wrong one, and that differently worded correct answers still pass. When you add a case, add its examples; when a check rejects a fair answer in a live run, fix the check and add that wording to the test.

Checks that code can't decide are `judge` checks with a written rubric. They run only with `--judge`, use one fixed grader model and are reported apart from accuracy.

## Running

```
npm run eval -- --dry-run                       # estimate only, nothing sent
npm run eval -- --list                          # the cases, with "web" on those that search
npm run eval:app -- <options>                   # same, with the key saved in the app
npm run eval -- --fake                          # scripted model: free, tests the runner
```

Patch notes only, all three models (the tool's estimate is about $1.5; in practice well under that, and about $0.5 on Sonnet alone):

```
npm run eval:app -- --models claude-haiku-5-5,claude-sonnet-5-5,claude-opus-5-5 --cases "patch-*" --judge --max-cost 2.00
```

Small run, the 26 harder cases on the two cheaper models, lookups recorded so later runs see the same facts (about $0.30 to $0.50; the tool's own estimate is higher because it is conservative):

```
npm run eval:app -- --models claude-haiku-5-5,claude-sonnet-5-5 --cases "trap-*,multi-*,reason-*,profile-*,honest-*,follow-*" --tools record --judge --max-cost 1.00
```

Full run, everything on all three models, three runs each, to see how often each case passes (roughly $9 to $10, mostly Opus and the nine searching meta answers per model; web searches are billed separately on top and their price isn't confirmed):

```
npm run eval:app -- --models claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5 --runs 3 --tools record --judge --max-cost 12
```

`--tools record` reuses lookups already in `evals/recordings/tools.json` and adds the new ones, so every model and run sees the same facts; `replay` refuses any it doesn't have. Add `--web off` to run the meta cases without the search, or `--web on` to offer it on every case.

## Reading a report

`reports/<time>/report.md` (gitignored) has accuracy by category and by case type, cost and time per answer, and:

- **How often each case passes**, per model, with `--runs`: which cases **split the models** (these are the ones that tell them apart), which **every model passed every time** (candidates to retire, with at least 3 graded answers as evidence, so one run on one model never retires a case), which **none ever passed** (a wrong check, or too hard for all) and which are flaky.
- Meta criteria one by one, with the pages the search returned and their ages.
- Unverified checks (shown, not scored) and every failed case with its answer.

Web searches can't be recorded, so each run sees the web as it is that day. Their price isn't confirmed (`searchPerK` in `src/answer/models.json`), so costs leave them out and the report says how many ran.
