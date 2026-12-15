<p align="center">
  <img src="build/icon.png" alt="poe2c icon" width="112" height="112">
</p>

<h1 align="center">poe2c</h1>

<p align="center">
  <strong>Ask Path of Exile 2 a question without leaving the game.</strong><br>
  Hover an item, press one key, read a sourced answer in an overlay.
</p>

<p align="center">
  <a href="https://github.com/ryanf9802/poe2-companion/actions/workflows/ci.yml"><img src="https://github.com/ryanf9802/poe2-companion/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/platform-Windows-blue" alt="Windows">
</p>

> **Status: early.** The app works, but there is no installer yet. Until the first [release](https://github.com/ryanf9802/poe2-companion/releases) is published, you run it from source (see [Set up](#set-up), it takes a few minutes). Windows only.

<p align="center">
  <img src="docs/images/answer-compare.png" alt="An answer comparing a hovered sword with the one you wear" width="330">
  &nbsp;
  <img src="docs/images/market-filters.png" alt="A market card with the filters to search for a new helmet" width="330">
</p>
<p align="center"><sub>Screenshots use simulated test data.</sub></p>

## Why

The usual way to get an answer is: take a screenshot, open a chatbot, explain your character, wait. poe2c cuts that to one key press and a few seconds. It already knows the item under your cursor, your gear, your level and the area you are in, and it looks the rest up before it answers.

Numbers such as tier ranges, DPS, currency rates and gem facts are worked out by the app from the game's own data. The AI explains them. It does not guess them. Answers name the sources they used, and the game data carries the game version it was built for.

## What it does

- **One hotkey.** Press `` ` `` (the key under Esc) in game. A question box opens next to a small icon. If you were hovering an item, it is already attached. Type, press Enter, read.
- **Item cards and compare.** See each mod's tier, its roll and the best single upgrade. Compare a drop with the gear you saved (DPS, attack speed, armour, evasion, energy shield and every mod stat), with green and red only where more is clearly better. Works without an AI key: press Enter on an empty box.
- **Market filters.** Say what you need ("I need a new helmet") and get a card with the stats to type into the in-game Market, each with a Copy button. It picks a sensible minimum for your level and gear, and says what to loosen if nothing turns up. It does not show prices for gear.
- **Price check.** Hover an item, click **Price check** (Ctrl+P) and get the one or two stats worth searching for, with looser minimums than the game's own Shift+Alt+click search. It shows no price for gear; for currency it shows the live exchange rate. Works without an AI key.
- **Live currency rates.** "How many Exalted is a Divine?" is answered from the Currency Exchange totals GGG publishes, with the age of the figure.
- **Knows your zone.** It reads your game log to see where you are, so "where do I go next?" or "who is the boss here?" needs no explanation.
- **Patch notes.** "Was Snipe nerfed?" is answered from the official notes, with the version. When a wiki page is older than the patch, the notes win.
- **Meta questions with web search.** "What's the best class right now?" can search the web (Anthropic models only, optional, limited to 2 searches per question). Answers separate usage numbers from tier-list opinion and say how recent the pages are.
- **Gear and gem recording.** Open the Gear and gems screen (**Ctrl+G**) and press the hotkey over each piece of gear and skill gem: being on that screen is recording, with nothing to switch on. Supports are read from the screen or picked from a list. Answers then fit your build and your free sockets.
- **Always back where you left off.** Closing the panel loses nothing: the hotkey or the icon brings back the same conversation, its item, anything you typed and where you had scrolled, even an answer that was still on its way. Press **Ctrl+N** for a new thread. Hover another item mid-conversation and it becomes the item of your next question.
- **History and threads.** Every question is saved, with the item it was about. Pick one in History (a click, or arrows and Enter) and you are back in the question box with that thread resumed, its answers and numbers intact.
- **The companion icon.** A small round icon at the edge of the screen shows when it is thinking, when an answer is ready and when the Gear and gems screen is recording. Click it to open the panel. Drag it where you like.

<p align="center">
  <img src="docs/images/item-card.png" alt="An item card with mod tiers and the best upgrade" width="330">
  &nbsp;
  <img src="docs/images/gear-and-gems.png" alt="Saved gear slots and skills with their supports" width="330">
</p>

### Questions to try

- *Does Efficiency II work on War Banner?*
- *Is this better than mine?* (with an item under the cursor)
- *I need a new helmet, what should I search for?*
- *How many Exalted Orbs is a Divine Orb?*
- *Was Snipe nerfed?*
- *Who is the boss here and where is the next waypoint?*
- *What's the best class at the moment?*

## Set up

You need Windows, [Node.js](https://nodejs.org) 22 or newer and [Git](https://git-scm.com). An installer is coming, and this section will then shrink to "download and run".

1. Get the code and start the app:
   ```
   git clone https://github.com/ryanf9802/poe2-companion.git
   cd poe2-companion
   npm ci
   npm start
   ```
   The first start downloads the game data (a few seconds, so be online). The app lives in the tray; quit it from there.
2. In Path of Exile 2, set the display mode to **Windowed Fullscreen** (Options, Graphics). An overlay can't draw over exclusive fullscreen.
3. Hover an item and press `` ` ``. The panel opens with the item attached. Press **Enter** on the empty box to see the item card, the best upgrade and a comparison. That part works with no AI key. Press the hotkey over nothing and the panel opens where you left it.
4. The hotkey only works while the game or the panel is the active window, and other apps still get the key as usual. The game sees it too, so if you use that key in game, change it in **Settings** (the gear in the panel, or the tray icon).
5. Press **Ctrl+H** for history, **Ctrl+G** for gear and gems, **Ctrl+,** for settings and **Ctrl+N** for a new thread. **Esc**, the hotkey again, or clicking back into the game closes the panel. Opening it again brings back what you had.

### Optional: an AI key for written answers

Without a key you get item cards, comparisons, the best upgrade and your saved gear. To ask free-form questions, add a key in **Settings**:

- **Anthropic** (default model: Claude Haiku 5.5; Claude Sonnet 5.5 is a choice for harder questions). You supply your own key from the [Anthropic console](https://console.anthropic.com). OpenAI keys also work.
- The key is checked once, then stored encrypted by Windows on your PC. It never goes into a log or a file you could share.
- **Cost.** Measured over the project's test questions, an answer costs about **$0.001 on Haiku** and **$0.013 on Sonnet**. Answers that search the web use more tokens, and Anthropic bills the searches themselves separately, which the app does not count yet. Settings shows what you spent today and over 30 days (tokens only).
- Turn off "Search the web for meta questions" in Settings if you never want searches.

### Recording your gear

Answers get better when the app knows what you wear. Open **Gear and gems** (**Ctrl+G**, the button under the box, or **Record gear** under an item card), then hover each item or skill gem and press the hotkey once. While that screen is up the hotkey always saves what is under the cursor, whether the game or the panel has focus. Rings, weapons and flasks go to the next free slot. Gem supports can't be copied in game, so the app reads their name from the screen near the cursor, or you pick them from a list (**+ support**); the hotkey is free again as soon as the screen is read. Attacks and ascendancy skills that have no gem (such as Sword Slash) can be recorded too. Leave with Esc, the close button, or by going to another view; it also closes after 2 minutes without a press. A short summary shows if anything was saved. To save just one item, click **Wearing this?** on its card.

## Safety and privacy

poe2c follows [decision 0005](docs/decisions/0005-game-interaction-limits.md). It only:

- reads the **clipboard** after sending **one** copy keypress (Ctrl+C) for each press of the hotkey,
- reads the game's **log file** (`Client.txt`) for your character, level, area and game version,
- takes a **screenshot of your screen in memory** only while you are recording gems, to read a support's name. It is never saved or sent anywhere,
- draws its own windows.

It never reads or writes game memory, never touches the game's process, never sends more than one key action per press, and never plays or trades for you. These limits are meant to stay within what Grinding Gear Games allows for third-party tools, as the project understands it. poe2c is not approved or endorsed by them, and you use it at your own risk.

What leaves your PC: when you ask an AI question, your question, the hovered item's text, your character's name, class, level, saved gear, skills and build line, your current area, and wiki and game-data excerpts go to the provider you chose (Anthropic or OpenAI) with your own key. Nothing goes to us; there is no server. While answering, the app can look things up on poe2wiki.net, which receives the search words, page titles and table queries it asks for (not your item or character). It also downloads public game data and wiki pages, and GGG's public exchange totals.

What stays on your PC, in the app's data folder (under `%APPDATA%`): your settings, saved gear and gems, history, the encrypted key and a cost log without question text. Every item you check is also saved to a `captures` folder in it, to help fix the item parser.

## FAQ

**Nothing happens when I press the key.** The game or the panel must be the active window, and the game must run in windowed fullscreen. Check the tray icon's tooltip, and try another key in Settings.

**It doesn't know my character.** The name, class and level come from level-up lines in `Client.txt`. Level up once, or use "Not your character?" in Gear and gems. If your log is in an unusual place, set the `POE2_CLIENT_LOG` environment variable to its path.

**The numbers look out of date after a patch.** Game data carries the version it was built for. The app checks for newer data when it starts.

## Contributing

Building, testing and evals are in [docs/development.md](docs/development.md). Read [AGENTS.md](AGENTS.md) before sending a change.

## Credits and licences

poe2c is not affiliated with or endorsed by Grinding Gear Games. Path of Exile is a trademark of Grinding Gear Games.

Game data comes from community sources: the [repoe-fork/poe2](https://github.com/repoe-fork/poe2) export of the game's data files, [poe2wiki.net](https://www.poe2wiki.net) (text under CC BY-NC-SA 3.0), and [Path of Building for PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) (MIT licence, copyright (c) 2016 David Gowor), whose passive tree supplies the effect text of passives. The licence notice ships with the app in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The game's text and data belong to Grinding Gear Games. Currency rates are from GGG's public exchange data.
