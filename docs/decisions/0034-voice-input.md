# 0034: Voice input, recognised on the player's PC

- **Status:** accepted
- **Date:** 2026-12-27
- **Issue:** #148

## Context

Typing is slow for some players. Voice has to stay simple (nothing to install, nothing to configure), must not take the processor from the game, and must not send audio anywhere. A general speech model gets game names wrong.

## Decision

- **Hold the hotkey to talk.** The press does what it always did (one copy keypress, [0005](0005-game-interaction-limits.md)); a key still down after 300 ms records until it is released. A tap is unchanged. Once a spoken question has been written down (`voiceUsed` in the settings), the microphone opens as the key goes down, so the first word isn't lost, and a tap closes it and discards what it heard. Until then it opens only at 300 ms: a player who never speaks never has it opened by a tap, which would flash Windows' microphone indicator and can switch a Bluetooth headset to call quality. A mic button in the panel does the same when the panel is already open. The words go into the question box and are **never sent** by the app. The one change to a press: with the panel up, nothing under the cursor no longer closes it if the key is being held.
- **A preview while talking, at the pauses.** When the speaker pauses for 400 ms after saying something new, or has talked for 2 s without pausing, the audio so far goes to the same server and shows greyed in the box, outside its content. One request at a time, none before half a second of speech or while the engine is being got ready, and silence alone never asks for another. It uses the same hint and correction, but the engine reads only as much of its 30 s window as was said (`audio_ctx`) and makes no second tries. At release the final text replaces it; a preview answering late is dropped. A fixed 700 ms timer was tried first and cost about five times the processor time of the final. The server takes no per-request thread count, so the preview is made cheap by these settings instead, and the engine's waiting threads sleep rather than spin (`OMP_WAIT_POLICY=PASSIVE`).
- **whisper.cpp, on the PC only.** The official CPU build of release b5907 runs `whisper-server` on 127.0.0.1, under a random path, with half the logical processors at below-normal priority. It starts when first needed, stops after five idle minutes and with the app.
- **Downloaded on first use,** from a pinned GitHub release and a pinned Hugging Face commit, into the app's data folder, about 70 MB. The zip, each file taken from it and the model are checked against hardcoded SHA-256 sums, and again before each start; a file that fails is deleted and never run.
- **The sound is taken raw** (automatic gain only, no echo cancelling or noise suppression, which eat the start of a word). Audio is never written to disk, except in a development run with `POE2C_VOICE_KEEP=<folder>` set, to collect recordings for the bench.
- **Silence is trimmed by the app,** keeping 250 ms on each side. whisper.cpp's own voice detection needs another model from another repository, which isn't worth a third download source.
- **Game words.** The engine gets a short hint (common terms, and the names of the items in the box), worded as sentences: as a bare list it made `base.en` write in Title Case. After it, names from the versioned game data ([0003](0003-versioned-game-data.md)) are put right, timidly: ordinary words are never changed for only sounding like a name.
- **Model: `base.en` (q5_1, 60 MB).**

Measured with `npm run voice:bench` on 42 questions spoken by Windows' text to speech, median 2.6 s of audio, 8 of 16 threads of a Ryzen 7 9800X3D, hint and correction on:

| Model | Download | Names right | Word error rate | Median | p90 |
|---|---|---|---|---|---|
| tiny.en q5_1 | 32 MB | 84% | 6.7% | 0.16 s | 0.17 s |
| tiny.en q8_0 | 44 MB | 86% | 5.2% | 0.14 s | 0.15 s |
| **base.en q5_1** | **60 MB** | **91%** | **3.7%** | **0.34 s** | **0.35 s** |
| base.en q8_0 | 82 MB | 91% | 3.4% | 0.27 s | 0.29 s |
| small.en q5_1 | 190 MB | 86% | 2.8% | 1.29 s | 1.35 s |
| small.en q8_0 | 264 MB | 86% | 3.1% | 0.95 s | 0.98 s |

For `base.en` q5_1, names right were 64% with neither the hint nor the correction, 77% with the hint alone and 86% with the correction alone. One name is about two points here, and runs differ by about that.

`base.en` gets the most names right, about three times faster than `small.en` and with a fraction of the download; `small.en` gets fewer of the other words wrong. `base.en` q8_0 is as good and a little faster here for 22 MB more; the difference is too small to move on synthetic speech.

## Consequences

- For 3 s of speech on the PC above (`npm run voice:bench -- --previews`): one preview pass of 0.14 s and 0.7 processor-seconds, and a final of 0.36 s and 2.3 processor-seconds. With a pause in the middle: still one pass, 0.7 processor-seconds. The 700 ms timer took 4 passes and 12 processor-seconds. Longer talk costs about one short pass per pause, or per 2 s. A preview is rougher than the final.
- No account, no cost, no audio leaves the PC, and nothing for players who never speak.
- The numbers come from a synthetic voice on a fast processor. Real speech, a real microphone and a slower PC will differ: rerun the bench on recordings (`--recordings`) before trusting the choice further.
- The build needs Microsoft's Visual C++ Redistributable; without it the panel says so.
- Antivirus software may object to a downloaded, unsigned `whisper-server.exe`.
- English only. Moving to a newer whisper.cpp or model means new pins and a new bench run.
