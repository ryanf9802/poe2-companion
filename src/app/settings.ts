import { app } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export interface Settings {
  /**
   * The app's one hotkey, e.g. "`" or "Control+F2". It only fires while the game or the panel is
   * active and never blocks the key elsewhere. The game still sees it, so pick a key it doesn't use.
   */
  hotkey: string;
  /** Show ranges, rolls and every upgrade without clicking. */
  showDetails: boolean;
  /** The round companion icon over the game that opens the panel and shows its state. */
  showCompanionIcon: boolean;
  /** Where the icon was left, relative to a display's work area (see companionIconLogic). Unset means the default spot. */
  companionIconPos?: { display: number; fx: number; fy: number };
}

export const DEFAULT_SETTINGS: Settings = {
  hotkey: "`",
  showDetails: false,
  showCompanionIcon: true,
};

const file = (): string => path.join(app.getPath("userData"), "settings.json");

let current: Settings = { ...DEFAULT_SETTINGS };

export async function loadSettings(): Promise<Settings> {
  try {
    const saved = JSON.parse(await readFile(file(), "utf8")) as Partial<Settings>;
    current = { ...DEFAULT_SETTINGS, ...saved };
    // Alt+` was the default before 0.1; move anyone still on it to the new default.
    if (current.hotkey === "Alt+`") current.hotkey = DEFAULT_SETTINGS.hotkey;
  } catch {
    current = { ...DEFAULT_SETTINGS };
  }
  return current;
}

export function getSettings(): Settings {
  return current;
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  current = { ...current, ...patch };
  await writeFile(file(), JSON.stringify(current, null, 2));
  return current;
}
