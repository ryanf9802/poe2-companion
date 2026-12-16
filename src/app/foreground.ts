import koffi from "koffi";

// Windows user32 helpers: which window is active, and handing focus back to the game.
const user32 = koffi.load("user32.dll");
const GetForegroundWindow = user32.func("void * __stdcall GetForegroundWindow()");
const SetForegroundWindow = user32.func("bool __stdcall SetForegroundWindow(void *hWnd)");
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
  if (lastGameWindow) SetForegroundWindow(lastGameWindow);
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
