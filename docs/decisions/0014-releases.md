# 0014: Releases with electron-builder, GitHub Releases and electron-updater

- **Status:** proposed
- **Date:** 2026-12-14
- **Issue:** #18

## Context

Players should install one file and never think about updates. The app is Electron with two native modules (`uiohook-napi`, `koffi`), bundled by esbuild into `out/`. The maintainer wants releases created from a tag on `main`, by hand.

## Decision

- **electron-builder** builds one NSIS `.exe`. It was chosen over Electron Forge because it produces the installer, the update metadata (`latest.yml`, blockmap) and the matching `electron-updater` client from one config file (`electron-builder.yml`). Forge needs more parts for the same result. Both native modules are prebuilt binaries that don't depend on Electron's ABI, so nothing is rebuilt (`npmRebuild: false`); they are unpacked from the asar archive.
- **Installer:** one click, per-user (`%LocalAppData%`), no admin prompt, Start-menu shortcut, no desktop shortcut. The app doesn't start on login (nothing registers it).
- **Seeds:** the release workflow builds `game-data.json`, `game-tables.json` (decision 0022) and `wiki-index.json` and ships them in `resources/seed`. In a packaged app, data and captures live in `userData` (the install folder is read-only). On start, missing seeds are copied, and all of them are copied again the first time a new app version runs, because the release's seeds are newer than an older install's. The game-data refresh (decision 0003) then runs as before. In development nothing changes: `data/` in the repo.
- **Updates:** `electron-updater` reads GitHub Releases, checks at startup and every 6 hours, downloads in the background and installs when the app quits. No prompts. Offline or failed checks are logged and ignored. Only published, non-prerelease releases are seen; drafts are invisible to it.
- **Release flow:** pushing a tag `vX.Y.Z` runs `.github/workflows/release.yml`. It fails unless the commit is on `main` and the tag equals the `package.json` version, runs `npm run check`, builds seeds and installer, and creates a **draft** release with generated notes. The maintainer publishes it by hand. The workflow uses only `GITHUB_TOKEN` (`contents: write`). Steps are in [`docs/releasing.md`](../releasing.md).
- **No code signing for now.** Certificates cost money, which is the maintainer's decision. Windows SmartScreen shows an "unknown publisher" warning until it is added. The workflow has a commented hook for `CSC_LINK` and `CSC_KEY_PASSWORD`.

## Consequences

- The installer is large (Electron, see decision 0002).
- Unsigned installers trigger SmartScreen. Updates are still checked against the hashes in `latest.yml`, but that file comes from the same place as the installer, so signing is what adds real publisher trust.
- Game data in a release is as old as the release until the app's own refresh runs. The wiki index is only refreshed by a new release.
- The update path can only be proven end to end once two releases are published.
