# Development

For contributors, human or AI. Read [AGENTS.md](../AGENTS.md) first: it has the workflow, the labels and the rules. This page has the commands. For what the app does and how players set it up, see the [README](../README.md).

## Set up

Needs Node.js 22 or newer and Windows (the overlay and hotkey code are Windows only).

```
git clone https://github.com/ryanf9802/poe2-companion.git
cd poe2-companion
npm ci
npm run check      # lint, typecheck and tests; CI runs the same
```

The first `npm start` downloads the game data (a few seconds, so be online). A development run shares its data folder (`%APPDATA%\poe2-companion`) with an installed copy: close one before starting the other.

## Run the app

```
npm start          # build and run
npm run demo       # show a sample item without the game
```

1. Run Path of Exile 2 in **windowed fullscreen**.
2. Press `` ` `` (the key under Esc). The question box opens with the cursor in it, on a new thread, unless you left a question unsent, which reopens that thread with the draft (the thread you left is one **Up** away: with the box empty, Up and Down step through saved threads in place). Clicking the companion icon instead brings back exactly what you had: the same conversation, unsent question and scroll position, with the caret where it was. If you were hovering an item, it goes into the question as a token at the caret; press the hotkey over more items to add them (up to 24), also with the panel focused and the cursor away from it, and write around them ("is [Bramble Needle] better than [Doom Song] for bleed?"). A token behaves like one character: Backspace removes it, arrows step over it, Ctrl+Z brings it back. Press the hotkey with the cursor over the panel to close it. **Shift+Enter** adds a line to the question; Enter sends it. Hold **Ctrl** and press the hotkey over an item for its price check, in a window beside the cursor that is apart from the panel and never takes focus (the same key over nothing closes it).
3. Type a question and press Enter. Enter on a box with only an item shows its card and the best upgrade. With no key yet, the panel shows the first-run setup instead.
4. History, Settings and New thread sit under the box (**Ctrl+H**, **Ctrl+,**, **Ctrl+N**). Press `` ` `` again, **Esc**, or click back into the game to close. Quit from the tray icon.

Notes:

