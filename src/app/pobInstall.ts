import { createHash } from "node:crypto";
import { mkdir, mkdtemp, open, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

// Finding an installed Path of Building, and fetching its installer when the player asks (decision 0036). No Electron here.

const REPO = "PathOfBuildingCommunity/PathOfBuilding-PoE2";
export const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
export const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
export const INSTALLER_NAME = "PathOfBuildingCommunity-PoE2-Setup.exe";
/** The program itself, as the official repository's runtime folder names it. PoB for the first game has another name. */
export const POB_EXE = "Path of Building-PoE2.exe";
/** Where the installer puts it, under %APPDATA%. */
export const POB_PROGRAM_FOLDER = "Path of Building Community (PoE2)";

const isFile = async (file: string): Promise<boolean> => {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
};

export interface FindExe {
  appData: string;
  programData: string;
  /** A portable PoB's folder from Settings. */
  portable?: string;
  /** Where a Windows shortcut points, or undefined when it can't be read. */
  shortcutTarget: (file: string) => string | undefined;
}

async function shortcuts(folder: string, depth: number): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    const full = path.join(folder, e.name);
    if (e.isDirectory() && depth > 0 && /path of building/i.test(e.name)) out.push(...(await shortcuts(full, depth - 1)));
    else if (/path of building.*\.lnk$/i.test(e.name)) out.push(full);
  }
  return out;
}

/** PoB's program: the portable folder's, the installer's usual place, else where a Start menu shortcut points. */
export async function findPobExe(o: FindExe): Promise<string | undefined> {
  for (const c of [...(o.portable ? [path.join(o.portable, POB_EXE)] : []), path.join(o.appData, POB_PROGRAM_FOLDER, POB_EXE)]) if (await isFile(c)) return c;
  for (const root of [o.appData, o.programData]) {
    for (const link of await shortcuts(path.join(root, "Microsoft", "Windows", "Start Menu", "Programs"), 1)) {
      const target = o.shortcutTarget(link);
      if (target && path.basename(target).toLowerCase() === POB_EXE.toLowerCase() && (await isFile(target))) return target;
    }
  }
  return undefined;
}

/** Whether `tasklist /FO CSV /NH` output lists a program. With none running it prints a sentence instead. */
export const tasklistShows = (output: string, exe: string): boolean => output.toLowerCase().includes(`"${path.win32.basename(exe).toLowerCase()}"`);

interface Release {
  assets?: Array<{ name?: string; size?: number; digest?: string; browser_download_url?: string }>;
}

const TEMP_PREFIX = "poe2c-pob-";

/** Installers downloaded before are large: clear them away. One still running can't be removed, which is fine. */
export async function removeInstallers(tempDir: string): Promise<void> {
  try {
    for (const name of await readdir(tempDir)) if (name.startsWith(TEMP_PREFIX)) await rm(path.join(tempDir, name), { recursive: true, force: true }).catch(() => undefined);
  } catch {
    // No temp folder yet.
  }
}

/**
 * Mark a file as downloaded from the internet, as a browser does, so Windows SmartScreen and antivirus check it: an NTFS
 * alternate data stream beside its contents.
 */
export async function markFromInternet(file: string, referrer: string, url: string): Promise<void> {
  await writeFile(`${file}:Zone.Identifier`, `[ZoneTransfer]\r\nZoneId=3\r\nReferrerUrl=${referrer}\r\nHostUrl=${url}\r\n`);
}

/**
 * Download the latest release's Windows installer from the official repository, over HTTPS, and check it against the SHA-256
 * GitHub publishes for it. Throws, leaving nothing behind, when anything is off.
 */
export async function downloadInstaller(o: {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  tempDir: string;
  onProgress: (percent: number) => void;
  /** The file couldn't be marked as from the internet. It is still handed over. */
  onUnmarked?: (error: unknown) => void;
  mark?: typeof markFromInternet;
}): Promise<string> {
  const headers = { "User-Agent": "poe2c", Accept: "application/vnd.github+json" };
  const api = await o.fetch(LATEST_RELEASE_API, { headers });
  if (!api.ok) throw new Error(`GitHub answered ${api.status}`);
  const asset = ((await api.json()) as Release).assets?.find((a) => a.name === INSTALLER_NAME);
  const url = asset?.browser_download_url;
  const sha = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest ?? "")?.[1]?.toLowerCase();
  if (!url?.startsWith(`https://github.com/${REPO}/releases/download/`)) throw new Error("the release has no installer");
  if (!sha) throw new Error("the release publishes no checksum");

  const res = await o.fetch(url, { headers: { "User-Agent": "poe2c" } });
  if (!res.ok || !res.body) throw new Error(`the download answered ${res.status}`);
  if (res.url && !res.url.startsWith("https://")) throw new Error("the download left HTTPS");

  await removeInstallers(o.tempDir);
  await mkdir(o.tempDir, { recursive: true });
  const folder = await mkdtemp(path.join(o.tempDir, TEMP_PREFIX));
  const file = path.join(folder, INSTALLER_NAME);
  try {
    const hash = createHash("sha256");
    const handle = await open(file, "wx");
    let got = 0;
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        hash.update(chunk);
        await handle.writeFile(chunk);
        got += chunk.length;
        if (asset!.size) o.onProgress(Math.min(100, Math.floor((got / asset!.size) * 100)));
      }
    } finally {
      await handle.close();
    }
    if (hash.digest("hex") !== sha) throw new Error("the download doesn't match its checksum");
    await (o.mark ?? markFromInternet)(file, RELEASES_PAGE, url).catch((err: unknown) => o.onUnmarked?.(err));
    return file;
  } catch (err) {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }
}
