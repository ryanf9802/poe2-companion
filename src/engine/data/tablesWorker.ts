import { parentPort, workerData } from "node:worker_threads";
import { downloadGameTables, writeTablesFile } from "./tablesDownload";

// Entry of the worker thread that builds the game tables (bundled to out/tables-worker.cjs). It downloads, builds and writes
// the file itself, and tells the main thread only the result, so none of the big objects cross threads.

export interface TablesWorkerResult {
  ok: boolean;
  gameVersion?: string;
  rows?: Record<string, number>;
  error?: string;
}

async function main(): Promise<TablesWorkerResult> {
  const { target } = workerData as { target: string };
  const file = await downloadGameTables();
  await writeTablesFile(file, target);
  return { ok: true, gameVersion: file.gameVersion, rows: Object.fromEntries(Object.entries(file.tables).map(([k, v]) => [k, v.length])) };
}

main().then(
  (r) => parentPort?.postMessage(r),
  (err: unknown) => parentPort?.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies TablesWorkerResult),
);