- `` ` `` is the app's only hotkey. It only works while the game or the panel is active, and the key keeps working normally in every other app. It can be changed in Settings. The game still sees the key. With the panel focused, the key over the game adds the item under the cursor and gives the panel focus back; over the panel it closes it.
- The first start downloads the game data (a few seconds) and builds the game's own lists of areas, gems, keywords and passives in the background, on a separate thread; until then answers use the wiki's tables. After that it checks for newer data in the background.
- Every item you check is saved to `captures/` in a development build (the app's data folder when packaged). It helps test the parser against real items.
- The app needs a model ([decision 0035](decisions/0035-model-required.md)): the first run asks for a provider and API key (Anthropic or OpenAI), checks it and stores it encrypted on your PC. For development you can use `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` instead.

## Scripts

| Command | What it does |
|---|---|
| `npm run check` | Lint, typecheck and unit tests (what CI runs) |
| `npm run lint`, `typecheck`, `test` | The three parts on their own |
| `npm start` | Build and run the app |
| `npm run demo` | Run the app with a sample item and no game |
| `npm run test:app` | Run the real app in a hidden window with simulated input; see below |
| `npm run data` | Build `data/game-data.json` and `data/game-tables.json` by hand |
| `npm run wiki` | Build the wiki index and patch notes (`--notes-only` for just the notes) |
| `npm run eval`, `eval:app` | Run the eval cases; see below. Costs money |
| `npm run report -- <zip>` | Print a readable timeline from a problem report; see below |
| `npm run voice:bench` | Measure speech recognition on the questions in `evals/voice/`; see below |
| `npm run costs` | Print what answers cost, averaged by model, from the app's cost log |
| `npm run dist`, `dist:dir` | Build the installer, or just the unpacked app; see [releasing.md](releasing.md) |

## Memory

Memory ([decision 0030](decisions/0030-memory.md)) is `src/engine/memory/` (the places, ages, quote and claim checks, `remember` and `forget`, no Electron), `src/answer/memoryTools.ts` (the `remember` and `forget` tools, saving "this is my gear" in code, the answer's memory line and the correction of claims), `src/answer/memoryExtract.ts` (the detector and the small call, on the provider's cheapest model, that reads what the player says about themselves; `forceTool` in the provider layer makes the call structured), `src/app/memoryFiles.ts` (the file, the first-run move of the old build text; tests run it on a temp folder) and `src/app/memory.ts` (the app's one copy, the character being played). The file is `memory.json` in the app's data folder; `memoryPath()` in `src/app/memory.ts` is its path. In the app test, `@remember {...}` and `@forget {...}` at the start of a scripted reply stand for the extraction call's saves and the model's forget call, as `@market` does (the app test makes no extraction call). Eval cases give `memory: { tools: true, entries: [...] }` (entries are saved through the engine at the case's clock minus their age; `now` sets the clock) and check the result with `memoryHas`, `memoryLacks`, `memoryUnchanged` and `memoryLine`; see `evals/cases/memory.json`. Each attempt of such a case records the extraction (did the detector fire, the model, the proposals as written, what was saved, each refusal with its reason, or the error), shown under the attempt in the progress output and in the report. To try one live with the saved key: `npm run eval:app -- --cases memory-told-monk-in-passing --models claude-haiku-5-5`. To test the extraction call alone, without any answer, on about 30 messages (told facts, gear, corrections, rambles, typos, other people's builds, and what must save nothing): `npm run eval:app -- --extract [--runs 2]`; it prints the raw tool input, what the reader found, what was saved and what was refused, and a score and cost (plainly shown gear, which the app's own code saves, counts as a pass without a call). In the app, the log line `memoryExtract` has the same without the player's words.

## Item filters

Reading the player's filter ([decision 0033](decisions/0033-game-settings-folder.md)) is `src/engine/filter/`: the config and header readers and the cached file read (`active.ts`, read only), the syntax parser (`parse.ts`), the evaluator (`evaluate.ts`, which keeps three answers per condition: yes, no, unknown with a reason), the model's text (`describe.ts`), the "is my filter right for my level" comparison (`fit.ts`, topic `fit`) and the setup facts (`advice.json`, with sources and the date checked). The `item_filter` tool is in `src/answer/tools.ts`. Tests and evals never touch the real game folder: `src/engine/filter/fixtures.ts` has small filters written for them and `writeFixtureFolder` into a temp directory. An eval case sets `filters` to a fixture folder name (`online`, `local`, `none`, `missing`, `neversinkSemi`, `neversinkVeryStrict`); in the app test, `gameFolder` points the app at one and `@filter {...}` in a scripted reply makes the `item_filter` call (the facts it returned are read with `filterFacts`). To see what a real filter does, run the engine against your own folder (read only) with a short `tsx` script that uses `FilterSource`.

## Game data

Game numbers live in `data/` (gitignored, built or downloaded, never hand-written; [decision 0003](decisions/0003-versioned-game-data.md)). `npm run data` builds `game-data.json` and `game-tables.json` (the second downloads about 65 MB), `npm run wiki` builds `wiki-index.json` and `patch-notes.json`. A packaged app ships them as seeds and refreshes them itself. Tables and their rules: [0022](decisions/0022-game-data-tables.md); patch notes: [0024](decisions/0024-patch-notes.md).

## Testing the app

`npm run test:app` runs the real app and panel in a hidden window with a simulated cursor, hotkey, game focus and item copy ([`src/app/testPlatform.ts`](../src/app/testPlatform.ts)). It needs the files in `data/`. Run it after changing anything in `src/app/` and look at the screenshots in `app-test-out/` (gitignored). The README screenshots in [`docs/images/`](images/) come from there; they use test data only.

Never test by sending real mouse or keyboard input or by taking window focus: someone may be playing on the same machine. The test can't cover how PoE2 itself reacts to the copy keypress, so ask for an in-game check of that.

## Voice

Hold-to-talk and the mic button ([decision 0034](decisions/0034-voice-input.md)): the page records ([`voice.ts`](../src/app/renderer/voice.ts), [`microphone.ts`](../src/app/renderer/microphone.ts)), main runs whisper.cpp ([`src/app/voice/`](../src/app/voice/)), and the text rules are in [`src/engine/voice/`](../src/engine/voice/). The app keeps the engine and model in `voice/` in its data folder. The app test uses a pretend microphone and engine; `APP_TEST_ONLY=voice npm run test:app` runs just those checks.

`npm run voice:bench` (needs `npm run data`) speaks each question of [`evals/voice/questions.json`](../evals/voice/questions.json) with Windows' text to speech into a file, never aloud, and runs whisper.cpp on it with each model, with and without the hint and the name correction. It downloads about 700 MB into `voice-cache/` (gitignored) and costs nothing. To measure real speech, record each question as `<id>.wav` (16-bit PCM) in a folder and pass `--recordings <folder>`; `--models`, `--threads` and `--verbose` narrow or explain a run. To collect real recordings, run the app from source with `POE2C_VOICE_KEEP=<folder>` set: each spoken question is saved there as a WAV (rename them to the question ids for `--recordings`). `--previews` measures instead what the preview shown while talking costs the processor.

## Problem reports

Players save a report from the panel or the tray (README, "Report a problem"; code in [`src/app/report/`](../src/app/report/)). `npm run report -- <file.zip>` prints it as text: the summary (versions, screens, settings, which keys exist, recent errors), then a timeline from the logs with, per question, what was asked, looked up and answered and how long it took, then the answer the report is about. It reads old and new formats and damaged files, and treats the zip as untrusted (size limits, never written to disk, nothing run). To add a file to reports (memory, for one), add a line to `EXTRA_FILES` in `src/app/report/gather.ts`; everything that goes in is redacted last, in `pack()`. The report is put on the clipboard as a file with Win32 calls ([`fileClipboard.ts`](../src/app/report/fileClipboard.ts)); `npx tsx scripts/copy-file-try.ts <file>` tries that by hand and **replaces your clipboard**, so only run it when you can spare it.

## Evals

`evals/cases/` holds real questions with checks. The runner asks the same pipeline the app uses and writes a report (accuracy by category, cost and time per answer, every failed case with its answer) to `evals/reports/`. **It spends API money**, so it never runs in CI. The cases, checks and more example runs are described in [evals/README.md](../evals/README.md); the design is [decision 0019](decisions/0019-answer-pipeline-and-evals.md).

```
npm run eval -- --dry-run                       # estimate only
npm run eval -- --models claude-haiku-5-5,claude-sonnet-5-5 --cases "trap-*" --max-cost 1.00
npm run eval:app -- <same options>              # use the key saved in the app instead of an environment variable
npm run eval -- --fake                          # scripted model: free, tests the runner
```

The key comes from `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` (`npm run eval`) or from the app's saved key (`npm run eval:app`). `--max-cost` (default $1.00) stops the run before it passes the limit. Other options: `--runs`, `--parallel`, `--judge`, `--tools record|replay`, `--list`; see `--help`.

## Costs

Measured in evals, an answer costs about $0.001 on Claude Haiku 5.5 and $0.013 on Claude Sonnet 5.5. Answers that search the web cost more, and the search fee is billed separately and not yet counted (`searchPerK` in `src/answer/models.json`). Every answer in the app writes a record (no question text) to `costs.jsonl` in the app's data folder; Settings shows today and the last 30 days. Prices live in `src/answer/models.json`.

## Releases

Cut by hand from `main`: [releasing.md](releasing.md).
