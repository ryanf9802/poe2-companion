import { app } from "electron";
import { copyFile, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { gemFacts } from "../engine/gem/describe";
import { parseGem } from "../engine/gem/parse";
import { enlargeAround, matchSupportName, nearCursor } from "../engine/gem/screenName";
import { parseItem } from "../engine/item/parse";
import {
  aimAt,
  applyLogEvents,
  emptyProfile,
  equippedFor,
  newRecordSession,
  gearRows,
  notMyCharacter,
  recordingSummary,
  savedAnything,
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
  skillKey,
  skillRows,
  type GemPeek,
  type SkillRow,
  slotChoices,
  type Profile,
  type RecordSession,
  type SlotId,
} from "../engine/profile";
import { grantedByWeapons, grantedSkillText, matchGrantedSkill } from "../engine/gem/granted";
import { grantedSkills } from "./gameTables";
import { LogTail } from "./logTail";
import { log } from "./log";
import { feedPlace } from "./place";
import type { Platform } from "./platform";
import type { Shot } from "./screenReader";
import { supportNames } from "./wiki";

/** What the panel needs to show about the profile for the item it is displaying. */
export interface ProfilePanelInfo {
  character?: string;
  /** Slots this item can be worn in. Empty when we don't track the item class. */
  choices: Array<{ slot: SlotId; label: string }>;
  /** What is currently recorded in those slots. */
  equipped: Array<{ slot: SlotId; label: string; name: string; ageText: string; stale: boolean; sameAsThis: boolean }>;
}

/**
 * The gear screen: every slot and what's saved in it. Showing it is a recording session (`active`); the same shape, with
 * `active` false and a `summary`, is the short summary shown when a session that saved something ends.
 */
export interface RecordingInfo {
  active: boolean;
  rows: GearRow[];
  /** The skills with their supports, in the order saved. */
  skills: SkillRow[];
  /** The skill the next supports go to while recording (its name), if one was recorded this session. */
  target?: string;
  /** A support was read but its tier or exact name is unclear: the panel shows these as buttons. */
  choose?: string[];
  /** Supports read before any skill was recorded this session: the panel asks which saved skill they are in. */
  whose?: { supports: string[]; skills: string[] };
  /** Skills the recorded weapons give that have no gem to press on, and aren't saved yet. */
  granted?: string[];
  /** Presses whose screen picture is still being read. */
  reading?: number;
  /** A warning that goes with a successful save, e.g. more supports than sockets. */
  note?: string;
  /** "Nadoros, level 59 Master at Arms", when known. */
  who?: string;
  /** The most recent save, or why the last press saved nothing. */
  lastSaved?: { label: string; name: string };
  message?: string;
  canUndo: boolean;
  /** Set when a session that saved something has just ended, e.g. "Saved 9 items". */
  summary?: string;
}

const file = (): string => path.join(app.getPath("userData"), "profile.json");

/** The log is read from its last 4 MB on startup, then only what was appended. Client.txt can be gigabytes. */
const tail = new LogTail();

let profile: Profile | undefined;
let logPath: string | undefined;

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
    const before = profile;
    profile = applyLogEvents(profile, parseLogText(read.text));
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
  tail.forget();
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
/** Supports read while no skill had been recorded yet this session, waiting for the player to say which skill. */
let homeless: string[] = [];
let reading = 0;

export function isRecording(): boolean {
  return session !== undefined;
}

export function startRecording(): void {
  session = newRecordSession();
  lastNote = undefined;
  lastWarning = undefined;
  pendingChoice = undefined;
  homeless = [];
}

function suggested(): string[] {
  const { weapon1, weapon2, offhand1, offhand2 } = profile?.gear ?? {};
  const classes = [weapon1, weapon2, offhand1, offhand2].flatMap((e) => (e ? [e.item.itemClass] : []));
  return grantedByWeapons(grantedSkills(), classes).map((g) => g.name).filter((n) => !findSkill(profile!, n) || !session?.skills.includes(skillKey(n)));
}

/** Record a skill that has no gem, from its button or its name on the screen. Its supports follow like any other skill's. */
export async function recordGrantedSkill(name: string): Promise<RecordingInfo> {
  const skill = grantedSkills().find((g) => g.name === name);
  if (!session || !skill) return recordingInfo();
  const waiting = homeless;
  homeless = [];
  let info = await applyRecorded(recordCopy(profile ?? emptyProfile(), session, grantedSkillText(skill), Date.now()));
  for (const support of waiting) info = await saveSupport(support);
  return info;
}

function recordingInfo(): RecordingInfo {
  const last = session?.last;
  return {
    active: session !== undefined,
    rows: gearRows(profile ?? emptyProfile(), session),
    skills: skillRows(profile ?? emptyProfile(), session, Date.now()),
    ...(session?.target && profile && findSkill(profile, session.target) ? { target: findSkill(profile, session.target)!.gem.gem.name } : {}),
    ...(pendingChoice ? { choose: pendingChoice } : {}),
    ...(session && homeless.length ? { whose: { supports: homeless, skills: profile?.skills.map((s) => s.gem.gem.name) ?? [] } } : {}),
    ...(session && suggested().length ? { granted: suggested() } : {}),
    ...(reading ? { reading } : {}),
    ...(lastWarning ? { note: lastWarning } : {}),
    who: whoLabel(),
    ...(last && (last.slot === undefined || session!.filled.includes(last.slot)) ? { lastSaved: { label: last.label, name: last.name } } : {}),
    ...(lastNote ? { message: lastNote } : {}),
    canUndo: !!last,
  };
}

/** The gear screen as it stands. */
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
export async function recordFromScreen(platform: Platform, shot: Shot | undefined): Promise<RecordingInfo> {
  if (!session) return recordingInfo();
  lastNote = undefined;
  const known = supportNames();
  lastWarning = undefined;
  pendingChoice = undefined;
  if (!known.length) {
    lastNote = "Nothing copied. Supports are read from the screen with the wiki index, which isn't loaded. Use Add support on a skill.";
    return recordingInfo();
  }
  const started = Date.now();
  // The tooltip is near the cursor, so that part is read first. All of the screen only if no name was there.
  let first = shot && (await platform.screenReader.read(shot, nearCursor(shot.cursor, shot.display)));
  if (shot && first && matchSupportName(first.lines, shot.cursor, known).kind === "none") first = await platform.screenReader.read(shot);
  if (!shot || !first) {
    log("screenReadUnavailable");
    lastNote = "Nothing copied, and the screen couldn't be read. Use Add support on a skill.";
    return recordingInfo();
  }
  const { cursor } = shot;
  let found = matchSupportName(first.lines, cursor, known);
  if (found.kind === "tiers" || found.kind === "ambiguous") {
    // A larger second look at that line may recover the numeral.
    const second = await platform.screenReader.read(shot, enlargeAround(found.line, first.display), 2);
    if (second) {
      const again = matchSupportName(second.lines, cursor, known);
      if (again.kind !== "none") found = again;
    }
  }
  if (found.kind === "none") {
    const skill = matchGrantedSkill(first.lines, cursor, grantedSkills());
    if (skill) {
      log("recordScreen", { ms: Date.now() - started, result: "skill", name: skill.name });
      return applyRecorded(recordCopy(profile ?? emptyProfile(), session, grantedSkillText(skill), Date.now()));
    }
  }
  log("recordScreen", { ms: Date.now() - started, result: found.kind, ...(found.kind === "match" ? { name: found.name } : found.kind === "none" ? {} : { options: found.options }) });
  if (found.kind === "none") {
    lastNote = "No item under the cursor, and no support or skill name found there.";
    return recordingInfo();
  }
  if (found.kind === "match") return saveSupport(found.name);
  lastNote = found.kind === "tiers" ? "Which tier is it? The tier number wasn't readable." : "Which one is it?";
  pendingChoice = found.options;
  return recordingInfo();
}

/** The player picked one of the offered names (or typed one into the picker) while recording. */
export async function pickRecordedSupport(name: string): Promise<RecordingInfo> {
  if (!session) return recordingInfo();
  return saveSupport(name);
}

/** Save a support to the skill being recorded. Without one, keep it and ask which skill it is in, rather than lose the press. */
async function saveSupport(name: string): Promise<RecordingInfo> {
  if (!session) return recordingInfo();
  if (!session.target && profile?.skills.length) {
    pendingChoice = undefined;
    lastNote = undefined;
    lastWarning = undefined;
    if (!homeless.includes(name)) homeless.push(name);
    return recordingInfo();
  }
  return applyRecorded(recordSupportName(profile ?? emptyProfile(), session, name, Date.now()));
}

/** The player said which skill the waiting supports are in. It takes the next ones too. */
export async function pickRecordedSkill(name: string): Promise<RecordingInfo> {
  if (!session || !profile) return recordingInfo();
  session = aimAt(session, profile, name);
  if (!session.target) return recordingInfo();
  const waiting = homeless;
  homeless = [];
  let info = recordingInfo();
  for (const support of waiting) info = await saveSupport(support);
  return info;
}

/** A press is being read (or no longer is): the panel says so at once, so the player knows it counted. */
export function noteReading(change: 1 | -1): RecordingInfo {
  reading = Math.max(0, reading + change);
  return recordingInfo();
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

/** End the session (the gear screen closed). Returns the final panel info, with a summary only if something was saved. */
export function finishRecording(): RecordingInfo {
  if (!session) return recordingInfo();
  const info = { ...recordingInfo(), active: false, canUndo: false, ...(savedAnything(session) ? { summary: recordingSummary(session) } : {}) };
  session = undefined;
  lastNote = undefined;
  lastWarning = undefined;
  pendingChoice = undefined;
  homeless = [];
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
