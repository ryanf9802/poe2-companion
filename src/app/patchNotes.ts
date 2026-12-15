import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import { loadPatchNotes } from "../answer/patchNotes";
import { PatchNotes } from "../engine/patchnotes/notes";
import { PATCH_NOTES_FILE } from "../engine/patchnotes/types";
import { checkForNotes, lacksNotesFor, NOTES_CHECK_INTERVAL_MS } from "../engine/patchnotes/update";
import { WikiClient, wikiUserAgent } from "../engine/wiki/fetch";
import { log } from "./log";
import { paths } from "./paths";

// The official patch notes (decision 0024): loaded from data/patch-notes.json, kept current in the background
// when the game runs a version the notes don't cover yet.

const CHECK_FILE = "patch-notes-check.json";
const TICK_MS = 30 * 60_000;

let notes: PatchNotes | undefined;
let checking = false;

export const getPatchNotes = (): PatchNotes | undefined => notes;

export async function loadNotes(): Promise<void> {
  notes = await loadPatchNotes(paths.dataDir);
  if (notes) console.log(`Patch notes: ${notes.versions.length} versions, ${notes.entryCount} entries (newest ${notes.latest?.version})`);
}

const checkFile = (): string => path.join(paths.dataDir, CHECK_FILE);

async function lastCheck(): Promise<number> {
  try {
    return Number((JSON.parse(await readFile(checkFile(), "utf8")) as { at?: number }).at) || 0;
  } catch {
    return 0;
  }
}

/**
 * If the detected game version has no notes yet, look for its page, at most once every few hours, and add it.
 * Fails quietly (offline, wiki busy): the time of the attempt is kept either way.
 */
export async function checkNotes(gameVersion: string | undefined): Promise<void> {
  if (checking || !notes || !lacksNotesFor(notes.data, gameVersion)) return;
  if (Date.now() - (await lastCheck()) < NOTES_CHECK_INTERVAL_MS) return;
  checking = true;
  try {
    await writeFile(checkFile(), JSON.stringify({ at: Date.now() })).catch(() => undefined);
    // Nobody is waiting: the usual polite client, but one try and no long back-off.
    const client = new WikiClient({ userAgent: wikiUserAgent(app.getVersion()), retries: 0, fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }) });
    const found = await checkForNotes(client, notes.data, gameVersion);
    log("patchNotesCheck", { game: gameVersion, added: found?.added ?? [] });
    if (!found) return;
    const target = path.join(paths.dataDir, PATCH_NOTES_FILE);
    await writeFile(`${target}.tmp`, JSON.stringify(found.file));
    await rename(`${target}.tmp`, target);
    notes = new PatchNotes(found.file);
  } catch (err) {
    log("patchNotesCheckFailed", { error: err instanceof Error ? err.message.slice(0, 160) : String(err) });
  } finally {
    checking = false;
  }
}

/** Check now and every half hour (the check itself limits the real requests to one per few hours; the game version can change while the app runs). */
export function startNotesUpdates(gameVersion: () => string | undefined): void {
  void checkNotes(gameVersion());
  setInterval(() => void checkNotes(gameVersion()), TICK_MS).unref();
}
