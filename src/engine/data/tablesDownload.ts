import { writeFile, rename, mkdir } from "node:fs/promises";
import path from "node:path";
import { UPSTREAM } from "./download";
import type { GameTablesFile } from "./tables";
import { downloadPobJewelNodes } from "./pobJewels";
import { downloadPobTree } from "./pobTree";
import { downloadPobUniques } from "./pobUniques";
import { buildGameTables, validateGameTables, type RawExport } from "./tablesBuild";

// Downloads the parts of the repoe-fork/poe2 export the tables are built from (about 65 MB, 37 MB of it skills.json) and builds
// them. Heavy: parsing skills.json takes a few hundred milliseconds of blocking work and a few hundred MB of memory, so the
// app runs this in a worker thread (tablesWorker.ts) and the release build runs it as a plain script.

const USER_AGENT = "poe2-companion (https://github.com/ryanf9802/poe2-companion)";

async function getJson<T>(file: string, upstream: string): Promise<T> {
  const res = await fetch(`${upstream}/${file}`, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`Download failed for ${file}: ${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

export async function downloadRawExport(upstream = UPSTREAM): Promise<{ raw: RawExport; version: string }> {
  const j = <T>(f: string) => getJson<T>(`data/${f}`, upstream);
  const [areas, gems, skills, keywords, augments, bases, uniques, ascendancies, characters, tree, mods, atlas, version] = await Promise.all([
    j<RawExport["areas"]>("world_areas.json"),
    j<RawExport["gems"]>("skill_gems.json"),
    j<RawExport["skills"]>("skills.json"),
    j<RawExport["keywords"]>("keywords.json"),
    j<RawExport["augments"]>("augments.json"),
    j<RawExport["baseNames"]>("base_items.json"),
    j<RawExport["uniques"]>("uniques.json"),
    j<RawExport["ascendancies"]>("ascendancies.json"),
    j<RawExport["characters"]>("characters.json"),
    j<{ passives: RawExport["passives"]; groups: NonNullable<RawExport["passiveGroups"]>; roots: number[] }>("passive_skill_trees/Default.json"),
    j<RawExport["mods"]>("mods.json"),
    // The atlas tree is optional: without it the build leaves the atlas table empty and the rest still works.
    j<NonNullable<RawExport["atlas"]>>("passive_skill_trees/Atlas.json").catch(() => null),
    fetch(`${upstream}/exported-version.txt`, { headers: { "User-Agent": USER_AGENT } }).then((r) => (r.ok ? r.text() : "unknown")),
  ]);
  // Effect text for passives from Path of Building's tree (decision 0022). Optional: without it the build uses the old wording.
  const pob = await downloadPobTree(version.trim(), { "User-Agent": USER_AGENT });
  const pobUniques = await downloadPobUniques(version.trim(), { "User-Agent": USER_AGENT });
  const jewels = await downloadPobJewelNodes({ "User-Agent": USER_AGENT });
  return {
    raw: { pobJewelNodes: jewels.nodes, pobJewelNote: jewels.note, pobUniques: pobUniques.uniques, pobUniquesNote: pobUniques.note, areas, gems, skills, keywords, augments, baseNames: bases, uniques, ascendancies, characters, passives: tree.passives, passiveGroups: tree.groups, passiveRoots: tree.roots, atlas, mods, pob: pob.tree ?? null, pobNote: pob.note },
    version: version.trim(),
  };
}

export async function downloadGameTables(upstream = UPSTREAM): Promise<GameTablesFile> {
  const { raw, version } = await downloadRawExport(upstream);
  const file = buildGameTables(raw, version, upstream);
  validateGameTables(file);
  return file;
}

/** Write through a temporary file, so a crash or a quit halfway never leaves a half-written file where the app looks. */
export async function writeTablesFile(file: GameTablesFile, target: string): Promise<void> {
  await mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  await writeFile(tmp, JSON.stringify(file));
  await rename(tmp, target);
}
