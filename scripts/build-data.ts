// Builds data/game-data.json from the repoe-fork/poe2 export (decision 0008, proposed).
// Usage: npm run data            (downloads from GitHub)
//        npm run data -- <dir>   (reads mods.json, base_items.json, exported-version.txt from <dir>)
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildGameData } from "../src/engine/data/build";
import { downloadGameData, UPSTREAM, validateGameData } from "../src/engine/data/download";
import type { GameData } from "../src/engine/data/types";

async function fromDir(dir: string): Promise<GameData> {
  const read = (f: string) => readFile(path.join(dir, f), "utf8");
  const version = await read("exported-version.txt").catch(() => "unknown");
  const data = buildGameData(JSON.parse(await read("mods.json")), JSON.parse(await read("base_items.json")), version.trim(), UPSTREAM);
  validateGameData(data);
  return data;
}

async function main(): Promise<void> {
  const localDir = process.argv[2];
  console.log(localDir ? `Reading upstream files from ${localDir}` : `Downloading from ${UPSTREAM}`);
  const data = localDir ? await fromDir(localDir) : await downloadGameData();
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
