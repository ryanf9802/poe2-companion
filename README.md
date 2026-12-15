# poe2c

A Path of Exile 2 companion.

Get fast, sourced answers to Path of Exile 2 questions without leaving the game. Hover an item, press one hotkey, and read the answer in an overlay.

> Early development: nothing works yet. Work is tracked in [issues](https://github.com/ryanf9802/poe2-companion/issues) and [milestones](https://github.com/ryanf9802/poe2-companion/milestones), and accepted design is in [docs/decisions](docs/decisions/).

## Planned features

- **Item advisor:** which affix to tier up, whether to desecrate, which option to pick, with exact tier ranges for your item level.
- **Compare:** item A vs. item B for your build.
- **Mechanics answers:** sourced from poe2wiki.net and poe2db first, then Reddit and the official forums.
- **Knows your character:** class, ascendancy, skill and defences, so you never repeat yourself.

Windows only for now.

## Install

Download `poe2c-Setup-<version>.exe` from the [latest release](https://github.com/ryanf9802/poe2-companion/releases/latest) and run it. It installs for your user only (no admin prompt), adds a Start-menu entry and starts the app in the tray. The app updates itself: new versions download in the background and install when you quit.

The installer isn't code-signed yet, so Windows SmartScreen may say "Windows protected your PC". Click **More info**, then **Run anyway**.

Maintainers: see [docs/releasing.md](docs/releasing.md).
## Try it (development build)

Needs Node.js 22 or newer.

```
npm ci
npm start
```

1. Run Path of Exile 2 in **windowed fullscreen**.
2. Press **`** (the key under Esc). The question box opens with the cursor in it. If you were hovering an item, it sits in the box as a chip (click its x to leave it out of the question).
3. Type a question and press Enter. Answers start with a short verdict and can include an item card or a comparison with the gear you saved, drawn from the app's exact numbers. With no AI key, Enter on an empty box shows the item card, the best upgrade and the comparison instead.
4. History, Gear and gems, and Settings sit under the box (**Ctrl+H**, **Ctrl+G**, **Ctrl+,**). Press **`** again, **Esc**, or click back into the game to close.

- ` is the app's only hotkey. It only works while the game or the panel is active, and the key keeps working normally in every other app. Change it in **Settings** (the gear in the panel, or the tray icon). The game still sees the key, so pick one your game doesn't use.
- The first start downloads the game data (a few seconds), and builds the game's own lists of areas, gems, keywords and passives in the background (a few seconds of work on a separate thread; until then answers use the wiki's tables). After that it checks for newer data in the background. `npm run data` builds both files by hand.
- Every item you check is saved to `captures/`, which helps test the parser against real items.
- AI answers are optional: pick a model in Settings and add that provider's API key (Anthropic or OpenAI). It's checked, then stored encrypted on your PC. Settings also shows what answers have cost today and over 30 days; the log is `costs.jsonl` in the app's data folder (no question text), and `npm run costs` prints averages by model.
- `npm run demo` shows a sample item without the game. Quit from the tray icon.
## Evals

`evals/cases/` holds real questions with checks. The runner asks the same pipeline the app uses and writes a report (accuracy by category, cost and time per answer, every failed case with its answer) to `evals/reports/`. **It spends API money**, so it never runs in CI.

```
npm run eval -- --dry-run                       # estimate only
npm run eval -- --models claude-opus-5-5 --cases data-waypoint-count,mech-efficiency-war-banner,currency-divine-exalted,build-what-is-my-build,build-character-level --max-cost 1.00
npm run eval:app -- <same options>              # use the key saved in the app instead of an environment variable
npm run eval -- --fake                          # scripted model: free, tests the runner
```

The key comes from `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` (`npm run eval`) or from the app's saved key (`npm run eval:app`). The first command above is about 5 answers at roughly $0.07 each on Claude Opus 5.5, so around $0.40; all 69 cases are roughly $2.50 on Opus, $1.10 on Sonnet and $0.15 on Haiku, estimated from the first run's averages (three cases search the web, which costs far more each; see [`evals/README.md`](evals/README.md)), and `--max-cost` (default $1.00) stops the run before it passes the limit. Other options: `--runs`, `--parallel`, `--judge`, `--tools record|replay`, `--list`; see `--help`.

## Contributing

Read [AGENTS.md](AGENTS.md) first. It covers the workflow for humans and AI agents alike.

## License and credits

Not affiliated with or endorsed by Grinding Gear Games. Game data comes from community sources, including the [repoe-fork/poe2](https://github.com/repoe-fork/poe2) export of the game's data files, [poe2wiki.net](https://www.poe2wiki.net) (CC BY-NC-SA) and Path of Building.
