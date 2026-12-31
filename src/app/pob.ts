import { readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { app, ipcMain } from "electron";
import { ageText, buildSummary, chooseBuild, decodeCode, looksLikeLink, readBuild, staleReason, type FoundBuild } from "../engine/pob";
import { gameTables } from "./gameTables";
import { log } from "./log";
import type { Platform } from "./platform";
import { downloadInstaller, findPobExe, RELEASES_PAGE, removeInstallers } from "./pobInstall";
import { errorInfo } from "./report/errorInfo";
import { paths } from "./paths";
import { PobFiles, POB_FOLDER } from "./pobFiles";
import { getProfile } from "./profile";
import { getSettings } from "./settings";

// The player's build from Path of Building, or from a code they pasted (decision 0036). Read on the hotkey press and before a
// question; on a timer only while Settings shows the Path of Building section.

/** The pasted code is kept in our own data folder; the file's time is when it was pasted. */
const codeFile = (): string => path.join(app.getPath("userData"), "pob-code.txt");

/** How often Settings looks again while the section is on screen. */
const WATCH_MS = 1500;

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
    const inUse = pobInUse();
    if (inUse !== wasInUse) onInUse((wasInUse = inUse));
  } catch (err) {
    log("pobReadFailed", err instanceof Error ? err : { error: String(err) });
  }
}

let wasInUse = false;
let onInUse: (inUse: boolean) => void = () => undefined;

let reading: Promise<void> = Promise.resolve();
/** Look again for builds. Cheap when nothing changed: only changed files are read. */
export function refreshPob(): Promise<void> {
  reading = reading.then(read, read);
  return reading;
}

const current = (): FoundBuild | undefined => chooseBuild(found, getProfile()?.character);

/** Whether a build is being sent to the model, as of the last look: the panel then stops asking for one. */
export const pobInUse = (): boolean => !!current();

/** What the model is told about the build, or nothing when there is none that fits. */
export function pobSummary(): string | undefined {
  const f = current();
  return f && buildSummary(f, (id) => gameTables()?.passiveNode(id), Date.now());
}

export interface PobStatus {
  /** PoB's program or its user folder is on this PC. */
  found: boolean;
  /** The program was found, so poe2c can start it. */
  canOpen: boolean;
  /** It is running now. Only looked at for the Settings section. */
  running: boolean;
  /** The logged character's name, to pick in PoB's list. */
  character?: string;
  /** The build in use, or none. */
  build?: { title: string; className: string; level: number; age: string; pasted: boolean; stale?: string };
  /** Why there is no build in use. */
  note: string;
  hasCode: boolean;
  install: InstallState;
}

export type InstallState =
  | { state: "idle" }
  | { state: "downloading"; percent: number }
  /** Downloaded while the player was in the game: it waits for a click, so nothing takes the game's focus. */
  | { state: "ready" }
  | { state: "opened" }
  | { state: "failed"; message: string };

const exe = (): Promise<string | undefined> =>
  findPobExe({ appData: paths.appDataDir, programData: paths.programDataDir, portable: getSettings().pobFolder, shortcutTarget: (f) => platform!.shortcutTarget(f) });

async function hasUserFolder(): Promise<boolean> {
  for (const dir of [path.join(paths.documentsDir, POB_FOLDER), ...(getSettings().pobFolder ? [path.join(getSettings().pobFolder!, "Builds")] : [])]) {
    try {
      if ((await stat(dir)).isDirectory()) return true;
    } catch {
      // Not there.
    }
  }
  return false;
}

let install: InstallState = { state: "idle" };
let installer: string | undefined;

export async function pobStatus(): Promise<PobStatus> {
  await refreshPob();
  const program = await exe();
  const hasCode = found.some((f) => f.pasted);
  const f = current();
  const c = getProfile()?.character;
  const stale = f && staleReason(f, c, Date.now());
  const none =
    found.length && c
      ? `${found.length === 1 ? "1 build found, but it doesn't match" : `${found.length} builds found, but none matches`} ${c.name} (${c.ascendancy ?? c.className} ${c.level}). Import the character again and save.`
      : "No saved build yet.";
  return {
    found: !!program || (await hasUserFolder()),
    canOpen: !!program,
    running: !!program && (await platform!.programRunning(program)),
    ...(c ? { character: c.name } : {}),
    ...(f ? { build: { title: f.pasted ? "the code you pasted" : f.name, className: f.build.ascendancy || f.build.className, level: f.build.level, age: ageText(f.savedAt, Date.now()), pasted: f.pasted, ...(stale ? { stale } : {}) } } : {}),
    note: f ? "" : none,
    hasCode,
    install,
  };
}

