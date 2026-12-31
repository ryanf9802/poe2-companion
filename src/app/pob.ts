import { readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import { buildSummary, buildTitle, ageText, chooseBuild, decodeCode, looksLikeLink, readBuild, type FoundBuild } from "../engine/pob";
import { gameTables } from "./gameTables";
import { log } from "./log";
import { paths } from "./paths";
import { PobFiles, POB_FOLDER } from "./pobFiles";
import { getProfile } from "./profile";
import { getSettings } from "./settings";

// The player's build from Path of Building, or from a code they pasted (decision 0036). Read on the hotkey press and before a
// question, never on a timer.

/** The pasted code is kept in our own data folder; the file's time is when it was pasted. */
const codeFile = (): string => path.join(app.getPath("userData"), "pob-code.txt");

const files = new PobFiles();
let found: FoundBuild[] = [];

async function pasted(): Promise<FoundBuild | undefined> {
  try {
    const [text, info] = await Promise.all([readFile(codeFile(), "utf8"), stat(codeFile())]);
    const xml = decodeCode(text);
    const build = xml ? readBuild(xml) : undefined;
    return build && { name: "", pasted: true, savedAt: info.mtimeMs, build };
  } catch {
    return undefined;
  }
}

async function read(): Promise<void> {
  try {
    const portable = getSettings().pobFolder;
    const roots = [path.join(paths.documentsDir, POB_FOLDER), ...(portable ? [portable] : [])];
    const code = await pasted();
    found = [...(await files.find(roots)), ...(code ? [code] : [])];
  } catch (err) {
    log("pobReadFailed", err instanceof Error ? err : { error: String(err) });
  }
}

let reading: Promise<void> = Promise.resolve();
/** Look again for builds. Cheap when nothing changed: only changed files are read. */
export function refreshPob(): Promise<void> {
  reading = reading.then(read, read);
  return reading;
}

const current = (): FoundBuild | undefined => chooseBuild(found, getProfile()?.character);

/** What the model is told about the build, or nothing when there is none that fits. */
export function pobSummary(): string | undefined {
  const f = current();
  return f && buildSummary(f, (id) => gameTables()?.passiveNode(id), Date.now());
}

export interface PobStatus {
  /** One line for Settings: which build is used, or why none is. */
  text: string;
  hasCode: boolean;
}

export async function pobStatus(): Promise<PobStatus> {
  await refreshPob();
  const hasCode = found.some((f) => f.pasted);
  const f = current();
  const c = getProfile()?.character;
  if (f) return { hasCode, text: `Using ${buildTitle(f).replace("the player pasted", "you pasted")} (${f.build.ascendancy || f.build.className} ${f.build.level}), ${f.pasted ? "pasted" : "saved"} ${ageText(f.savedAt, Date.now())}.` };
  if (found.length && c) return { hasCode, text: `${found.length === 1 ? "1 build found, but it doesn't" : `${found.length} builds found, but none`} match${found.length === 1 ? "" : "es"} ${c.name} (${c.ascendancy ?? c.className} ${c.level}). Import the character in PoB and save it.` };
  return { hasCode, text: "No Path of Building build found." };
}

/** Keep a pasted code. Returns why it wasn't kept, or nothing when it was. */
export async function savePobCode(text: string): Promise<string | undefined> {
  if (looksLikeLink(text)) return "poe2c doesn't open links. Paste the code itself.";
  const code = text.replace(/\s+/g, "");
  const xml = decodeCode(code);
  if (!xml || !readBuild(xml)) return "That isn't a Path of Building (PoE2) code.";
  await writeFile(codeFile(), code);
  return undefined;
}

export async function removePobCode(): Promise<void> {
  await rm(codeFile(), { force: true });
}
