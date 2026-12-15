import { app } from "electron";
import { copyFile, open, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { gemFacts } from "../engine/gem/describe";
import { parseGem } from "../engine/gem/parse";
import { enlargeAround, matchSupportName } from "../engine/gem/screenName";
import { parseItem } from "../engine/item/parse";
import {
  applyLogEvents,
  emptyProfile,
  equippedFor,
  newRecordSession,
  gearRows,
  notMyCharacter,
  recordingSummary,
  recordCopy,
  recordSupportName,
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
  addSupport,
  findSkill,
  gemPeek,
  removeSkill,
  removeSupport,
  saveSkill,
  skillRows,
  type GemPeek,
  type SkillRow,
  slotChoices,
  type Profile,
  type RecordSession,
  type SlotId,
} from "../engine/profile";
import { log } from "./log";
import type { Platform } from "./platform";
import { supportNames } from "./wiki";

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
  /** The skills with their supports, in the order saved. */
  skills: SkillRow[];
  /** The skill the next supports go to while recording (its name), if one was recorded this session. */
  target?: string;
  /** A support was read but its tier or exact name is unclear: the panel shows these as buttons. */
  choose?: string[];
  /** A warning that goes with a successful save, e.g. more supports than sockets. */
  note?: string;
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
let lastWarning: string | undefined;
/** Tiers (or near matches) to pick from after a support's name was read without its numeral. */
let pendingChoice: string[] | undefined;

export function isRecording(): boolean {
  return session !== undefined;
}

export function startRecording(): void {
  session = newRecordSession();
  lastNote = undefined;
  lastWarning = undefined;
  pendingChoice = undefined;
}

function recordingInfo(): RecordingInfo {
  const last = session?.last;
  return {
    active: session !== undefined,
    rows: gearRows(profile ?? emptyProfile(), session),
    skills: skillRows(profile ?? emptyProfile(), session, Date.now()),
    ...(session?.target && profile && findSkill(profile, session.target) ? { target: findSkill(profile, session.target)!.gem.gem.name } : {}),
    ...(pendingChoice ? { choose: pendingChoice } : {}),
    ...(lastWarning ? { note: lastWarning } : {}),
    who: whoLabel(),
    ...(last && (last.slot === undefined || session!.filled.includes(last.slot)) ? { lastSaved: { label: last.label, name: last.name } } : {}),
    ...(lastNote ? { message: lastNote } : {}),
    canUndo: !!last,
  };
}

/** The gear view as it stands, recording or not. */
export function currentRecording(): RecordingInfo {
  return recordingInfo();
}

/** Save a captured item straight to its slot, or a captured gem to the skills. */
export async function recordCapture(raw: string): Promise<RecordingInfo> {
  if (!session) return recordingInfo();
  const result = recordCopy(profile ?? emptyProfile(), session, raw, Date.now());
  // A gem the parser couldn't place: keep going, and log what it looked like so the parser can be fixed from a real sample.
  if (!result.ok && result.unreadable) log("gemUnreadable", result.unreadable);
  return applyRecorded(result);
}

async function applyRecorded(result: ReturnType<typeof recordCopy>): Promise<RecordingInfo> {
  pendingChoice = undefined;
  if (!result.ok) {
    lastNote = result.message;
    lastWarning = undefined;
    return recordingInfo();
  }
  lastNote = undefined;
  lastWarning = result.note;
  profile = result.profile;
  session = result.session;
  if (!(await persist())) lastNote = "Couldn't write this to disk. It will be lost when the app closes.";
  return recordingInfo();
}

/**
 * A press that copied nothing, in Record mode: read the support's name from the screen under the cursor. Once per press,
 * only here, and the picture is never kept (screenReader.ts). Tier-less or unclear names become buttons, never a guess.
 */
export async function recordFromScreen(platform: Platform): Promise<RecordingInfo> {
  if (!session) return recordingInfo();
  const known = supportNames();
  lastWarning = undefined;
  pendingChoice = undefined;
  if (!known.length) {
    lastNote = "Nothing copied. Supports are read from the screen with the wiki index, which isn't loaded. Use Add support on a skill.";
    return recordingInfo();
  }
  const cursor = platform.cursor();
  const started = Date.now();
  const first = await platform.screenReader.read({ cursor });
  if (!first) {
    log("screenReadUnavailable");
    lastNote = "Nothing copied, and the screen couldn't be read. Use Add support on a skill.";
    return recordingInfo();
  }
  let found = matchSupportName(first.lines, cursor, known);
  if (found.kind === "tiers" || found.kind === "ambiguous") {
    // A larger second look at that line may recover the numeral.
    const second = await platform.screenReader.read({ cursor, region: enlargeAround(found.line, first.display) });
    if (second) {
      const again = matchSupportName(second.lines, cursor, known);
      if (again.kind !== "none") found = again;
    }
  }
  log("recordScreen", { ms: Date.now() - started, result: found.kind, ...(found.kind === "match" ? { name: found.name } : found.kind === "none" ? {} : { options: found.options }) });
  if (found.kind === "none") {
    lastNote = "No item under the cursor, and no support name found there.";
    return recordingInfo();
  }
  if (found.kind === "match") return applyRecorded(recordSupportName(profile ?? emptyProfile(), session, found.name, Date.now()));
  lastNote = found.kind === "tiers" ? "Which tier is it? The tier number wasn't readable." : "Which one is it?";
  pendingChoice = found.options;
  return recordingInfo();
}

/** The player picked one of the offered names (or typed one into the picker) while recording. */
export async function pickRecordedSupport(name: string): Promise<RecordingInfo> {
  if (!session) return recordingInfo();
  return applyRecorded(recordSupportName(profile ?? emptyProfile(), session, name, Date.now()));
}

export async function undoLastRecord(): Promise<RecordingInfo> {
  const undone = session && undoRecord(session);
  if (!undone) return recordingInfo();
  lastNote = undefined;
  lastWarning = undefined;
  pendingChoice = undefined;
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
  lastWarning = undefined;
  pendingChoice = undefined;
  return info;
}

// ---------- skills and supports, outside recording ----------

export function skillCount(): number {
  return profile?.skills.length ?? 0;
}

/** Remove one skill (with its supports) from the list. */
export async function removeSkillByName(name: string): Promise<RecordingInfo> {
  if (profile) profile = removeSkill(profile, name);
  await persist();
  return recordingInfo();
}

export async function removeSupportByName(skill: string, support: string): Promise<RecordingInfo> {
  if (profile) profile = removeSupport(profile, skill, support);
  await persist();
  return recordingInfo();
}

/** "Add support" on a skill: the picker's choice (or a typed name) goes into that skill's sockets. */
export async function addSupportByName(skill: string, support: string): Promise<RecordingInfo> {
  const name = support.trim();
  if (profile && name && findSkill(profile, skill)) {
    // A name the player typed is matched to the known supports, so "efficiency ii" is saved as "Efficiency II".
    const known = supportNames().find((k) => k.toLowerCase() === name.toLowerCase());
    profile = addSupport(profile, skill, known ?? name, Date.now());
    await persist();
  }
  return recordingInfo();
}

/** The small card for a hovered gem, and what the player can do with it. */
export function peekGem(raw: string, now: number = Date.now()): GemPeek {
  return gemPeek(parseGem(raw), profile, now);
}

/** What the AI is told about a hovered gem. */
export function factsForGem(raw: string): string {
  const gem = parseGem(raw);
  const saved = profile && gem.kind === "skill" ? findSkill(profile, gem.name) : undefined;
  return gemFacts(gem, saved ? { supports: saved.supports.map((s) => s.name) } : undefined);
}

/** "Add to my skills" on the card. A skill is saved (or updated); a support goes into the named skill. */
export async function addGemFromCard(raw: string, skill?: string): Promise<{ ok: boolean; message?: string; peek: GemPeek }> {
  const gem = parseGem(raw);
  try {
    if (gem.kind === "skill") {
      profile = saveSkill(profile ?? emptyProfile(), raw, Date.now(), gem).profile;
    } else if (gem.kind === "support" && skill && profile && findSkill(profile, skill)) {
      profile = addSupport(profile, skill, gem.name, Date.now(), { raw });
    } else return { ok: false, message: "Pick a saved skill for this support.", peek: peekGem(raw) };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err), peek: peekGem(raw) };
  }
  await persist();
  return { ok: true, peek: peekGem(raw) };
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
