import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** Data files an installer can ship as seeds (built at release time by `npm run data`, which builds both game files, and `npm run wiki`). */
export const SEED_FILES = ["game-data.json", "game-tables.json", "wiki-index.json", "patch-notes.json", "wiki-items.json"];
const MARKER = "seed-version.txt";

/** The app version that ran last (the seed marker, written at every start), or undefined on a first install. Read it before `seedData` rewrites it. */
export async function lastRunVersion(dataDir: string): Promise<string | undefined> {
  return (await readFile(path.join(dataDir, MARKER), "utf8").catch(() => "")).trim() || undefined;
}

/**
 * Copy the seeds bundled with the installer into the writable data folder (decision 0014).
 * A file is copied when it's missing, and every file is copied again the first time a new app
 * version runs, since the release's seeds are newer than whatever an older install had.
 * The app's own refresh (game data) then takes over. Returns the files copied.
 */
export async function seedData(seedDir: string, dataDir: string, appVersion: string): Promise<string[]> {
  await mkdir(dataDir, { recursive: true });
  const marker = path.join(dataDir, MARKER);
  const upgraded = (await readFile(marker, "utf8").catch(() => "")).trim() !== appVersion;
  const copied: string[] = [];
  for (const name of SEED_FILES) {
    const target = path.join(dataDir, name);
    const exists = await readFile(target).then(() => true, () => false);
    if (exists && !upgraded) continue;
    try {
      await copyFile(path.join(seedDir, name), target);
      copied.push(name);
    } catch {
      /* this seed isn't bundled: the app falls back to downloading, or runs without it */
    }
  }
  await writeFile(marker, appVersion);
  return copied;
}
