import koffi from "koffi";

// Windows: title of the active window, via user32. Used to fire the hotkey only in game.
const user32 = koffi.load("user32.dll");
const GetForegroundWindow = user32.func("void * __stdcall GetForegroundWindow()");
const GetWindowTextW = user32.func("int __stdcall GetWindowTextW(void *hWnd, _Out_ uint16_t *lpString, int nMaxCount)");

export function foregroundTitle(): string {
  const hwnd = GetForegroundWindow();
  if (!hwnd) return "";
  const buf = Buffer.alloc(512 * 2);
  const len = GetWindowTextW(hwnd, buf, 512) as number;
  return buf.toString("utf16le", 0, Math.max(0, len) * 2);
}

const GAME_TITLES = new Set(["Path of Exile 2", "Path of Exile"]);

/** True when the game's own window is active (not a browser tab that mentions it). */
export function gameIsForeground(): boolean {
  return GAME_TITLES.has(foregroundTitle().trim());
}
