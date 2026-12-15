import { app } from "electron";
import { copyFile, open, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseItem } from "../engine/item/parse";
import {
  applyLogEvents,
  emptyProfile,
  equippedFor,
  newRecordSession,
  gearRows,
  notMyCharacter,
  recordingSummary,
  recordItem,
  setBuild,
  undoRecord,
  formatAge,
  isStale,
  parseLogText,
  serialize,
  deserialize,
  setSlot,
  SLOT_LABELS,
  SLOTS,
  type GearRow,
  slotChoices,
  type Profile,
  type RecordSession,
  type SlotId,
} from "../engine/profile";
import { log } from "./log";

/** What the panel needs to show about the profile for the item it is displaying. */
export interface ProfilePanelInfo {
  character?: string;
  /** Slots this item can be worn in. Empty when we don't track the item class. */
  choices: Array<{ slot: SlotId; label: string }>;
  /** What is currently recorded in those slots. */
  equipped: Array<{ slot: SlotId; label: string; name: string; ageText: string; stale: boolean; sameAsThis: boolean }>;
}

/** The gear view: every slot and what's saved in it, while recording (`active`) or not. */
export interface RecordingInfo {
  active: boolean;
  rows: GearRow[];
  /** "Nadoros, level 59 Master at Arms", when known. */
  who?: string;
  /** The most recent save, or why the last press saved nothing. */
  lastSaved?: { label: string; name: string };
  message?: string;
  canUndo: boolean;
  /** Set right after recording ended, e.g. "Saved 9 items". */
  summary?: string;
}

const file = (): string => path.join(app.getPath("userData"), "profile.json");

/** Bytes read from the end of the log on startup, and the most read in one refresh. Client.txt can be gigabytes. */
const TAIL_BYTES = 4 * 1024 * 1024;

let profile: Profile | undefined;
let logPath: string | undefined;
let logOffset = -1; // -1: not read yet

export function getProfile(): Profile | undefined {
  return profile;
}

