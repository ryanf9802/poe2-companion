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
import type { PatchNotesFile } from "../src/engine/patchnotes/types";
import type { WikiIndexFile } from "../src/engine/wiki/types";
import { applyRemovals } from "../src/engine/data/removed";
import { applyGemLevels } from "../src/engine/data/gemLevels";
import { applyUncutGems } from "../src/engine/data/uncutGems";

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
  // Gems, uniques and runes the game can't give any more, from the patch notes and the wiki's version histories (needs `npm run wiki` first;
  // the app works it out again when it loads the tables, so a build without them is only missing the marks in the file).
  const optional = async <T>(name: string): Promise<T> => JSON.parse(await readFile(path.join(outDir, name), "utf8"));
  const wiki = await optional<WikiIndexFile>("wiki-index.json").catch(() => undefined);
  const found = applyRemovals(tables, await optional<PatchNotesFile>("patch-notes.json").catch(() => undefined), wiki);
  const levelled = applyGemLevels(tables, wiki);
  const uncut = applyUncutGems(tables, wiki);
  const tablesFile = path.join(outDir, "game-tables.json");
  await writeTablesFile(tables, tablesFile);
  console.log(`Wrote ${tablesFile}: game ${tables.gameVersion}, ${Object.entries(tables.tables).map(([k, v]) => `${v.length} ${k}`).join(", ")}`);
  console.log(`  removed: ${Object.entries(found.flagged).map(([t, l]) => `${l?.length} in ${t}`).join(", ") || "none (no patch notes or wiki index to read)"}; ${found.ambiguous.length} left unmarked as unclear`);
  for (const a of found.ambiguous) console.log(`    unclear: ${a.table} ${a.name}: ${a.why}`);
  console.log(`  gems: character level for ${levelled} from the wiki's Gemcutting page${levelled ? "" : " (no wiki index, or its table could not be read)"}`);
  console.log(`  uncut gems: ${uncut} drop levels from the wiki's uncut gem pages${uncut ? "" : " (no wiki index, or their tables could not be read)"}`);
  const ut = tables.uniqueText;
  if (ut) console.log(`  uniques: modifier text for ${ut.matched} of ${tables.tables.uniques.length} from Path of Building (${ut.pob} there; ${ut.notInExport.length} not in the export)${ut.note ? `; ${ut.note}` : ""}`);
  console.log(`  jewels: ${tables.tables.mods.filter((r) => String(r.classes).includes("Jewel")).length} modifier rows${tables.jewelNote ? `; ${tables.jewelNote}` : ""}`);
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
