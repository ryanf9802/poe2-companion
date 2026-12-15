import { screen, type BrowserWindow } from "electron";
import { grabScreen, readShot, startScreenReader, stopScreenReader, type Region, type ScreenRead, type Shot } from "./screenReader";
import { copyHoveredItem } from "./capture";
import { focusGame, gameIsForeground, rememberGameWindow } from "./foreground";
import { startHotkey, stopHotkey, watchEscape } from "./hotkey";

/**
 * Everything the app does to, or reads from, the player's desktop: cursor, keys, clipboard, window focus.
 * The app test (scripts/app-test) swaps in a simulated one, so it runs without touching the real desktop.
 */
export interface Platform {
  /** True in the app test: the window stays hidden, and there's no tray, updater or download. */
  simulated: boolean;
  cursor(): { x: number; y: number };
  gameIsForeground(): boolean;
  rememberGameWindow(): void;
  focusGame(): void;
  focusPanel(win: BrowserWindow): void;
  panelFocused(win: BrowserWindow | undefined): boolean;
  /** Put the window on screen without taking focus. */
  present(win: BrowserWindow): void;
  /** Copy the item under the cursor. `onLate` gets it when the game answers after we stopped waiting. */
  copyItem(onLate?: (text: string) => void): Promise<string | undefined>;
  /**
   * Record mode only: when a press copied nothing, read the text on the display under the cursor (decision 0009).
   * `start` is called when recording begins and `stop` when it ends; `start` resolves false when text recognition isn't available.
   */
  screenReader: {
    start(): Promise<boolean>;
    stop(): void;
    /** The picture for one press. The game is free again once this is done. */
    grab(cursor: { x: number; y: number }): Promise<Shot | undefined>;
    /** The text in it, or in one part of it, enlarged `zoom` times. */
    read(shot: Shot, region?: Region, zoom?: number): Promise<ScreenRead | undefined>;
  };
  /** Start listening for the hotkey (only when `shouldFire`) and Esc. */
  startInput(shouldFire: () => boolean, onHotkey: () => void, onEscape: () => void): void;
  stopInput(): void;
}

export const realPlatform: Platform = {
  simulated: false,
  cursor: () => screen.getCursorScreenPoint(),
  gameIsForeground,
  rememberGameWindow,
  focusGame,
  focusPanel: (win) => win.focus(),
  panelFocused: (win) => !!win?.isFocused(),
  present: (win) => win.showInactive(),
  copyItem: copyHoveredItem,
  screenReader: { start: startScreenReader, stop: stopScreenReader, grab: grabScreen, read: readShot },
  startInput: (shouldFire, onHotkey, onEscape) => {
    startHotkey(shouldFire, onHotkey);
    watchEscape(onEscape);
  },
  stopInput: stopHotkey,
};
