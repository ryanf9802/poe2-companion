import { app, type MenuItemConstructorOptions } from "electron";
import { autoUpdater } from "electron-updater";
import { log } from "./log";
import { installBlocker, isOffline, mayInstallNow, quietSince, updatedLine, type UpdateView } from "./updateLogic";

const RECHECK_MS = 60 * 60 * 1000;
const TICK_MS = 15_000;
/** If the app is still here this long after asking to quit for the installer, end it: the installer can't replace a file that is in use. */
const FORCE_EXIT_MS = 15_000;

/** What the updater needs to know about the app, and do for it. All of it is main's own state. */
export interface UpdateHooks {
  panelOpen(): boolean;
  /** A question is being answered or an item copied. */
  answering(): boolean;
  /** The game has a window or process, focused or not. */
  gameRunning(): boolean;
  /** The platform's clock (the app test moves it). */
  now(): number;
  /** Right before the installer runs: save what must survive the restart. */
  beforeInstall(): Promise<void>;
}

let hooks: UpdateHooks | undefined;
let status: UpdateView["status"] = "unknown";
let readyVersion: string | undefined;
let notice: string | undefined;
let since: number | undefined;
let installing = false;
let lastProgress = -1;

/** Called once at start with the version that ran last (undefined on a first install): "Updated to X" is shown once. */
export function noteStart(lastVersion: string | undefined): void {
  notice = updatedLine(lastVersion, app.getVersion());
  if (notice) log("updated", { from: lastVersion ?? null, to: app.getVersion() });
}

/** The first panel after an update showed its line; it is not shown again. */
export function noticeSeen(): void {
  notice = undefined;
}

export function updateView(): UpdateView {
  return { version: app.getVersion(), status, ...(readyVersion ? { ready: readyVersion } : {}), ...(notice ? { updatedLine: notice } : {}) };
}

/** The tray's entry while an update waits. */
export function updateMenu(): MenuItemConstructorOptions[] {
  if (!readyVersion) return [];
  return [{ label: `Update ${readyVersion} ready · Restart now`, click: () => void installNow("tray") }];
}

/** The player asked for the restart ("Restart now"): no waiting for quiet, but the same save and the same installer. */
export async function installNow(reason: string): Promise<void> {
  if (!readyVersion || installing) return;
  installing = true;
  log("updateInstall", { version: readyVersion, reason });
  try {
    await hooks?.beforeInstall();
  } catch (err) {
    log("updateSaveFailed", err instanceof Error ? err : { error: String(err) });
  }
  // Silent, and the app starts again by itself. The quit handlers (input hook, tray) end with the process; see the force exit below.
  autoUpdater.quitAndInstall(true, true);
  setTimeout(() => {
    log("updateForceExit");
    app.exit(0);
  }, FORCE_EXIT_MS).unref();
}

/**
 * Update from GitHub Releases (decision 0014): check at startup and every hour, download in the background, and restart into the new version
 * once nobody could be disturbed (see updateLogic). Failures and being offline go to the log and nowhere else. Only published releases are
 * visible, never drafts, and `allowPrerelease` stays false. Does nothing outside a packaged app.
 */
export function startAutoUpdate(h: UpdateHooks, changed: () => void): void {
  if (!app.isPackaged) return;
  hooks = h;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = {
    info: (m: unknown) => log("updater", String(m)),
    warn: (m: unknown) => log("updater", String(m)),
    error: () => {},
  };
  const set = (next: UpdateView["status"]): void => {
    status = next;
    changed();
  };
  autoUpdater.on("checking-for-update", () => {
    log("updateCheck", { version: app.getVersion() });
    if (!readyVersion) set("checking");
  });
  autoUpdater.on("update-available", (info) => {
    lastProgress = -1;
    log("updateAvailable", { version: info.version });
    set("downloading");
  });
  autoUpdater.on("update-not-available", (info) => {
    log("updateNone", { latest: info.version });
    if (!readyVersion) set("current");
  });
  autoUpdater.on("download-progress", (p) => {
    const step = Math.floor(p.percent / 25) * 25;
    if (step !== lastProgress) {
      lastProgress = step;
      log("updateProgress", { percent: Math.round(p.percent) });
    }
  });
  autoUpdater.on("update-downloaded", (info) => {
    readyVersion = info.version;
    since = undefined;
    log("updateDownloaded", { version: info.version });
    set("ready");
    tick();
  });
  autoUpdater.on("error", (err: Error) => {
    // Offline is ordinary for a game PC. Neither case is shown to the player.
    log(isOffline(err.message) ? "updateOffline" : "updateError", { error: err.message });
    if (!readyVersion) set("unknown");
  });
  const check = (): void => {
    if (readyVersion || installing) return;
    autoUpdater.checkForUpdates().catch(() => undefined); // the "error" event above has logged it
  };
  const tick = (): void => {
    if (!readyVersion || installing || !hooks) return;
    const inputs = { downloaded: true, gameRunning: hooks.gameRunning(), panelOpen: hooks.panelOpen(), answering: hooks.answering() };
    const now = hooks.now();
    const before = since;
    since = quietSince(since, inputs, now);
    if (before === undefined && since !== undefined) log("updateQuiet", { version: readyVersion });
    else if (before !== undefined && since === undefined) log("updateWaiting", { blocker: installBlocker(inputs) ?? null });
    if (mayInstallNow(since, inputs, now)) void installNow("quiet");
  };
  check();
  setInterval(check, RECHECK_MS).unref();
  setInterval(tick, TICK_MS).unref();
}
