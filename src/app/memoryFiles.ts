// The memory file on disk (decision 0028): reading it, replacing it without ever losing the old one, and the one-time move of the
// old build text out of the profile. No Electron here, so tests can run it on a temp folder.
import { copyFile, readFile, rename, stat, writeFile } from "node:fs/promises";
import { emptyMemory, importBuildText, parseMemory, serializeMemory, setCharacter, type MemoryFile } from "../engine/memory";

export const MEMORY_FILE = "memory.json";

/** What the file turned out to be. "newer" and "unreadable" files are never touched: memory is off for the session and the screen says so. */
export type Loaded =
  | { state: "ok"; file: MemoryFile; dropped: number; imported: boolean }
  | { state: "newer" | "unreadable"; version?: number };

/** The old build lines of a profile.json (current character, parked ones, or none yet), with the profile file's own date. Never throws. */
export function profileBuilds(text: string): Array<{ text: string; name?: string; className?: string; level?: number }> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  if (!data || typeof data !== "object") return [];
  const d = data as { build?: unknown; character?: { name?: unknown; className?: unknown; level?: unknown }; parked?: Record<string, { character?: { name?: unknown; className?: unknown; level?: unknown }; build?: unknown }> };
  type Who = { name?: string; className?: string; level?: number };
  const who = (c: { name?: unknown; className?: unknown; level?: unknown } | undefined): Who =>
    c && typeof c.name === "string" && c.name ? { name: c.name, className: typeof c.className === "string" ? c.className : "", ...(typeof c.level === "number" ? { level: c.level } : {}) } : {};
  const out: ReturnType<typeof profileBuilds> = [];
  if (typeof d.build === "string" && d.build.trim()) out.push({ text: d.build, ...who(d.character) });
  for (const [name, p] of Object.entries(d.parked ?? {})) {
    if (p && typeof p.build === "string" && p.build.trim()) out.push({ text: p.build, ...(who(p.character).name ? who(p.character) : { name }) });
  }
  return out;
}

/** The first run: the profile's build text, current and parked characters, becomes the Build "archetype" of each, dated by the profile file. */
export function importProfile(text: string, modified: number): MemoryFile {
  let file = emptyMemory();
  for (const b of profileBuilds(text)) {
    if (b.name) file = setCharacter(file, { name: b.name, className: b.className ?? "", ...(b.level !== undefined ? { level: b.level } : {}) });
    file = importBuildText(file, b.text, modified, b.name, b.level);
  }
  return file;
}

/**
 * Read the memory file. A missing file is the first run: the profile's build text moves in, once, and the new file is written. A file that
 * is newer than this app or can't be read is left exactly as it is.
 */
export async function loadMemoryFile(file: string, profileFile: string): Promise<Loaded> {
  let text: string | undefined;
  try {
    text = await readFile(file, "utf8");
  } catch {
    text = undefined;
  }
  if (text === undefined) {
    let memory = emptyMemory();
    let imported = false;
    try {
      const [profile, info] = await Promise.all([readFile(profileFile, "utf8"), stat(profileFile)]);
      memory = importProfile(profile, Math.round(info.mtimeMs));
      imported = Object.keys(memory.characters).length > 0 || Object.keys(memory.unassigned).length > 0;
    } catch {
      // No profile: nothing to move.
    }
    // The file is only made when something moved in; an empty memory is written with the first save.
    // A failed write isn't fatal: nothing is lost (the profile is kept as profile.v5.json before it is rewritten) and the next start moves it in again.
    if (imported) await saveMemoryFile(file, memory).catch(() => undefined);
    return { state: "ok", file: memory, dropped: 0, imported };
  }
  const result = parseMemory(text);
  if (!result.ok) return { state: result.reason, ...(result.version !== undefined ? { version: result.version } : {}) };
  return { state: "ok", file: result.file, dropped: result.dropped, imported: false };
}

/** Replace the file without a half-written moment: write beside it, keep the previous one as .bak, then rename. */
export async function saveMemoryFile(file: string, memory: MemoryFile): Promise<void> {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, serializeMemory(memory));
  await copyFile(file, `${file}.bak`).catch(() => undefined);
  await rename(tmp, file);
}
