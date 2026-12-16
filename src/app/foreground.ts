import koffi from "koffi";
import { log } from "./log";

// Windows user32 helpers: which window is active, and handing focus back to the game.
const user32 = koffi.load("user32.dll");
const GetForegroundWindow = user32.func("void * __stdcall GetForegroundWindow()");
const SetForegroundWindow = user32.func("bool __stdcall SetForegroundWindow(void *hWnd)");
const GetWindowRect = user32.func("bool __stdcall GetWindowRect(void *hWnd, _Out_ int32_t *rect)");
const GetWindowLongW = user32.func("int32_t __stdcall GetWindowLongW(void *hWnd, int index)");
const GetWindowTextW = user32.func("int __stdcall GetWindowTextW(void *hWnd, _Out_ uint16_t *lpString, int nMaxCount)");

const GAME_TITLES = new Set(["Path of Exile 2", "Path of Exile"]);

function titleOf(hwnd: unknown): string {
  if (!hwnd) return "";
  const buf = Buffer.alloc(512 * 2);
  const len = GetWindowTextW(hwnd, buf, 512) as number;
  return buf.toString("utf16le", 0, Math.max(0, len) * 2);
}

export function foregroundTitle(): string {
  return titleOf(GetForegroundWindow());
}

/** True when the game's own window is active (not a browser tab that mentions it). */
export function gameIsForeground(): boolean {
  return GAME_TITLES.has(foregroundTitle().trim());
}

let lastGameWindow: unknown;

/** Remember the game window if it's active, so focus can be handed back later. */
export function rememberGameWindow(): void {
  const hwnd = GetForegroundWindow();
  if (GAME_TITLES.has(titleOf(hwnd).trim())) lastGameWindow = hwnd;
}

/** Give focus back to the game window we took it from. */
export function focusGame(): void {
  if (lastGameWindow && !SetForegroundWindow(lastGameWindow)) log("focusGameFailed");
}

/** The remembered game window's title, size and mode, for logs and the problem report. Undefined until the game window has been seen. */
export function gameWindowInfo(): { title: string; width: number; height: number; mode: string } | undefined {
  if (!lastGameWindow) return undefined;
  const rect = new Int32Array(4);
  if (!GetWindowRect(lastGameWindow, rect)) return undefined;
  const style = GetWindowLongW(lastGameWindow, -16) >>> 0;
  // A title bar means a normal window; without one it is borderless or full screen.
  return { title: titleOf(lastGameWindow), width: rect[2]! - rect[0]!, height: rect[3]! - rect[1]!, mode: (style & 0xc00000) === 0xc00000 ? "windowed" : "borderless or fullscreen" };
}

const EnumProc = koffi.proto("bool __stdcall EnumWindowsProc(void *hWnd, intptr_t lParam)");
const EnumWindows = user32.func("bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lParam)");

/**
 * Does the game have a window at all, focused or not (minimised, behind another window, still loading)? The updater uses it:
 * an update never installs while the game runs. If the windows can't be listed, assume it runs.
 */
export function gameIsRunning(): boolean {
  let found = false;
  try {
    const cb = koffi.register((hwnd: unknown) => {
      if (GAME_TITLES.has(titleOf(hwnd).trim())) found = true;
      return !found;
    }, koffi.pointer(EnumProc));
    try {
      EnumWindows(cb, 0);
    } finally {
      koffi.unregister(cb);
    }
  } catch {
    return true;
  }
  return found;
}
