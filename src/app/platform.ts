import { app, screen, shell, type BrowserWindow } from "electron";
import { copyHoveredItem } from "./capture";
import { focusGame, gameIsForeground, gameIsRunning, gameWindowInfo, rememberGameWindow } from "./foreground";
import { startHotkey, stopHotkey, watchEscape } from "./hotkey";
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
  /** The document panel takes keyboard focus (a click into its filter), and whether it has it. */
  focusSide(win: BrowserWindow): void;
  sideFocused(win: BrowserWindow | undefined): boolean;
  /** Put the window on screen without taking focus. */
  present(win: BrowserWindow): void;
  /** Copy the item under the cursor. `onLate` gets it when the game answers after we stopped waiting. */
  copyItem(onLate?: (text: string) => void): Promise<string | undefined>;
  /** Start listening for the hotkey (only when `shouldFire`) and Esc. */
  startInput(shouldFire: () => boolean, onHotkey: () => void, onEscape: () => void): void;
  stopInput(): void;
  /** The game window's title, size and mode, once it has been seen. */
  gameWindow(): { title: string; width: number; height: number; mode: string } | undefined;
  /** Where a problem report is saved, in order: the first folder that works is used. */
  reportFolders(): { label: string; dir: string }[];
  /** Put a file on the clipboard as a file copy (what Ctrl+C on a file in Explorer does). True when it worked. */
  copyFileToClipboard(file: string): Promise<boolean>;
  /** Show the file selected in its folder. */
  showFile(file: string): void;
}

export const realPlatform: Platform = {
  simulated: false,
  cursor: () => screen.getCursorScreenPoint(),
  now: () => Date.now(),
  gameIsForeground,
  gameIsRunning,
  rememberGameWindow,
  focusGame,
  focusPanel: (win) => win.focus(),
  panelFocused: (win) => !!win?.isFocused(),
  focusSide: (win) => win.focus(),
  sideFocused: (win) => !!win?.isFocused(),
  present: (win) => win.showInactive(),
  copyItem: copyHoveredItem,
  startInput: (shouldFire, onHotkey, onEscape) => {
    startHotkey(shouldFire, onHotkey);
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
};
