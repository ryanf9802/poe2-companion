# 0036: The player's build comes from Path of Building

- **Status:** accepted
- **Date:** 2026-12-30
- **Issue:** #175 (proposal and acceptance on #32)

Supersedes [0009](0009-character-profile.md) in part: its "no gear and no gems". Recording them by hand stays gone.

## Context

poe2c didn't know the player's skills, supports, gear or passives, so support, upgrade and passive advice was generic. GGG gives that data to Path of Building only, and registers no new applications. Players who keep a build in PoB already have it on disk, and PoB saves only when the player says so, so what is there is as current as their last import.

## Decision

poe2c reads the player's build from Path of Building for PoE2, or from a PoB code the player pastes, and sends the model a short summary in the `<character>` block. PoB stays optional and runs beside poe2c.

- **Read only.** `Documents\Path of Building (PoE2)\` (wherever Windows has moved Documents), its `Settings.xml` for a moved `buildPath` (nothing else in that file is looked at: it also holds PoB's sign-in), and `Builds\` with subfolders. A portable PoB's folder is one optional Settings field. Nothing is written, locked or created there.
- **When.** On the hotkey press and before a question, with no background timer or file watcher. While Settings is on screen its Path of Building section looks again every 1.5 s, so the steps tick off as the player does them. A file is parsed again only when its time or size changed, and one PoB is half way through saving keeps what was read before and is tried again.
- **Which build.** The most recently saved one whose class or ascendancy is the logged character's and whose level is from 15 below to 2 above it: further behind it is outgrown, further ahead it is a plan. With no character logged yet, the most recently saved. A pasted code counts as saved when it was pasted and competes on the same terms. When none fits, no build is sent and Settings says why.
- **A pasted code** is decoded on the PC (base64url, zlib) and kept in the app's data folder until replaced or removed. Links, pobb.in included, are never fetched.
- **What the model gets:** the build's name and age, class and level, skills with their supports, gear by slot (with modifiers, except for uniques, flasks and charms), jewels, ascendancy passives, keystones and notables. Passive names come from our game tables by the node ids the build saves. The model is told to say which build and how old when its advice rests on it.
- **Set-up in Settings** is a short checklist: PoB installed (its program or its user folder found), open it (ticked while the program is running, checked with `tasklist` only as that section refreshes), import the character (PoB's own button names, with the character's name from the log), and the build in use, with a hint to import again when it is 5 or more levels behind or more than 3 days old. The one extra line after first-run set-up points there; it and the question box's "Add your build" line are hidden while a PoB build is in use. The panel stays up while the player is in PoB after pressing Open or Install.
- **Install button.** Only when the player presses it, poe2c asks `api.github.com` for the latest release of `PathOfBuildingCommunity/PathOfBuilding-PoE2`, downloads its Windows installer (`PathOfBuildingCommunity-PoE2-Setup.exe`) over HTTPS to the temp folder, checks the SHA-256 GitHub publishes for the asset, marks it as downloaded from the internet (a `Zone.Identifier` stream with `ZoneId=3`, so SmartScreen and antivirus check it as they would a browser's download; if that fails it is logged and the installer still opens), and opens it, so the player goes through PoB's own installer. Nothing is installed silently. With no checksum, a wrong one or any other failure it opens the releases page instead. An installer that finishes downloading while the player is in the game waits for a click.
- **Finding the program:** the portable folder, `%APPDATA%\Path of Building Community (PoE2)\`, else the target of a Start menu shortcut. PoB's installer script is in a private repository; the usual place was confirmed with a real install of 0.28.0. **Open Path of Building** starts it as a double click would.
- **Not done:** no PoB sign-in token, no GGG API, no keypresses or focus changes sent to PoB, nothing written into its folders or changed in its install (only its own installer does that, run by the player). PoB's calculator is #32.

## Consequences

The checksum comes from the same GitHub release as the file: it catches a damaged or swapped download, not a release that was itself tampered with. Advice can fit the real build with no hand recording. It is only as current as the player's last import and save, which is why the age goes with it. Each question to the model is longer for players with a build (a few thousand characters for an endgame one). A build saved in a newer format than we read loses the parts that changed, and passives that are no longer in the current tree are left out.
