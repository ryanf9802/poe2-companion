import path from "node:path";
import { Worker } from "node:worker_threads";
import { latestUpstreamVersion } from "../engine/data/download";
import { GAME_TABLES_FILE, gameDataContextFor, loadGameTables as readGameTables } from "../answer/knowledge";
import { areaLookupFrom, setAreaLookup } from "../engine/place";
import type { GameContext, GameTables } from "../engine/data/tablesQuery";
import type { TablesWorkerResult } from "../engine/data/tablesWorker";
import { log } from "./log";
import { paths } from "./paths";

// The game tables (data/game-tables.json, decision 0022): areas, skills, keywords and the rest, queried locally. The file is
// optional: without it the app answers from the wiki as before. Building one downloads about 65 MB and parses a 37 MB file, so
// it runs in a worker thread and never blocks the main process.

let tables: GameTables | undefined;
let building = false;
let onLoaded: ((t: GameTables | undefined) => void) | undefined;

/** Called after every load of the tables (the wiki search hides the pages of removed gems from them). Also called now when they are loaded already. */
export function whenTablesLoaded(fn: (t: GameTables | undefined) => void): void {
  onLoaded = fn;
  if (tables) fn(tables);
}

const targetFile = (): string => path.join(paths.dataDir, GAME_TABLES_FILE);
/** The bundled worker (scripts/build-app.mjs). In the installed app it sits unpacked beside the asar archive: a worker can't start from inside it. */
const workerFile = (): string => path.join(paths.appDir, "out", "tables-worker.cjs").replace(/app\.asar(?=[\\/])/, "app.asar.unpacked");

export async function loadGameTables(): Promise<void> {
  const started = performance.now();
  tables = await readGameTables(paths.dataDir);
  setAreaLookup(tables && areaLookupFrom(tables));
  onLoaded?.(tables);
  if (tables) {
    const ms = Math.round(performance.now() - started);
    console.log(`Game tables ${tables.gameVersion}: ${Object.entries(tables.sizes()).map(([k, v]) => `${v} ${k}`).join(", ")} (${ms} ms)`);
    log("gameTables", { version: tables.gameVersion, ms, ...tables.sizes() });
  } else console.log("No game tables yet. Answers use the wiki's tables until they are built.");
}

export const gameTables = (): GameTables | undefined => tables;

/** Game data entries whose names are in the question. */
export function gameContextFor(question: string, prior: string[] = [], itemTexts: string[] = []): GameContext | undefined {
  return gameDataContextFor(tables, question, prior, itemTexts);
}

function buildInWorker(): Promise<TablesWorkerResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile(), { workerData: { target: targetFile() }, resourceLimits: { maxOldGenerationSizeMb: 2048 } });
    let result: TablesWorkerResult | undefined;
    worker.once("message", (m: TablesWorkerResult) => (result = m));
    worker.once("error", reject);
    worker.once("exit", (code) => (result ? resolve(result) : reject(new Error(`The tables worker stopped with code ${code} before it finished.`))));
  });
}

/**
 * Build the tables when they're missing or older than the upstream export (decision 0003: refreshed like game-data.json).
 * Safe to call often: one build at a time, and nothing happens when the file is current. A failure is logged and the app
 * carries on with what it has.
 */
export async function refreshGameTables(): Promise<void> {
  if (building) return;
  building = true;
  const started = Date.now();
  try {
    const latestVersion = await latestUpstreamVersion().catch(() => undefined);
    if (!latestVersion || latestVersion === tables?.gameVersion) return;
    log("gameTablesUpdate", { from: tables?.gameVersion ?? null, to: latestVersion });
    const result = await buildInWorker();
    if (!result.ok) throw new Error(result.error ?? "unknown error");
    await loadGameTables();
    log("gameTablesBuilt", { ms: Date.now() - started, version: result.gameVersion, rows: result.rows });
  } catch (err) {
    log("gameTablesFailed", err instanceof Error ? err : { error: String(err) });
  } finally {
    building = false;
  }
}
