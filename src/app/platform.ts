import { app, net, screen, shell, type BrowserWindow } from "electron";
import { copyHoveredItem } from "./capture";
import { focusGame, gameIsForeground, gameIsRunning, gameWindowInfo, rememberGameWindow } from "./foreground";
import { startHotkey, stopHotkey, watchEscape } from "./hotkey";
import type { PressHandlers } from "./press";
import { MODEL, ENGINE, ENGINE_FILES } from "./voice/pins";
import { whisperTranscriber, type Transcriber } from "./voice/transcriber";
import path from "node:path";
import { execFile } from "node:child_process";
import { tasklistShows } from "./pobInstall";
import { checkKey } from "../answer/providers";
import type { ProviderId } from "../answer/types";
import { reportClipboard } from "./report/realClipboard";

/**
 * Everything the app does to, or reads from, the player's desktop: cursor, keys, clipboard, window focus.
 * The app test (scripts/app-test) swaps in a simulated one, so it runs without touching the real desktop.
 */
export interface Platform {
  /** True in the app test: the window stays hidden, and there's no tray, updater or download. */
  simulated: boolean;
  cursor(): { x: number; y: number };
  /** The clock (epoch ms). The app test moves it to pass minutes without waiting. */
  now(): number;
  gameIsForeground(): boolean;
  /** The game has a window, focused or not. Updates never install while it does. */
  gameIsRunning(): boolean;
  rememberGameWindow(): void;
  focusGame(): void;
  focusPanel(win: BrowserWindow): void;
  panelFocused(win: BrowserWindow | undefined): boolean;
  /** Put the window on screen without taking focus. */
  present(win: BrowserWindow): void;
  /** Copy the item under the cursor. `onLate` gets it when the game answers after we stopped waiting. */
  copyItem(onLate?: (text: string) => void): Promise<string | undefined>;
  /** Start listening for the hotkey (a press only when `shouldFire`; tap and hold) and Esc. */
  startInput(shouldFire: () => boolean, hotkey: PressHandlers, onEscape: () => void): void;
  stopInput(): void;
  /** The game window's title, size and mode, once it has been seen. */
  gameWindow(): { title: string; width: number; height: number; mode: string } | undefined;
  /** Where a problem report is saved, in order: the first folder that works is used. */
  reportFolders(): { label: string; dir: string }[];
  /** Put a file on the clipboard as a file copy (what Ctrl+C on a file in Explorer does). True when it worked. */
  copyFileToClipboard(file: string): Promise<boolean>;
  /** Show the file selected in its folder. */
  showFile(file: string): void;
  /** The speech engine (decision 0034). Nothing is downloaded or started until it is first used. */
  transcriber(): Transcriber;
  /** Check an API key with the provider, at no cost. Throws when it is rejected. */
  checkKey(provider: ProviderId, key: string, baseUrl?: string): Promise<void>;
  /** Used only for Path of Building's installer, when the player asks for it (decision 0036). */
  fetch(url: string, init?: RequestInit): Promise<Response>;
  /** Start a program or installer as a double click would. Returns why it couldn't, or "". */
  openPath(file: string): Promise<string>;
  /** Whether a program with this file's name is running. */
  programRunning(file: string): Promise<boolean>;
  openInBrowser(url: string): void;
  /** Where a Windows shortcut points. */
  shortcutTarget(file: string): string | undefined;
}

export const realPlatform: Platform = {
  simulated: false,
  checkKey,
  fetch: (url, init) => net.fetch(url, init),
  openPath: (file) => shell.openPath(file),
  programRunning: (file) =>
    new Promise((resolve) => {
      const tasklist = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tasklist.exe");
      execFile(tasklist, ["/FI", `IMAGENAME eq ${path.basename(file)}`, "/NH", "/FO", "CSV"], { windowsHide: true, timeout: 3000 }, (err, stdout) => resolve(!err && tasklistShows(stdout, file)));
    }),
  openInBrowser: (url) => void shell.openExternal(url),
  shortcutTarget: (file) => {
    try {
      return shell.readShortcutLink(file).target;
    } catch {
      return undefined;
    }
  },
  cursor: () => screen.getCursorScreenPoint(),
  now: () => Date.now(),
  gameIsForeground,
  gameIsRunning,
  rememberGameWindow,
  focusGame,
  focusPanel: (win) => win.focus(),
  panelFocused: (win) => !!win?.isFocused(),
  present: (win) => win.showInactive(),
  copyItem: copyHoveredItem,
  startInput: (shouldFire, hotkey, onEscape) => {
    startHotkey(shouldFire, hotkey);
    watchEscape(onEscape);
  },
  stopInput: stopHotkey,
  gameWindow: gameWindowInfo,
  reportFolders: () => [
    { label: "Downloads", dir: app.getPath("downloads") },
    { label: "the Desktop", dir: app.getPath("desktop") },
    { label: "the app's data folder", dir: app.getPath("userData") },
  ],
  copyFileToClipboard: (file) => reportClipboard.copy(file),
  showFile: (file) => shell.showItemInFolder(file),
  transcriber: () => whisperTranscriber(path.join(app.getPath("userData"), "voice"), { engine: ENGINE, engineFiles: ENGINE_FILES, model: MODEL }),
};
