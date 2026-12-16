# Releasing

Releases are cut by hand from `main` (decision [0014](decisions/0014-releases.md)). Nothing publishes automatically: the workflow only creates a **draft**.

1. **Bump the version** on a branch: `npm version minor --no-git-tag-version` (or `patch` / `major`). Commit `package.json` and `package-lock.json` in a PR.
2. **Merge to `main`** once CI passes.
3. **Tag on main** and push the tag:
   ```
   git checkout main
   git pull
   git tag v0.2.0        # must equal the package.json version, with a leading v
   git push origin v0.2.0
   ```
4. **Wait for the Release workflow** (Actions tab, about 10 minutes, mostly the wiki index; the patch notes add a few requests). It fails if the tag isn't on `main` or doesn't match `package.json`. After fixing the cause, delete the tag (`git push --delete origin v0.2.0`, `git tag -d v0.2.0`) and tag again.
5. **Write the notes before tagging:** add `docs/releases/v<version>.md` (plain words: what it is, how to install, what to try, known limits; copy the previous one). If that file exists for the tag, the workflow uses it as the release body; otherwise GitHub's generated notes. **Review the draft** under Releases: the installer (`poe2c-Setup-<version>.exe`), `latest.yml`, the blockmap and the notes. Edit them there if needed.
6. **Publish** the release. Installed apps check every hour, download it and restart into it by themselves once the game isn't running and the panel is closed (see decision 0014). Drafts and prereleases are never offered to the app.

Local test build: `npm run data && npm run wiki && npm run dist` produces the installer in `release/` (`npm run data` builds both `game-data.json` and `game-tables.json`; the second downloads about 65 MB). `npm run dist:dir` makes just the unpacked app. Without the data files the build has no seeds.

## What the workflows check

- **Release** (on a tag): fails if the tag isn't on `main` or doesn't match `package.json`, if any of the four seeds or `THIRD_PARTY_NOTICES.md` is missing, or if the installer, blockmap or `latest.yml` don't match the version.
- **Update test** (manual, Actions tab, "Update test"): builds two test versions against a local feed and proves the app updates itself. Run it when the updater, the installer config or the quit handlers change. It can't prove the real GitHub feed: that needs two published releases (publish v0.1.0, then a later one, and watch an installed v0.1.0 update; the log shows `updateDownloaded`, `updateInstall` and the next `start`).

## Not signed yet

Installers are unsigned, so Windows SmartScreen shows "Windows protected your PC" with an unknown publisher (click More info, then Run anyway). Signing needs a paid certificate, which is the maintainer's decision. When there is one, add `CSC_LINK` and `CSC_KEY_PASSWORD` as repository secrets and uncomment the `env:` block in `.github/workflows/release.yml`.
