// What the player is told when voice input fails: short and plain. The rest of the app carries on.

import { ServerError } from "./server";

/** Getting the engine or the model failed: offline, a bad file, a full disk. */
export class DownloadError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "DownloadError";
  }
}

export function voiceMessage(err: unknown): string {
  if (err instanceof ServerError && err.missingRuntime) return "Voice needs Microsoft's Visual C++ Redistributable (x64). Install it and try again.";
  if (err instanceof DownloadError) return /ENOSPC/.test(err.message) ? "Not enough disk space for the voice files." : "Couldn't download the voice files. Check your connection and try again.";
  return "Voice input didn't work. Typing still does.";
}
