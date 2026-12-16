// Builds data/game-data.json (mods and bases, decision 0008) and data/game-tables.json (areas, skills, keywords and the rest,
// decision 0022) from the repoe-fork/poe2 export.
// Usage: npm run data            (downloads from GitHub; about 65 MB)
//        npm run data -- <dir>   (reads mods.json, base_items.json, exported-version.txt from <dir>; skips the tables)
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildGameData } from "../src/engine/data/build";
import { downloadGameData, UPSTREAM, validateGameData } from "../src/engine/data/download";
import type { GameData } from "../src/engine/data/types";
import { downloadGameTables, writeTablesFile } from "../src/engine/data/tablesDownload";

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
  if (localDir) return;
  const tables = await downloadGameTables();
  const tablesFile = path.join(outDir, "game-tables.json");
  await writeTablesFile(tables, tablesFile);
  console.log(`Wrote ${tablesFile}: game ${tables.gameVersion}, ${Object.entries(tables.tables).map(([k, v]) => `${v.length} ${k}`).join(", ")}`);
  const pt = tables.passiveText;
  if (pt) console.log(`  passives: effect text for ${pt.total - pt.none} of ${pt.total} (${pt.fromPob} from Path of Building tree ${pt.pobVersion ?? "-"}, ${pt.rebuilt} rebuilt from item mods, ${pt.none} none; ${pt.disagreements} where its numbers differ from the export's)${pt.note ? `; ${pt.note}` : ""}`);
  for (const [table, rules] of Object.entries(tables.dropped)) {
    for (const [rule, n] of Object.entries(rules)) console.log(`  ${table}: dropped ${n} (${rule})`);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
