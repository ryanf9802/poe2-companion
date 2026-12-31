import { app } from "electron";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { gemFacts } from "../engine/gem/describe";
import { parseGem } from "../engine/gem/parse";
import { gemPeek, type GemPeek } from "../engine/gem/peek";
import { applyLogEvents, deserialize, emptyProfile, parseLogText, serialize, setBuild, type Profile } from "../engine/profile";
import { gameTables } from "./gameTables";
import { LogTail } from "./logTail";
import { log } from "./log";
import { feedPlace } from "./place";
import { keepOldProfile } from "./profileBackup";

const file = (): string => path.join(app.getPath("userData"), "profile.json");

/** The log is read from its last 4 MB on startup, then only what was appended. Client.txt can be gigabytes. */
const tail = new LogTail();

let profile: Profile | undefined;
let logPath: string | undefined;

/** When the game last connected to its login server, as far as the log has been read (decision 0036). Not stored. */
let loginAt: number | undefined;
export const getLoginAt = (): number | undefined => loginAt;

export function getProfile(): Profile | undefined {
  return profile;
}

export async function loadProfile(): Promise<Profile | undefined> {
  try {
    const text = await readFile(file(), "utf8");
    // A file from before gear and skills were dropped is kept as it was, before anything is written (decision 0009).
    if (await keepOldProfile(file(), text)) log("profileKept", { as: "profile.v4.json" });
    profile = deserialize(text);
    log("profile", { who: whoLabel() ?? null });
  } catch {
    profile = undefined;
  }
  return profile;
}

/** Write the profile. A crash part-way can't damage the old file: the new one replaces it only when complete. */
async function persist(): Promise<boolean> {
  if (!profile) return true;
  try {
    const tmp = `${file()}.tmp`;
    await writeFile(tmp, serialize(profile));
    await rename(tmp, file());
    return true;
  } catch (err) {
    log("profileSaveFailed", err instanceof Error ? err : { error: String(err) });
    return false;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

/** Find Client.txt: POE2_CLIENT_LOG, then the usual Steam and standalone install folders on each drive. */
export async function findLogPath(): Promise<string | undefined> {
  const candidates: string[] = [];
  if (process.env.POE2_CLIENT_LOG) candidates.push(process.env.POE2_CLIENT_LOG);
  for (const drive of ["C", "D", "E", "F", "G"]) {
    for (const dir of [
      "Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2",
      "Program Files\\Steam\\steamapps\\common\\Path of Exile 2",
      "SteamLibrary\\steamapps\\common\\Path of Exile 2",
      "Steam\\steamapps\\common\\Path of Exile 2",
      "Program Files (x86)\\Grinding Gear Games\\Path of Exile 2",
      "Program Files\\Grinding Gear Games\\Path of Exile 2",
      "Games\\Path of Exile 2",
    ]) {
      candidates.push(`${drive}:\\${dir}\\logs\\Client.txt`);
    }
  }
  for (const c of candidates) if (await exists(c)) return c;
  return undefined;
}

/**
 * Read new character lines from the log. Reads only what was appended since the last call (or the last
 * few MB at startup), so it's cheap enough to run on every hotkey press. No timers.
 */
export function refreshFromLog(): Promise<void> {
  // One read at a time: two overlapping reads would take in the same lines twice.
  refreshing = refreshing.then(readLog, readLog);
  return refreshing;
}
let refreshing: Promise<void> = Promise.resolve();

async function readLog(): Promise<void> {
  try {
    logPath ??= await findLogPath();
    if (!logPath) return;
    // Whole lines only (a half-written last line waits), and a log that was truncated or replaced is read again from its tail.
    const read = await tail.read(logPath);
    if (!read) return;
    await feedPlace(read, tail, logPath);
    if (!read.text) return;
    const events = parseLogText(read.text);
    for (const e of events) if (e.type === "login") loginAt = Math.max(loginAt ?? 0, e.at);
    const before = profile;
    profile = applyLogEvents(profile, events);
    if (profile !== before) {
      if (profile?.character?.name !== before?.character?.name) log("character", { from: before?.character?.name ?? null, to: profile?.character?.name ?? null });
      await persist();
    }
  } catch (err) {
    console.warn("Could not read the game log:", err);
  }
}

export function getBuild(): string {
  return profile?.build ?? "";
}

/** Save the one-line build description. Works before any character is known. */
export async function saveBuild(text: string): Promise<string> {
  profile = setBuild(profile ?? emptyProfile(), text);
  await persist();
  return profile.build ?? "";
}

/** "Nadoros, level 59 Master at Arms", once the log has shown who the player is. */
export function whoLabel(): string | undefined {
  const c = profile?.character;
  return c && `${c.name}, level ${c.level} ${c.ascendancy ?? c.className}`;
}

/** The small card for a hovered gem. */
export function peekGem(raw: string): GemPeek {
  return gemPeek(parseGem(raw));
}

/** What the AI is told about a hovered gem. */
export function factsForGem(raw: string, compact = false): string {
  return gemFacts(parseGem(raw), gameTables()?.socketOrbs, compact);
}
