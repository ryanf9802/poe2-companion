// Builds data/game-data.json from the repoe-fork/poe2 export (decision 0008, proposed).
// Usage: npm run data            (downloads from GitHub)
//        npm run data -- <dir>   (reads mods.json, base_items.json, exported-version.txt from <dir>)
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildGameData } from "../src/engine/data/build";

const SOURCE = "https://raw.githubusercontent.com/repoe-fork/poe2/master";
const USER_AGENT = "poe2-companion-data-build (https://github.com/ryanf9802/poe2-companion)";

async function load(localDir: string | undefined, file: string, remotePath: string): Promise<string> {
  if (localDir) return readFile(path.join(localDir, file), "utf8");
  const res = await fetch(`${SOURCE}/${remotePath}`, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`Download failed for ${remotePath}: ${res.status} ${res.statusText}`);
  return res.text();
}

async function main(): Promise<void> {
  const localDir = process.argv[2];
  console.log(localDir ? `Reading upstream files from ${localDir}` : `Downloading from ${SOURCE}`);

  const [modsText, basesText, versionText] = await Promise.all([
    load(localDir, "mods.json", "data/mods.json"),
    load(localDir, "base_items.json", "data/base_items.json"),
    load(localDir, "exported-version.txt", "exported-version.txt").catch(() => "unknown"),
  ]);

  const data = buildGameData(JSON.parse(modsText), JSON.parse(basesText), versionText.trim(), SOURCE);
  if (data.mods.length < 500 || data.bases.length < 200) {
    throw new Error(`Upstream data looks wrong: ${data.mods.length} mods, ${data.bases.length} bases. Keeping the old file.`);
  }

  const outDir = path.resolve("data");
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, "game-data.json");
  await writeFile(outFile, JSON.stringify(data));
  console.log(`Wrote ${outFile}: game ${data.gameVersion}, ${data.mods.length} mods, ${data.bases.length} bases`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
