/**
 * The rules of automatic updates, with no Electron in them so they can be tested (decision 0014, amended by #94).
 * An update that is downloaded installs by itself when nobody could be disturbed, and has stayed that way for a while.
 */

/** How long the quiet state has to hold before the app restarts itself. */
export const QUIET_MS = 60_000;

export interface InstallInputs {
  /** An update is downloaded and waiting. */
  downloaded: boolean;
  /** The game has a window or a process. Being unfocused still counts as running. */
  gameRunning: boolean;
  panelOpen: boolean;
  /** A question is being answered, or an item is being copied. */
  answering: boolean;
}

/** Why the update can't be installed right now, or undefined when nothing stands in the way. */
export function installBlocker(i: InstallInputs): "none-downloaded" | "game" | "panel" | "answer" | undefined {
  if (!i.downloaded) return "none-downloaded";
  if (i.gameRunning) return "game";
  if (i.panelOpen) return "panel";
  if (i.answering) return "answer";
  return undefined;
}

/** Since when the state has been installable without a break (epoch ms), given the previous answer. Any blocker resets it. */
export function quietSince(previous: number | undefined, i: InstallInputs, now: number): number | undefined {
  if (installBlocker(i)) return undefined;
  return previous ?? now;
}

/** May the app restart itself now? Installable, and it has been for `QUIET_MS`. */
export function mayInstallNow(since: number | undefined, i: InstallInputs, now: number): boolean {
  return !installBlocker(i) && since !== undefined && now - since >= QUIET_MS;
}

/** "Updated to 0.2.1" when this run's version differs from the last one that ran. Nothing on a first install (no last version). */
export function updatedLine(last: string | undefined, current: string): string | undefined {
  const before = last?.trim();
  if (!before || before === current) return undefined;
  return `Updated to ${current}`;
}

/** What the panel and the tray show about updates. */
export interface UpdateView {
  version: string;
  status: "current" | "checking" | "downloading" | "ready" | "unknown";
  /** The version waiting to be installed. */
  ready?: string;
  /** "Updated to 0.2.1": shown once, in the first panel after an update. */
  updatedLine?: string;
}

/** Errors that just mean there is no network. They are logged quietly and never shown. */
export function isOffline(message: string): boolean {
  return /ERR_INTERNET_DISCONNECTED|ERR_NETWORK|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|ERR_TIMED_OUT/i.test(message);
}