export async function loadProfile(): Promise<Profile | undefined> {
  try {
    const text = await readFile(file(), "utf8");
    // Keep the last file we started from: recording gear again is tedious.
    await copyFile(file(), `${file()}.bak`).catch(() => undefined);
    profile = deserialize(text);
    log("profile", { gear: gearCount(), who: whoLabel() ?? null });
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
export async function refreshFromLog(): Promise<void> {
  try {
    logPath ??= await findLogPath();
    if (!logPath) return;
    const size = (await stat(logPath)).size;
    let start = logOffset;
    if (start < 0 || start > size) start = Math.max(0, size - TAIL_BYTES); // first read, or the log was reset
    else if (size - start > TAIL_BYTES) start = size - TAIL_BYTES;
    if (size === start) {
      logOffset = size;
      return;
    }
    const fh = await open(logPath, "r");
    let text: string;
    try {
      const buf = Buffer.alloc(size - start);
      const { bytesRead } = await fh.read(buf, 0, buf.length, start);
      text = buf.subarray(0, bytesRead).toString("utf8");
    } finally {
      await fh.close();
    }
    // Only whole lines: leave a half-written last line for the next read.
    const end = text.lastIndexOf("\n");
    if (end < 0) {
      logOffset = start;
      return;
    }
    const complete = text.slice(0, end + 1);
    logOffset = start + Buffer.byteLength(complete);
    const before = profile;
    profile = applyLogEvents(profile, parseLogText(complete));
    if (profile !== before) {
      if (profile?.character?.name !== before?.character?.name) log("character", { from: before?.character?.name ?? null, to: profile?.character?.name ?? null, gear: gearCount() });
      await persist();
    }
  } catch (err) {
    console.warn("Could not read the game log:", err);
  }
}

/** Record "I'm wearing this" for the item text the panel is showing. */
export async function wearItem(slot: SlotId, raw: string): Promise<{ ok: boolean; message?: string }> {
  try {
    profile = setSlot(profile ?? emptyProfile(), slot, raw, Date.now());
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  await persist();
  return { ok: true };
}

export function getBuild(): string {
  return profile?.build ?? "";
}

/** Save the one-line build description. Works before any character is known. */
export async function saveBuild(text: string): Promise<string> {
  profile = setBuild(profile, text);
  await persist();
  return profile.build ?? "";
}

/** "Nadoros, level 59 Master at Arms", once the log has shown who the player is. */
export function whoLabel(): string | undefined {
  const c = profile?.character;
  return c && `${c.name}, level ${c.level} ${c.ascendancy ?? c.className}`;
}

/** The detected character is someone else: forget it and look through the recent log again. */
export async function notMe(): Promise<void> {
  if (!profile) return;
  profile = notMyCharacter(profile);
  logOffset = -1;
  await persist();
  await refreshFromLog();
}

/** How many slots hold gear. */
export function gearCount(): number {
  return Object.keys(profile?.gear ?? {}).length;
}

// ---------- gear recording ----------

let session: RecordSession | undefined;
let lastNote: string | undefined;

export function isRecording(): boolean {
  return session !== undefined;
}

export function startRecording(): void {
  session = newRecordSession();
  lastNote = undefined;
}

function recordingInfo(): RecordingInfo {
  const last = session?.last;
  return {
    active: session !== undefined,
    rows: gearRows(profile ?? emptyProfile(), session),
    who: whoLabel(),
    ...(last && session!.filled.includes(last.slot) ? { lastSaved: { label: SLOT_LABELS[last.slot], name: last.name } } : {}),
    ...(lastNote ? { message: lastNote } : {}),
    canUndo: !!last,
  };
}

/** The gear view as it stands, recording or not. */
export function currentRecording(): RecordingInfo {
  return recordingInfo();
}

/** Save a captured item straight to its slot. */
export async function recordCapture(raw: string): Promise<RecordingInfo> {
  if (!session) return recordingInfo();
  const result = recordItem(profile ?? emptyProfile(), session, raw, Date.now());
  if (!result.ok) {
    lastNote = result.message;
    return recordingInfo();
  }
  lastNote = undefined;
  profile = result.profile;
  session = result.session;
  if (!(await persist())) lastNote = "Couldn't write this to disk. It will be lost when the app closes.";
  return recordingInfo();
}

export async function undoLastRecord(): Promise<RecordingInfo> {
  const undone = session && undoRecord(session);
  if (!undone) return recordingInfo();
  lastNote = undefined;
  profile = undone.profile;
  session = undone.session;
  await persist();
  return recordingInfo();
}

export function noteRecording(message: string): RecordingInfo {
  lastNote = message;
  return recordingInfo();
}

/** End recording (Done, Esc, all slots filled, or the idle timeout). Returns the final panel info with its summary. */
export function finishRecording(): RecordingInfo {
  if (!session) return recordingInfo();
  const info = { ...recordingInfo(), active: false, canUndo: false, summary: recordingSummary(session) };
  session = undefined;
  lastNote = undefined;
  return info;
}

/** Slots in total, for "11 of 17". */
export const SLOT_COUNT = SLOTS.length;

export function panelInfo(raw: string | undefined, now: number = Date.now()): ProfilePanelInfo {
  if (!raw) return { character: profile?.character?.name, choices: [], equipped: [] };
  const item = parseItem(raw);
  const choices = slotChoices(item.itemClass).map((slot) => ({ slot, label: SLOT_LABELS[slot] }));
  const equipped = profile
    ? equippedFor(profile, item.itemClass).map(({ slot, entry }) => ({
        slot,
        label: SLOT_LABELS[slot],
        name: entry.item.name ?? entry.item.baseType,
        ageText: formatAge(entry.syncedAt, now),
        stale: isStale(profile!, entry, now),
        sameAsThis: entry.raw === raw,
      }))
    : [];
  return { character: profile?.character?.name, choices, equipped };
}
