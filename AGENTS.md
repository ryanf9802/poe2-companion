# Working on PoE2 Companion

This file is for anyone contributing, human or AI agent, using any tool. Read it before starting work.

## What this is

An in-game overlay for Path of Exile 2 that answers questions in a few seconds. Hover an item (or nothing), press one hotkey, and read a sourced answer. It replaces the screenshot → open a chatbot → explain the context → wait loop.

## Principles

1. **Simplicity is the main feature.** One installer, one hotkey, almost nothing to configure. If a change adds setup steps or settings, it needs a strong reason.
2. **Exact over estimated.** Use real tier tables and calculators. The model explains numbers. It doesn't compute or guess them.
3. **Game data is not code.** Game numbers live only in the versioned database. Patches change them all the time (see [decision 0003](docs/decisions/0003-versioned-game-data.md); the lists a player asks about are in [0022](docs/decisions/0022-game-data-tables.md)).
4. **Say when unsure or out of date.** Answers carry sources and the game version their data came from.
5. **Stay within the game's rules.** Clipboard, log file and screen only (see [decision 0005](docs/decisions/0005-game-interaction-limits.md)).

## Where things live

| What | Where |
|---|---|
| Work to do, bugs, proposals | [GitHub Issues](https://github.com/ryanf9802/poe2-companion/issues) |
| Phase / roadmap | Milestones |
| Progress, notes and handoffs for a task | Comments on that task's issue |
| Accepted decisions | [`docs/decisions/`](docs/decisions/) (changed only through PRs) |
| Real player questions used as tests | [`evals/`](evals/) |

**Keep project knowledge here, not in a tool's private memory.** If you learn something the next contributor needs, it goes in an issue comment, a decision record or this file. Notes saved inside a single agent tool are invisible to everyone else.

## Workflow

1. **Pick** an open issue labelled `status:ready`. If none fits, ask before starting something unplanned.
2. **Claim it:** assign yourself, swap the label to `status:in-progress`, and comment with a short plan.
3. **Branch** from `main` as `<issue-number>-<short-slug>`, e.g. `12-weapon-dps-calc`. One issue per branch and per PR.
4. **Work in small steps.** At meaningful points (a decision made, a dead end, a surprise), add a short checkpoint comment to the issue. If your session ends unexpectedly, the next contributor continues from the thread.
5. **Verify** with `npm run check` (lint, typecheck, tests) before opening a PR. CI runs the same command. Changes to prompts, tools or the answer pipeline should also be tried with `npm run eval` (it costs real money: start with `--dry-run`, see [docs/development.md](docs/development.md) and [decision 0019](docs/decisions/0019-answer-pipeline-and-evals.md)).
6. **Open a PR** whose body includes `Closes #<number>`, and fill in the template. If behaviour or a design decision changed, update or add a decision record in the same PR.
7. **Hand off.** End with a comment on the issue: what's done, what isn't, and anything the next person should know.

**Stop and ask** when a choice is the maintainer's to make: product direction, spending money, anything public-facing, data licensing, or an ambiguous requirement. Label the issue `status:needs-human` and ask one specific question in a comment. Don't guess and carry on.

## Setup

1. Install Node.js LTS (22 or newer).
2. `npm ci`
3. `npm run check`

Scripts, running the app, data building, evals and costs: [`docs/development.md`](docs/development.md).

## Testing the app

`npm run test:app` runs the real app and panel in a hidden window with a simulated cursor, hotkey, game focus and item copy ([`src/app/testPlatform.ts`](src/app/testPlatform.ts)). Run it after changing anything in `src/app/`, and look at the screenshots in `app-test-out/`. Never test by sending real mouse or keyboard input or by taking window focus: someone may be playing on the same machine. It can't cover how PoE2 itself reacts to the copy keypress, so ask for an in-game check of that.

## Labels

- `type:` `feature`, `bug`, `task`, `design` (a proposal under discussion), `chore`
- `area:` `engine`, `data`, `overlay`, `mcp`, `infra`
- `status:` `triage` (new, not reviewed), `ready` (can be picked up), `in-progress`, `blocked` (say on what), `needs-human`
- `priority:` `p1` (now), `p2` (next), `p3` (later)

## Design changes

1. Open an issue with the **Design proposal** form. Discussion happens there.
2. Once accepted, a PR adds a short record in `docs/decisions/` (copy [`0000-template.md`](docs/decisions/0000-template.md)) and closes the issue.
3. To change an accepted decision, write a new record that supersedes it. Don't rewrite history.

Records stay short, about a page. They hold *what was decided and why*, not plans or status. Plans and status belong in issues.

## Git conventions

- `main` is protected: changes land through PRs with passing CI, squash-merged. No force pushes.
- PR titles become the commit message, so write them as an imperative summary ("Add weapon DPS calculator").
- Never commit secrets (API keys, tokens, `.env` files).

## Repo map

```
README.md            for players: what it does, set-up, safety and privacy
AGENTS.md            this file
CLAUDE.md            points Claude Code to this file
docs/development.md  scripts, running, data, testing, evals, costs
docs/releasing.md    cutting a release
docs/images/         screenshots used by the README (from npm run test:app)
docs/decisions/      accepted decision records
evals/               eval cases (evals/cases/*.json) and the seed questions; reports are gitignored
src/answer/          the answer pipeline, providers and models.json (no Electron imports)
src/evals/           the eval runner
.github/             issue forms, PR template, CI
```

Planned code layout: [decision 0002](docs/decisions/0002-stack.md).
