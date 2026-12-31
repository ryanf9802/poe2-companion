import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { downloadInstaller, findPobExe, INSTALLER_NAME, LATEST_RELEASE_API, POB_EXE, POB_PROGRAM_FOLDER, RELEASES_PAGE, removeInstallers, tasklistShows } from "./pobInstall";

let dir: string;
beforeEach(() => (dir = mkdtempSync(path.join(os.tmpdir(), "poe2c-inst-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (file: string): string => {
  const full = path.join(dir, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, "x");
  return full;
};

describe("finding PoB's program", () => {
  const find = (portable?: string, target?: string) => findPobExe({ appData: path.join(dir, "roaming"), programData: path.join(dir, "all"), ...(portable ? { portable } : {}), shortcutTarget: () => target });

  it("looks in the installer's place and the portable folder", async () => {
    expect(await find()).toBeUndefined();
    const installed = put(`roaming/${POB_PROGRAM_FOLDER}/${POB_EXE}`);
    expect(await find()).toBe(installed);
    const portable = put(`portable/${POB_EXE}`);
    expect(await find(path.join(dir, "portable"))).toBe(portable);
  });

  it("follows a Start menu shortcut to another folder, but only to PoE2's PoB", async () => {
    put("all/Microsoft/Windows/Start Menu/Programs/Path of Building (PoE2)/Path of Building (PoE2).lnk");
    const elsewhere = put(`games/pob/${POB_EXE}`);
    expect(await find(undefined, elsewhere)).toBe(elsewhere);
    expect(await find(undefined, put("games/pob1/Path of Building.exe"))).toBeUndefined();
    expect(await find(undefined, path.join(dir, "gone", POB_EXE))).toBeUndefined();
  });
});

describe("seeing PoB running", () => {
  it("reads tasklist's answer for the program's name", () => {
    const exe = `C:\\Users\\x\\AppData\\Roaming\\${POB_PROGRAM_FOLDER}\\${POB_EXE}`;
    expect(tasklistShows('"Path of Building-PoE2.exe","19000","Console","1","761,404 K"\r\n', exe)).toBe(true);
    expect(tasklistShows("INFO: No tasks are running which match the specified criteria.\r\n", exe)).toBe(false);
    expect(tasklistShows('"Path of Building.exe","1","Console","1","1 K"', exe)).toBe(false);
  });
});

describe("fetching PoB's installer", () => {
  const bytes = Buffer.from("installer bytes");
  const sha = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  const url = `https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases/download/v1/${INSTALLER_NAME}`;
  const asked: string[] = [];
  const fetcher = (asset: Record<string, unknown>) => async (u: string) => {
    asked.push(u);
    return u === LATEST_RELEASE_API ? new Response(JSON.stringify({ assets: [{ name: "Portable.zip" }, { name: INSTALLER_NAME, size: bytes.length, digest: sha, browser_download_url: url, ...asset }] })) : new Response(bytes);
  };
  const get = (asset: Record<string, unknown> = {}) => downloadInstaller({ fetch: fetcher(asset), tempDir: dir, onProgress: () => undefined });

  it("downloads only the installer and keeps it when its checksum matches", async () => {
    asked.length = 0;
    const file = await get();
    expect(readFileSync(file)).toEqual(bytes);
    expect(path.basename(file)).toBe(INSTALLER_NAME);
    expect(asked).toEqual([LATEST_RELEASE_API, url]);
    // The next download clears the last one away, and so does the app's clean-up.
    await get();
    expect(readdirSync(dir)).toHaveLength(1);
    await removeInstallers(dir);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("refuses a wrong or missing checksum and an address outside the official releases, leaving nothing", async () => {
    await expect(get({ digest: `sha256:${"0".repeat(64)}` })).rejects.toThrow("checksum");
    await expect(get({ digest: undefined })).rejects.toThrow("checksum");
    await expect(get({ browser_download_url: "https://example.com/setup.exe" })).rejects.toThrow("no installer");
    await expect(get({ browser_download_url: url.replace("https", "http") })).rejects.toThrow("no installer");
    expect(readdirSync(dir)).toEqual([]);
  });

  // The stream is NTFS's: elsewhere the same write makes a file with that name, which reads back alike.
  it("marks the installer as downloaded from the internet", async () => {
    const file = await get();
    expect(readFileSync(`${file}:Zone.Identifier`, "utf8")).toBe(`[ZoneTransfer]\r\nZoneId=3\r\nReferrerUrl=${RELEASES_PAGE}\r\nHostUrl=${url}\r\n`);
    expect(readFileSync(file)).toEqual(bytes);
  });

  it("still hands the installer over when it can't be marked, and says so", async () => {
    const problems: unknown[] = [];
    const file = await downloadInstaller({ fetch: fetcher({}), tempDir: dir, onProgress: () => undefined, onUnmarked: (e) => problems.push(e), mark: async () => Promise.reject(new Error("no streams here")) });
    expect(readFileSync(file)).toEqual(bytes);
    expect(problems).toEqual([new Error("no streams here")]);
  });

  it("fails when GitHub can't be reached", async () => {
    await expect(downloadInstaller({ fetch: async () => new Response("", { status: 403 }), tempDir: dir, onProgress: () => undefined })).rejects.toThrow("403");
  });
});
