import { app } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export interface Settings {
  /**
   * The app's one hotkey (Electron accelerator). Pick keys the game doesn't use:
   * PoE reads raw input, so the game still sees the keys of the hotkey.
   */
  hotkey: string;
  /** Show ranges, rolls and every upgrade without clicking. */
  showDetails: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  hotkey: "Alt+`",
  showDetails: false,
};

const file = (): string => path.join(app.getPath("userData"), "settings.json");

let current: Settings = { ...DEFAULT_SETTINGS };

export async function loadSettings(): Promise<Settings> {
  try {
    const saved = JSON.parse(await readFile(file(), "utf8")) as Partial<Settings>;
    current = { ...DEFAULT_SETTINGS, ...saved };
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
