import { app } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_MODEL_ID, resolveModel } from "../answer/models";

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
  /** The player has spoken a question that was written down: from then on the microphone opens as the hotkey goes down (decision 0034). Absent until then. */
  voiceUsed?: boolean;
  /** Let the model search the web for meta questions (decision 0021). Searches are billed to the player's own key. */
  webSearch: boolean;
  /** Searches allowed per question. No setting in the panel: edit settings.json. Unset means the default in models.json. */
  webSearchMaxUses?: number;
  /**
   * Experimental, off by default (decision 0027): estimate gear prices from the trade site's search endpoints, which GGG doesn't
   * document and whose terms of use don't allow. Read at every request, so changing it needs no restart.
   */
  tradeLookups: boolean;
  /** A portable Path of Building's folder, read besides the one in Documents (decision 0036). Unset for an installed one. */
  pobFolder?: string;
  /** The build the player chose in Settings: its file, or "pasted". Unset for automatic (decision 0036). */
  pobBuild?: string;
  /** The model that answers: an id from src/answer/models.json. */
  model: string;
  /** A service compatible with OpenAI's API (OpenRouter, Ollama...), for OpenAI models. No setting in the panel: edit settings.json. */
  openaiBaseUrl?: string;
}

export const DEFAULT_SETTINGS: Settings = {
  hotkey: "`",
  showDetails: false,
  showCompanionIcon: true,
  webSearch: true,
  tradeLookups: false,
  model: DEFAULT_MODEL_ID,
};

const file = (): string => path.join(app.getPath("userData"), "settings.json");

let current: Settings = { ...DEFAULT_SETTINGS };

export async function loadSettings(): Promise<Settings> {
  try {
    const { aiOff, ...saved } = JSON.parse(await readFile(file(), "utf8")) as Partial<Settings> & { aiOff?: boolean };
    current = { ...DEFAULT_SETTINGS, ...saved };
    // "Off (no AI)" is gone (decision 0035): whoever chose it gets the default model.
    if (aiOff) current.model = DEFAULT_MODEL_ID;
    // Alt+` was the default before 0.1; move anyone still on it to the new default.
    if (current.hotkey === "Alt+`") current.hotkey = DEFAULT_SETTINGS.hotkey;
    // A model the app no longer offers.
    if (resolveModel(current.model).offered === false) current.model = DEFAULT_MODEL_ID;
    if (aiOff !== undefined) await writeFile(file(), JSON.stringify(current, null, 2)).catch(() => undefined);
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
