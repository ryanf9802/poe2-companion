import { app, dialog, ipcMain, type BrowserWindow } from "electron";
import { detectedGameVersion, loadedDataVersion, TARGET_GAME_VERSIONS } from "../compat";
import { gameTables } from "../gameTables";
import { log } from "../log";
import { getPatchNotes } from "../patchNotes";
import type { Platform } from "../platform";
import { wikiVersion } from "../wiki";
import { makeReport, saveReport } from "./gather";
import type { ReportAbout } from "./collect";

// The problem report's part of the app (issue #91): the panel's Report view and the tray entry both come here.
// Nothing is uploaded. The zip is saved to Downloads, put on the clipboard as a file, and the player sends it themselves.

export interface Saved {
  ok: boolean;
  message?: string;
  /** The file's name, and the folder it went to in words ("Downloads"). */
  name?: string;
  where?: string;
  /** The file is on the clipboard: Ctrl+V pastes it. */
  copied?: boolean;
}

let last: { file: string; where: string; name: string } | undefined;
let panelBroken = false;

/** Notice when the panel page can't be relied on, so the tray entry saves the report without it. */
export function watchPanel(win: BrowserWindow): void {
  win.webContents.on("did-fail-load", () => (panelBroken = true));
  win.webContents.on("render-process-gone", () => (panelBroken = true));
  win.webContents.on("did-finish-load", () => (panelBroken = false));
}
const panelUsable = (win: BrowserWindow | undefined): win is BrowserWindow => !!win && !win.isDestroyed() && !win.webContents.isCrashed() && !panelBroken;

/** A saved question can hold many item names: it is kept whole, or the report can't find the answer it is about. */
export const QUESTION_MAX = 8000;
const clean = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.slice(0, max) : undefined);

async function save(platform: Platform, note: unknown, about: ReportAbout | undefined): Promise<Saved> {
  const started = Date.now();
  try {
    const gameWindow = platform.gameWindow();
    const report = await makeReport({
      note: clean(note, 4000) ?? "",
      about,
      data: { gameData: loadedDataVersion(), tables: gameTables()?.gameVersion, wiki: wikiVersion(), patchNotes: getPatchNotes()?.latest?.version, targets: TARGET_GAME_VERSIONS },
      game: { version: detectedGameVersion(), window: gameWindow },
    });
    const saved = await saveReport(report.zip, report.name, platform.reportFolders());
    if (!saved) {
      log("reportFailed", { error: "no folder could be written" });
      return { ok: false, message: "The report couldn't be saved: none of the folders could be written to." };
    }
    last = { ...saved, name: report.name };
    const copied = await platform.copyFileToClipboard(saved.file);
    log("report", { name: report.name, where: saved.where, bytes: report.zip.length, files: report.files, notes: report.notes, copied, ms: Date.now() - started, withNote: !!clean(note, 1), about: !!about });
    return { ok: true, name: report.name, where: saved.where, copied };
  } catch (err) {
    log("reportFailed", err instanceof Error ? err : { error: String(err) });
    return { ok: false, message: "The report couldn't be made." };
  }
}

/** The panel's report view talks to these. Paths never come from the page: Copy again and Show in folder act on the file saved last. */
export function registerReport(platform: Platform, threadId: () => string | undefined): void {
  ipcMain.handle("report:save", (_e, input: { note?: unknown; about?: { question?: unknown; error?: unknown; priceCheck?: unknown } } | undefined) => {
    const a = input?.about;
    // A price check is not in a thread: the report names it by its own id.
    const priceCheck = clean(a?.priceCheck, 60);
    const about: ReportAbout | undefined = a ? (priceCheck ? { priceCheck, question: clean(a.question, QUESTION_MAX), error: clean(a.error, 500) } : { threadId: threadId(), question: clean(a.question, QUESTION_MAX), error: clean(a.error, 500) }) : undefined;
    return save(platform, input?.note, about);
  });
  ipcMain.handle("report:copy", async () => (last ? platform.copyFileToClipboard(last.file) : false));
  ipcMain.on("report:show", () => {
    if (last) platform.showFile(last.file);
  });
}

/** The tray entry: the panel's Report view when the panel works, else a report with no note and a plain message box. */
export function reportFromTray(platform: Platform, win: BrowserWindow | undefined, openView: () => void): void {
  if (panelUsable(win)) return openView();
  log("reportWithoutPanel");
  void (async () => {
    const r = await save(platform, "", undefined);
    const text = !r.ok
      ? (r.message ?? "The report couldn't be made.")
      : r.copied
        ? `Report copied. Paste it into Discord with Ctrl+V.\n\nAlso saved in ${r.where}: ${r.name}`
        : `The report couldn't be copied, but it is saved in ${r.where}: ${r.name}`;
    const buttons = r.ok ? ["OK", "Show in folder"] : ["OK"];
    const { response } = await dialog.showMessageBox({ type: r.ok ? "info" : "error", title: app.getName(), message: text, buttons });
    if (response === 1 && last) platform.showFile(last.file);
  })();
}

