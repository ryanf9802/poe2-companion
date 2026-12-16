import { open, stat } from "node:fs/promises";
import { assessCompat, lastLogVersion, promptNote, type CompatReport } from "../engine/version";
import { log } from "./log";
import { findLogPath } from "./profile";
import { wikiVersion } from "./wiki";

/**
 * The game versions this app release targets (decision 0013). The one place to edit on a release:
 * "1.0.x" covers every patch of 1.0, "1.0.0" only that patch. Hotfix letters (1.0.0b) never matter.
 */
export const TARGET_GAME_VERSIONS: readonly string[] = ["1.0.x"];

const CHUNK = 1024 * 1024;
/** How far back to look for the newest session's start line on the first scan. */
const MAX_SCAN = 64 * 1024 * 1024;

let logPath: string | undefined;
let scannedTo = 0;
let gameVersion: string | undefined;
let dataVersion: string | undefined;
let refreshing = false;

async function readRange(file: string, start: number, end: number): Promise<string> {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(end - start);
    const { bytesRead } = await fh.read(buf, 0, buf.length, start);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    await fh.close();
  }
}

/**
 * Detect the installed game version from Client.txt: each session starts with a line like
 * "[HTTP2] User agent: PoE poe2_production/tags/1.0.0b Windows x64". Looks back from the end the first time,
 * then only reads what was appended since. Returns the newest version found; undefined if the log has none.
 */
export async function refreshGameVersion(): Promise<string | undefined> {
  try {
    logPath ??= await findLogPath();
    if (!logPath) return gameVersion;
    const size = (await stat(logPath)).size;
    if (scannedTo > 0 && size >= scannedTo) {
      if (size > scannedTo) {
        const text = await readRange(logPath, scannedTo, size);
        const end = text.lastIndexOf("\n");
        if (end >= 0) {
          gameVersion = lastLogVersion(text.slice(0, end + 1)) ?? gameVersion;
          scannedTo += Buffer.byteLength(text.slice(0, end + 1));
        }
      }
      return gameVersion;
    }
    // First scan (or the log was reset): walk backwards in chunks until a session start line turns up.
    gameVersion = undefined;
    scannedTo = size;
    for (let end = size; end > 0 && size - end < MAX_SCAN && !gameVersion; end -= CHUNK) {
      const start = Math.max(0, end - CHUNK - 512); // overlap so a line cut at a chunk edge is still seen whole
      gameVersion = lastLogVersion(await readRange(logPath, start, end));
    }
  } catch (err) {
    log("gameVersionDetectFailed", err instanceof Error ? err : { error: String(err) });
  }
  return gameVersion;
}

export function detectedGameVersion(): string | undefined {
  return gameVersion;
}
/** The game data version loaded, for the problem report. */
export const loadedDataVersion = (): string | undefined => dataVersion;
export function setDataVersion(version: string | undefined): void {
  dataVersion = version;
}
export function setDataRefreshing(value: boolean): void {
  refreshing = value;
}

export function compatReport(): CompatReport {
  return assessCompat({ game: gameVersion, targets: TARGET_GAME_VERSIONS, dataVersion, wikiVersion: wikiVersion(), refreshing });
}

/** Whether the loaded data or wiki is older than the game while the app still targets it. */
export function dataLagsGame(): boolean {
  return compatReport().state === "data-outdated";
}

/** One line for the model when (and only when) there is a mismatch. */
export function compatPromptNote(): string | undefined {
  return promptNote(compatReport());
}
