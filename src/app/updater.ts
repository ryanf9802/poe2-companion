import { app } from "electron";
import { autoUpdater } from "electron-updater";
import { log } from "./log";

const RECHECK_MS = 6 * 60 * 60 * 1000;

/**
 * Update from GitHub Releases: check at startup and every few hours, download in the background
 * and install when the app next quits. Silent by design: no prompts, no notifications, and being
 * offline is not an error worth showing. Only published releases are visible, never drafts, and
 * `allowPrerelease` stays false. Does nothing outside a packaged app.
 */
export function startAutoUpdate(): void {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  // Failures are logged once below; keep the library from dumping stack traces for ordinary cases like being offline.
  autoUpdater.logger = { info: (m: unknown) => console.log(m), warn: (m: unknown) => console.log(m), error: () => {} };
  autoUpdater.on("update-downloaded", (info) => {
    console.log(`Update ${info.version} downloaded; it installs when the app quits.`);
    log("updateDownloaded", { version: info.version });
  });
  autoUpdater.on("checking-for-update", () => log("updateCheck"));
  autoUpdater.on("update-available", (info) => log("updateAvailable", { version: info.version }));
  autoUpdater.on("update-not-available", () => log("updateNone"));
  autoUpdater.on("error", (err) => log("updateError", err instanceof Error ? { error: err.message.slice(0, 300) } : { error: String(err) }));
  const check = (): void => {
    autoUpdater.checkForUpdates().catch((err: unknown) => {
      console.log("Update check skipped:", err instanceof Error ? err.message : err);
      log("updateCheckFailed", { error: err instanceof Error ? err.message.slice(0, 300) : String(err) });
    });
  };
  check();
  setInterval(check, RECHECK_MS).unref();
}

