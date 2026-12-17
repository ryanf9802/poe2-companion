import { app, screen } from "electron";
import { execSync } from "node:child_process";
import { mkdir, readdir, readFile, statfs, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { COST_FILE } from "../../answer/costLog";
import { listThreads } from "../historyStore";
import { listPriceChecks } from "../priceStore";
import { hasCredentials, keyBlobs, knownSecrets } from "../keys";
import { logDir } from "../log";
import { findLogPath, getBuild } from "../profile";
import { getSettings } from "../settings";
import { buildReport, settingsForReport, type ReportAbout, type ReportInput } from "./collect";
import { makeRedactor, userNamesFrom } from "./redact";

// The Electron side of the problem report: reads what the app keeps, asks collect.ts to build and cut the zip, and saves it.
// No file that stores keys is ever read into the report (see keyBlobs: those bytes are only used to remove them from text).

/** More files for the report, as one line each. Name in the zip, and where it lives. Memory (#87) goes here. */
const EXTRA_FILES: { name: string; file: () => string }[] = [
  // { name: "memory.json", file: () => path.join(app.getPath("userData"), "memory.json") },
];

const readText = (file: string): Promise<string | undefined> => readFile(file, "utf8").catch(() => undefined);

/** The short (8.3) name of a folder, which can show the user name in a form the long path doesn't. Windows only; undefined if it has none. */
function shortPath(dir: string): string | undefined {
  try {
    if (process.platform !== "win32" || /["%&|<>^]/.test(dir)) return undefined;
    const out = execSync(`for %I in ("${dir}") do @echo %~sI`, { encoding: "utf8", timeout: 3000, windowsHide: true }).trim();
    return out && out !== dir ? out : undefined;
  } catch {
    return undefined;
  }
}

export interface GatherContext {
  note: string;
  about?: ReportAbout;
  data: ReportInput["data"];
  game: { version?: string; window?: { title: string; width: number; height: number; mode: string } };
}

/** Everything that goes in, redaction included. Writes nothing. */
export async function makeReport(ctx: GatherContext): Promise<{ zip: Buffer; name: string; files: string[]; notes: string[] }> {
  const now = new Date();
  const dir = logDir();
  const logNames = (await readdir(dir).catch(() => [] as string[])).filter((n) => /^poe2c-\d{4}-\d{2}-\d{2}\.log$/.test(n)).sort();
  const logs = (await Promise.all(logNames.map(async (name) => ({ name, text: (await readText(path.join(dir, name))) ?? "" })))).filter((l) => l.text);
  const userData = app.getPath("userData");
  const free = await statfs(userData).then((s) => Math.round((s.bavail * s.bsize) / 1048576)).catch(() => undefined);
  const extra: { name: string; text: string }[] = [];
  for (const f of EXTRA_FILES) {
    const text = await readText(f.file());
    if (text) extra.push({ name: f.name, text });
  }
  const settings = getSettings();
  const input: ReportInput = {
    now,
    note: ctx.note,
    about: ctx.about,
    app: { version: app.getVersion(), packaged: app.isPackaged, electron: process.versions.electron, uptimeSeconds: process.uptime() },
    system: {
      osVersion: os.version(),
      osRelease: os.release(),
      arch: os.arch(),
      displays: screen.getAllDisplays().map((d) => ({ width: d.size.width, height: d.size.height, scale: d.scaleFactor })),
      diskFreeMb: free,
      memoryMb: Math.round(os.totalmem() / 1048576),
      locale: app.getLocale(),
    },
    game: { clientLogFound: !!(await findLogPath().catch(() => undefined)), version: ctx.game.version, window: ctx.game.window },
    data: ctx.data,
    settings: settingsForReport({ ...settings }),
    build: getBuild(),
    keys: { anthropic: hasCredentials("anthropic"), openai: hasCredentials("openai") },
    logs,
    threads: listThreads(),
    priceChecks: listPriceChecks(),
    costs: await readText(path.join(userData, COST_FILE)),
    extra,
  };
  const home = os.homedir();
  const homes = [home, app.getPath("home"), process.env.USERPROFILE, shortPath(home)].filter((p): p is string => !!p);
  const pathHints = [home, os.tmpdir(), process.env.TEMP, process.env.TMP, process.env.USERPROFILE, process.env.APPDATA, process.env.LOCALAPPDATA, ...homes];
  const redact = makeRedactor({
    secrets: knownSecrets(),
    blobs: await keyBlobs(),
    userNames: userNamesFrom(os.userInfo().username, pathHints),
    homes,
  });
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  const built = buildReport(input, redact);
  return { ...built, name: `poe2c-report-${stamp}.zip` };
}

/** Save to the first folder that works: Downloads, then the Desktop, then the app's own folder. */
export async function saveReport(zip: Buffer, name: string, folders: readonly { label: string; dir: string }[]): Promise<{ file: string; where: string } | undefined> {
  for (const f of folders) {
    try {
      await mkdir(f.dir, { recursive: true });
      const file = path.join(f.dir, name);
      await writeFile(file, zip);
      return { file, where: f.label };
    } catch {
      /* try the next folder */
    }
  }
  return undefined;
}
