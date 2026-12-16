import { screen, type BrowserWindow } from "electron";
import { copyHoveredItem } from "./capture";
import { focusGame, gameIsForeground, gameIsRunning, rememberGameWindow } from "./foreground";
import { startHotkey, stopHotkey, watchEscape } from "./hotkey";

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
  /** Start listening for the hotkey (only when `shouldFire`) and Esc. */
  startInput(shouldFire: () => boolean, onHotkey: () => void, onEscape: () => void): void;
  stopInput(): void;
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
  present: (win) => win.showInactive(),
  copyItem: copyHoveredItem,
  startInput: (shouldFire, onHotkey, onEscape) => {
    startHotkey(shouldFire, onHotkey);
    watchEscape(onEscape);
  },
  stopInput: stopHotkey,
};
