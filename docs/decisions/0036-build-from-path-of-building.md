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
- **When.** On the hotkey press, before a question and when Settings is open. No timer and no file watcher. A file is parsed again only when its time or size changed, and one PoB is half way through saving keeps what was read before and is tried again.
- **Which build.** The most recently saved one whose class or ascendancy is the logged character's and whose level is from 15 below to 2 above it: further behind it is outgrown, further ahead it is a plan. With no character logged yet, the most recently saved. A pasted code counts as saved when it was pasted and competes on the same terms. When none fits, no build is sent and Settings says why.
- **A pasted code** is decoded on the PC (base64url, zlib) and kept in the app's data folder until replaced or removed. Links, pobb.in included, are never fetched.
- **What the model gets:** the build's name and age, class and level, skills with their supports, gear by slot (with modifiers, except for uniques, flasks and charms), jewels, ascendancy passives, keystones and notables. Passive names come from our game tables by the node ids the build saves. The model is told to say which build and how old when its advice rests on it.
- **Not done:** no PoB sign-in token, no GGG API, no keypresses or focus changes for PoB, no change to PoB's install. PoB's calculator is #32.

## Consequences

Advice can fit the real build with no hand recording. It is only as current as the player's last import and save, which is why the age goes with it. Each question to the model is longer for players with a build (a few thousand characters for an endgame one). A build saved in a newer format than we read loses the parts that changed, and passives that are no longer in the current tree are left out.
