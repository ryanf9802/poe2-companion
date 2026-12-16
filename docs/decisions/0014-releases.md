# 0014: Releases with electron-builder, GitHub Releases and electron-updater

- **Status:** proposed (amended by #94)
- **Date:** 2026-12-14
- **Issue:** #18

## Context

Players should install one file and never think about updates. The app is Electron with two native modules (`uiohook-napi`, `koffi`), bundled by esbuild into `out/`. The maintainer wants releases created from a tag on `main`, by hand.

## Decision

- **electron-builder** builds one NSIS `.exe`. It was chosen over Electron Forge because it produces the installer, the update metadata (`latest.yml`, blockmap) and the matching `electron-updater` client from one config file (`electron-builder.yml`). Forge needs more parts for the same result. Both native modules are prebuilt binaries that don't depend on Electron's ABI, so nothing is rebuilt (`npmRebuild: false`); they are unpacked from the asar archive.
- **Installer:** one click, per-user (`%LocalAppData%`), no admin prompt, Start-menu shortcut, no desktop shortcut. The app doesn't start on login (nothing registers it).
- **Seeds:** the release workflow builds `game-data.json`, `game-tables.json` (decision 0022) and `wiki-index.json` and ships them in `resources/seed`. In a packaged app, data and captures live in `userData` (the install folder is read-only). On start, missing seeds are copied, and all of them are copied again the first time a new app version runs, because the release's seeds are newer than an older install's. The game-data refresh (decision 0003) then runs as before. In development nothing changes: `data/` in the repo.
- **Updates (amended by #94):** `electron-updater` reads GitHub Releases. It checks at startup and every hour and downloads in the background. A downloaded update installs by itself (`quitAndInstall(silent, run after)`: the app restarts into the new version) once the game has no window or process, the panel is closed, no answer is on its way, and that has held for a minute (`src/app/updateLogic.ts`, a pure tested function). Never while the game runs. Until then the panel has one quiet line and the tray has "Update X ready · Restart now". Right before installing, the open thread id and the unsent text are saved to `resume.json` in userData and restored once at the next start (items in the box are not kept). After an update the first panel shows "Updated to X", from the last-run version in the seed marker; a first install shows nothing. Settings shows the version and whether it is up to date. Update events and errors go to the log; being offline is never shown. If the app is still alive 15 seconds after asking to quit for the installer, it exits, so a locked file can't hang the update. Only published, non-prerelease releases are seen; drafts are invisible.
- **One copy:** a packaged app takes `requestSingleInstanceLock` first thing; a second start exits and the running copy opens its panel. The lock is per userData folder. The installed app and `npm start` share one (`%APPDATA%\poe2-companion`, which is also the name of the install folder under `%LocalAppData%\Programs`), so development runs take no lock; otherwise they would lock out or be shut out by an installed copy. If both run, both watch the same hotkey and both react to it, and both write the same settings and history files. Close one before running the other. The app test uses its own userData folder. A separate development folder would fix this but moves existing data, so it is the maintainer's call.
- **Update test:** the update feed is fixed in the installer at build time. `.github/workflows/update-test.yml` builds two test installers against a local feed (`scripts/update-test`), installs the older silently and checks that it updates itself, keeps `settings.json` and `history.json`, logs the new version and runs once. A shipped app has no setting or variable that redirects its feed.
- **Release flow:** pushing a tag `vX.Y.Z` runs `.github/workflows/release.yml`. It fails unless the commit is on `main` and the tag equals the `package.json` version, runs `npm run check`, builds seeds and installer, and creates a **draft** release with generated notes. The maintainer publishes it by hand. The workflow uses only `GITHUB_TOKEN` (`contents: write`). Steps are in [`docs/releasing.md`](../releasing.md).
- **No code signing for now.** Certificates cost money, which is the maintainer's decision. Windows SmartScreen shows an "unknown publisher" warning until it is added. The workflow has a commented hook for `CSC_LINK` and `CSC_KEY_PASSWORD`.

## Consequences

- The installer is large (Electron, see decision 0002).
- Unsigned installers trigger SmartScreen. Updates are still checked against the hashes in `latest.yml`, but that file comes from the same place as the installer, so signing is what adds real publisher trust.
- Game data in a release is as old as the release until the app's own refresh runs. The wiki index is only refreshed by a new release.
- The update path can only be proven end to end once two releases are published.