let platform: Platform | undefined;
/** While the Path of Building section is on screen. */
let watching: NodeJS.Timeout | undefined;
/** The player went from the section to PoB or its installer: the panel stays, so the steps stay in view. */
let pinned = false;
let send: (status: PobStatus) => void = () => undefined;
const push = (): void => void pobStatus().then(send);

export const pobPinned = (): boolean => pinned;
/** The panel closed or was opened again: stop watching. */
export function stopPobWatch(): void {
  clearInterval(watching);
  watching = undefined;
  pinned = false;
}

async function runInstaller(): Promise<void> {
  if (!installer) return;
  pinned = true;
  const problem = await platform!.openPath(installer);
  install = problem ? fallBack(problem) : { state: "opened" };
}

/** Anything wrong with the download: PoB's releases page opens instead. */
function fallBack(why: string): InstallState {
  log("pobInstallFailed", { error: why });
  platform!.openInBrowser(RELEASES_PAGE);
  return { state: "failed", message: "Couldn't download it, so its download page is open in your browser." };
}

async function installPob(): Promise<void> {
  if (install.state === "downloading") return;
  install = { state: "downloading", percent: 0 };
  push();
  try {
    let shown = 0;
    installer = await downloadInstaller({
      fetch: platform!.fetch,
      tempDir: paths.tempDir,
      onUnmarked: (err) => log("pobInstallerUnmarked", errorInfo(err)),
      onProgress: (percent) => {
        install = { state: "downloading", percent };
        if (percent > shown) {
          shown = percent;
          push();
        }
      },
    });
    install = { state: "ready" };
    if (!platform!.gameIsForeground()) await runInstaller();
  } catch (err) {
    install = fallBack(err instanceof Error ? err.message : String(err));
  }
  push();
}

export function registerPob(on: Platform, toPanel: (status: PobStatus) => void, inUseChanged: (inUse: boolean) => void): void {
  platform = on;
  send = toPanel;
  onInUse = inUseChanged;
  // A first look, so the question box knows from the start.
  void refreshPob();
  // An installer fetched in an earlier run has done its job.
  void removeInstallers(paths.tempDir);
  ipcMain.handle("pob:status", () => pobStatus());
  ipcMain.on("pob:watch", (_e, yes: unknown) => {
    if (yes !== true) return stopPobWatch();
    watching ??= setInterval(push, WATCH_MS);
  });
  ipcMain.on("pob:install", () => void installPob());
  ipcMain.on("pob:runInstaller", () => void runInstaller().then(push));
  ipcMain.on("pob:open", () => {
    void exe().then(async (program) => {
      if (!program) return;
      pinned = true;
      const problem = await on.openPath(program);
      if (problem) log("pobOpenFailed", { error: problem });
    });
  });
  ipcMain.handle("pob:code", async (_e, text: unknown) => {
    try {
      const problem = typeof text === "string" && text.trim() ? await savePobCode(text) : (await removePobCode(), undefined);
      return { ...(problem ? { problem } : {}), ...(await pobStatus()) };
    } catch (err) {
      log("pobCodeFailed", errorInfo(err));
      return { problem: "Couldn't save the code.", ...(await pobStatus()) };
    }
  });
}

/** Keep a pasted code. Returns why it wasn't kept, or nothing when it was. */
async function savePobCode(text: string): Promise<string | undefined> {
  if (looksLikeLink(text)) return "poe2c doesn't open links. Paste the code itself.";
  const code = text.replace(/\s+/g, "");
  const xml = decodeCode(code);
  if (!xml || !readBuild(xml)) return "That isn't a Path of Building (PoE2) code.";
  await writeFile(codeFile(), code);
  return undefined;
}

async function removePobCode(): Promise<void> {
  await rm(codeFile(), { force: true });
}
