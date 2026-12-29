// The player's memory (decision 0030): what they told the companion about themselves, in fixed places, in memory.json in the app's data
// folder. This is the app's one copy: the answer path, the Memory screen and the first-run move of the old build text all go through it.
import { app } from "electron";
import path from "node:path";
import { memoryText } from "../answer/context";
import {
  emptyMemory,
  forgetAll,
  forgetCharacter,
  forgetCompanion,
  forgetEntry,
  forgetSection,
  forgetUnassigned,
  memoryView,
  setCharacter,
  serializeMemory,
  type MemoryFile,
  type MemoryView,
  type Owner,
  type Section,
} from "../engine/memory";
import { log } from "./log";
import { loadMemoryFile, MEMORY_FILE, saveMemoryFile } from "./memoryFiles";
import { getProfile, onLevelUps } from "./profile";

/** Where memory is stored. Exported so the problem report (#91) can add it with one line. */
export const memoryPath = (): string => path.join(app.getPath("userData"), MEMORY_FILE);
const profilePath = (): string => path.join(app.getPath("userData"), "profile.json");

export type MemoryStatus = "ok" | "newer" | "unreadable";

let file: MemoryFile = emptyMemory();
/** "ok": memory is on. Otherwise the file is from a newer app or unreadable: it is left alone and memory is off for this session. */
let status: MemoryStatus = "ok";
/** The character the player picked in the Memory screen. It holds until the log shows a level-up for another name known to be theirs. */
let manual: string | undefined;

export async function loadMemory(): Promise<void> {
  try {
    const loaded = await loadMemoryFile(memoryPath(), profilePath());
    if (loaded.state === "ok") {
      file = loaded.file;
      status = "ok";
      log("memory", { characters: Object.keys(file.characters).length, dropped: loaded.dropped, imported: loaded.imported });
    } else {
      file = emptyMemory();
      status = loaded.state;
      log("memoryOff", { why: loaded.state, version: loaded.version ?? null });
    }
  } catch (err) {
    file = emptyMemory();
    status = "unreadable";
    log("memoryOff", err instanceof Error ? err : { error: String(err) });
  }
}

export const memoryStatus = (): MemoryStatus => status;
export const memoryOn = (): boolean => status === "ok";
export const getMemory = (): MemoryFile => file;

let saving: Promise<void> = Promise.resolve();
/** Replace the memory (and write it, one write at a time). Does nothing while memory is off. */
export function setMemory(next: MemoryFile): void {
  if (status !== "ok" || next === file) return;
  file = next;
  const write = (): Promise<void> => saveMemoryFile(memoryPath(), file).catch((err) => log("memorySaveFailed", err instanceof Error ? err : { error: String(err) }));
  saving = saving.then(write, write);
}
/** Resolves when the last write is done (the tests read the file after this). */
export const memorySettled = (): Promise<void> => saving;

export interface Playing {
  name: string;
  className: string;
  level?: number;
}

/** The character being played: the player's choice in the Memory screen, else the one the game log shows. */
export function currentCharacter(): Playing | undefined {
  const logged = getProfile()?.character;
  if (manual) {
    const same = logged?.name === manual ? logged : undefined;
    const known = file.characters[manual];
    const level = same?.level ?? known?.level;
    return { name: manual, className: same?.className ?? known?.className ?? "", ...(level !== undefined ? { level } : {}) };
  }
  return logged && { name: logged.name, className: logged.className, level: logged.level };
}

/** Make sure the current character is in memory with its level (and bring in what was learned before any character was known). */
export function syncCharacter(): void {
  const who = currentCharacter();
  if (!who || status !== "ok") return;
  const next = setCharacter(file, who);
  if (serializeMemory(next) !== serializeMemory(file)) setMemory(next);
}

/** Every name the player has been: in memory, and the ones the log took (so a name can be picked before it has any memory). */
export function knownNames(): string[] {
  const p = getProfile();
  return [...new Set([...Object.keys(file.characters), ...(p?.character ? [p.character.name] : []), ...Object.keys(p?.parked ?? {})])];
}

/** The player says who is being played, from the screen: a known name or a new one. */
export function playAs(name: string): void {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!clean) return;
  manual = clean;
  const parked = getProfile()?.parked[clean]?.character;
  const known = file.characters[clean];
  const level = known?.level ?? parked?.level;
  setMemory(setCharacter(file, { name: clean, className: known?.className || parked?.className || "", ...(level !== undefined ? { level } : {}) }));
  log("memoryPlayAs", { known: !!known });
}

/** After a read of the log: a level-up of another name that is known to be the player's ends a manual choice. */
onLevelUps((names) => {
  if (!manual) return;
  const p = getProfile();
  const mine = (n: string): boolean => n in file.characters || p?.character?.name === n || !!p?.parked[n];
  if (names.some((n) => n !== manual && mine(n))) {
    log("memoryPlayEnded", { by: "log" });
    manual = undefined;
  }
});

/** The memory block of the prompt, and the old log line when nothing is remembered. */
export function promptMemory(now: number): string | undefined {
  const who = currentCharacter();
  return memoryText(status === "ok" ? file : emptyMemory(), getProfile(), now, who);
}

export interface MemoryScreen {
  status: MemoryStatus;
  view: MemoryView;
  /** The character being played, and whether the player chose it. */
  playing?: { name: string; className: string; level?: number; chosen: boolean };
  known: string[];
}

export function memoryScreen(now: number): MemoryScreen {
  syncCharacter();
  const who = currentCharacter();
  const view = memoryView(file, { now, ...(who ? { characterName: who.name } : {}), ...(who?.level !== undefined ? { level: who.level } : {}) });
  return { status, view, ...(who ? { playing: { ...who, chosen: !!manual } } : {}), known: knownNames() };
}

export type ForgetRequest =
  | { kind: "entry"; owner: Owner; id: string }
  | { kind: "section"; owner: Owner; section: Section }
  | { kind: "character"; name: string }
  | { kind: "companion" }
  | { kind: "unassigned" }
  | { kind: "all" };

/** What the Memory screen forgets. A wipe of a character, the companion or everything is confirmed on the screen before this is called. */
export function forget(req: ForgetRequest): void {
  if (status !== "ok") return;
  switch (req.kind) {
    case "entry":
      return setMemory(forgetEntry(file, req.owner, req.id));
    case "section":
      return setMemory(forgetSection(file, req.owner, req.section));
    case "character":
      return setMemory(forgetCharacter(file, req.name));
    case "companion":
      return setMemory(forgetCompanion(file));
    case "unassigned":
      return setMemory(forgetUnassigned(file));
    case "all":
      manual = undefined;
      return setMemory(forgetAll());
  }
}


