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

> **Status: early.** It works and installs with one file, but it is a first version and rough edges are likely. Windows only. [Download the latest release](https://github.com/ryanf9802/poe2-companion/releases/latest).

<p align="center">
  <img src="docs/images/item-card.png" alt="An item card with mod tiers" width="330">
  &nbsp;
  <img src="docs/images/market-filters.png" alt="A market card with the filters to search for a new helmet" width="330">
</p>
<p align="center"><sub>Screenshots use simulated test data.</sub></p>

## Why

The usual way to get an answer is: take a screenshot, open a chatbot, explain your character, wait. poe2c cuts that to one key press and a few seconds. It already knows the item under your cursor, your level and the area you are in, and it looks the rest up before it answers.

Numbers such as tier ranges, DPS, currency rates and gem facts are worked out by the app from the game's own data. The AI explains them. It does not guess them. Answers name the sources they used, and the game data carries the game version it was built for.

## What it does

- **One hotkey.** Press `` ` `` (the key under Esc) in game. A question box opens next to a small icon. Over an item, the item goes into your question as a token; press it over more items to ask about several at once ("is [A] better than [B]?"). Type, press Enter, read.
- **Speak instead of typing.** Hold `` ` `` and talk; let go and your words are in the question box. See [Voice](#voice).
- **Item cards.** See each mod's tier, its roll and the best single upgrade. Works without an AI key: press Enter on an empty box.
- **Market filters.** Say what you need ("I need a new helmet") and get a card with the stats to type into the in-game Market, each with a Copy button. It picks a sensible minimum for your level, and says what to loosen if nothing turns up. Hover the item you want to replace first and the minimums start above its own stats. It does not show prices for gear.
- **Price check.** Hover an item, press the hotkey, and type **price check**, **pc**, **how much is this worth** or similar. The answer, in the conversation like any other, is the one or two stats worth searching for, with looser minimums than the game's own Shift+Alt+click search (for currency, the live exchange rate). It needs no AI key: a plain price request never goes to the model. A question that asks more ("is it worth using?") goes to the model, which can still price check as part of its answer.
- **Live currency rates.** "How many Exalted is a Divine?" is answered from the Currency Exchange totals GGG publishes, with the age of the figure.
- **Your item filter.** Ask "which filter am I on?" or hover an item and ask "why didn't this show?" or "will my filter show this?". It reads your filter (it has to be selected in the game) and names the block that hides or shows the item, and says so when something it can't read from a copied item (usually the area level) decides it. It also answers which strictness to use for your level, whether your filter suits your level (and how to switch if not: it tells you the steps and never changes anything), and whether the game takes a Path of Building code (it doesn't). It only reads that folder and never changes a file.
- **Knows your zone.** It reads your game log to see where you are, so "where do I go next?" or "who is the boss here?" needs no explanation.
- **Patch notes.** "Was Snipe nerfed?" is answered from the official notes, with the version. When a wiki page is older than the patch, the notes win.
- **Meta questions with web search.** "What's the best class right now?" can search the web (Anthropic models only, optional, limited to 2 searches per question). Answers separate usage numbers from tier-list opinion and say how recent the pages are.
- **A new thread per press, the last ones one arrow away.** Each press of the hotkey opens a fresh thread, unless you left a question half-typed: then it reopens that thread with your draft just as it was. To go back, press the hotkey, then **Up**: with the question box empty, Up and Down step through your earlier threads in place (the box says "Thread 2 of 14"), and what you type continues the thread you are looking at. An answer that finished while the panel was closed is what the next press shows. **Shift+Enter** adds a new line; Enter sends. Clicking the icon brings back exactly what you had. Press **Ctrl+N** for a new thread any time. Hover another item mid-conversation and it goes into your next question; a question with no item in it is about the latest ones.
- **It remembers what you tell it.** Say "this is my gear" with your items in the question and it keeps each piece in its slot; say "I'm a bleed Duelist" while asking something and it keeps that too. The line under the answer says what was saved ("Remembered: helmet, boots"), with Undo. Hovering or asking about an item never counts as wearing it, and gear it saw days ago is treated as old: it asks you to show it again instead of comparing with it. **Ctrl+M** opens the Memory screen to see everything by section, forget one entry or all of it, and pick which character you are playing.
- **Documents.** Ask for a long list ("every normal body armour base, Strength first") or a table with totals and the companion builds a document in the conversation instead of a cut-off answer: every row from the game data, a checkbox to tick what you have looked at, a **Copy** button that copies the row's name, a filter box, and for tables formulas the app works out itself. The answer shows a small chip; **Open** (or the answer itself, when it makes one) puts the document in a panel beside the main one, which closes with it. You can ask it to add to, sort or clean up the same document ("remove the ones I ticked"). It stays with the thread, and History marks threads that have one. Looking at a document and ticking it needs no AI key.
- **History and threads.** Every question is saved, with the item it was about. Pick one in History (a click, or arrows and Enter), or press Up in an empty box, and you are back in the question box with that thread resumed, its answers and numbers intact.
- **The companion icon.** A small round icon at the edge of the screen shows when it is thinking, and when an answer is ready. Click it to open the panel. Drag it where you like.

### Questions to try

- *Does Efficiency II work on War Banner?*
- *Is this better than mine?* (with an item under the cursor)
- *I need a new helmet, what should I search for?*
- *How many Exalted Orbs is a Divine Orb?*
- *Was Snipe nerfed?*
- *Why isn't this ring showing on the ground?* (with the item under the cursor)
- *Which filter strictness for level 30?*
- *Is my filter ideal for my level?*
- *Who is the boss here and where is the next waypoint?*
- *What's the best class at the moment?*

## Set up

1. Download **`poe2c-Setup-<version>.exe`** from the [latest release](https://github.com/ryanf9802/poe2-companion/releases/latest) and run it. There are no questions: it installs for your Windows user (no admin needed) and starts the app. It lives in the tray, next to the clock; quit it from there.
2. Windows may show **"Windows protected your PC"**. This is because the installer isn't signed (a certificate costs money, and this is a free hobby project). Click **More info**, then **Run anyway**.
3. In Path of Exile 2, set the display mode to **Windowed Fullscreen** (Options, Graphics). An overlay can't draw over exclusive fullscreen.
4. Hover an item and press `` ` `` (the key under Esc). The panel opens with the item in your question. Press **Enter** with only the item in the box to see its card and the best upgrade. That works with no AI key.
5. The hotkey only works while the game or the panel is the active window, and other apps still get the key as usual. The game sees it too, so if you use that key in game, change it in **Settings** (the gear in the panel, or the tray icon).
6. Press **Ctrl+H** for history, **Ctrl+M** for memory, **Ctrl+,** for settings and **Ctrl+N** for a new thread. **Esc**, the hotkey with the cursor over the panel, or clicking back into the game closes the panel. Press the hotkey and then **Up** to be back in your last thread.

**Updates** install by themselves. When a new version is out, the app downloads it and restarts into it once the game is closed and the panel is not in use. Your settings and history stay. Until then the panel shows "Update ready" with a **Restart now** button.

**Uninstall** from Windows Settings, Apps. Your settings, history and key stay in `%APPDATA%\poe2-companion`; delete that folder too if you want them gone.

To run it from source instead, see [docs/development.md](docs/development.md).

### Voice

Hold `` ` `` (or your hotkey) while you talk, then let go. When you pause while talking, a greyed preview of what it has heard so far shows in the box. When you let go, what you said appears there as normal text, next to the item if you were hovering one, for you to check and send with **Enter**: nothing is ever sent by itself. A short tap works as before. With the panel already open, click the microphone in the box, and click it again (or just stop talking) to finish. Holding the key with the cursor over the panel closes it, as a tap does, so use the microphone button there.

- The first time, the app downloads about **70 MB** (the speech program [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and an English speech model) and shows "Getting voice ready…". Nothing is downloaded if you never use voice.
- It runs **on your PC**, on the processor only, at low priority. Until your first spoken question the microphone only opens once you have held the key a moment, so a tap never touches it (start speaking a moment after pressing that first time). After that it opens as the key goes down, so your first word is caught, and after a quick tap the sound is thrown away at once. Your audio is not sent anywhere and not kept. The words are only sent to an AI provider if you press Enter, like anything you type.
- English only. Game names are usually spelt right, not always: read it before sending.
- Windows may ask you to allow desktop apps to use the microphone (Settings, Privacy, Microphone). Clicking into the game closes the panel and drops what you were saying.

### Optional: an AI key for written answers

Without a key you get item cards, the best upgrade and price checks. To ask free-form questions, add a key in **Settings**. **Haiku is the default and the cheapest**:

- **Anthropic** (default model: Claude Haiku 5.5; Claude Sonnet 5.5 is a choice for harder questions). You supply your own key from the [Anthropic console](https://console.anthropic.com). OpenAI keys also work.
- Settings has a **Get a key** link to the provider's key page. The account needs some credit; if the key is wrong or the credit runs out, the answer says so in plain words.
- To stop using AI without deleting the key, choose **Off (no AI)** at the bottom of the model list in Settings: nothing is then sent to an AI provider, item cards, price checks, wiki and game data lookups and history still work, your key stays saved, and choosing a model again turns AI back on.
- The key is checked once, then stored encrypted by Windows on your PC. It never goes into a log or a file you could share.
- **Cost.** Measured over the project's test questions, an answer costs about **$0.001 on Haiku** and **$0.013 on Sonnet**. Answers that search the web use more tokens, and Anthropic bills the searches themselves separately, which the app does not count yet. Settings shows what you spent today and over 30 days (tokens only).
- Turn off "Search the web for meta questions" in Settings if you never want searches.

## Safety and privacy

poe2c follows [decision 0005](docs/decisions/0005-game-interaction-limits.md). It only:

- reads the **clipboard** after sending **one** copy keypress (Ctrl+C) for each press of the hotkey,
- reads the game's **log file** (`Client.txt`) for your character, level, area and game version,
- opens your **microphone** only while the hotkey is down or the mic button is on, and turns the sound into text on your PC,
- reads, only when you ask about your item filter, the game's settings folder (`Documents\My Games\Path of Exile 2`: the config's filter setting and your filter file) and never writes there ([decision 0033](docs/decisions/0033-game-settings-folder.md)),
- draws its own windows.

It never reads or writes game memory, never touches the game's process, never sends more than one key action per press, and never plays or trades for you. These limits are meant to stay within what Grinding Gear Games allows for third-party tools, as the project understands it. poe2c is not approved or endorsed by them, and you use it at your own risk.

What leaves your PC: when you ask an AI question, your question, the text of the items you added, your character's name, class, level, what is in memory (see below), your current area, and wiki and game-data excerpts go to the provider you chose (Anthropic or OpenAI) with your own key. Nothing goes to us; there is no server. While answering, the app can look things up on poe2wiki.net, which receives the search words, page titles and table queries it asks for (not your item or character). It also downloads public game data and wiki pages, the voice files the first time you speak (from GitHub and Hugging Face), and GGG's public exchange totals.

**Memory** is `memory.json` in the app's data folder (the previous copy is kept as `memory.json.bak`). It holds only what you said about yourself, and the copied text of items you said are yours. It is sent to your AI provider with each question, minus anything the app considers too old to rely on. To see it, press Ctrl+M. To wipe it, use "Forget everything" there (it asks once), or delete the file while the app is closed.

What stays on your PC, in the app's data folder (`%APPDATA%\poe2-companion`): your settings, your memory, history, the encrypted key and a cost log without question text. Every item you check is also saved to a `captures` folder in it, to help fix the item parser.

## FAQ

**Nothing happens when I press the key.** The game or the panel must be the active window, and the game must run in windowed fullscreen. Check the tray icon's tooltip, and try another key in Settings.

**It doesn't know my character.** The name, class and level come from level-up lines in `Client.txt`. Level up once. If your log is in an unusual place, set the `POE2_CLIENT_LOG` environment variable to its path.

**The numbers look out of date after a patch.** Game data carries the version it was built for. The app checks for newer data when it starts.

## Report a problem

If something goes wrong, the app can save everything needed to find the cause in one file:

1. Click **Something wrong?** under an answer, or open **Settings** and click **Report a problem**, or use **Report a problem** in the tray icon's menu (that one works even if the panel doesn't).
2. Optionally write what went wrong, then click **Save report**.
3. The report is saved in your **Downloads** folder and copied like a file. Click into Discord (or an email) and press **Ctrl+V** to attach it. The screen also shows the file's name, with **Copy again** and **Show in folder**.

Nothing is uploaded: you send the file yourself. It holds your note, the answer you were looking at, your latest conversations (your questions and the answers, which can include your character's name), the app's logs from the last 7 days, your settings, and your Windows, app and game versions. It never holds your API keys, and your Windows user name is taken out of file paths. It stays under 8 MB.

**If the app doesn't start**, the logs are in `%APPDATA%\poe2-companion\logs` (one file per day, kept for 7 days). Zip that folder and send it. The tray menu's **Open logs folder** opens it while the app runs.

## Contributing

Building, testing and evals are in [docs/development.md](docs/development.md). Read [AGENTS.md](AGENTS.md) before sending a change.

## Credits and licences

poe2c is not affiliated with or endorsed by Grinding Gear Games. Path of Exile is a trademark of Grinding Gear Games.

Game data comes from community sources: the [repoe-fork/poe2](https://github.com/repoe-fork/poe2) export of the game's data files, [poe2wiki.net](https://www.poe2wiki.net) (text under CC BY-NC-SA 3.0), and [Path of Building for PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) (MIT licence, copyright (c) 2016 David Gowor), whose passive tree supplies the effect text of passives. The licence notice ships with the app in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The game's text and data belong to Grinding Gear Games. Currency rates are from GGG's public exchange data.
