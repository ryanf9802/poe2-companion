// What `npm run eval:app` says when a key is saved but safeStorage can't decrypt it. No Electron imports.
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { PROVIDER_NAMES } from "../answer/models";
import type { ProviderId } from "../answer/types";

/**
 * Windows gives the processes of a packaged (MSIX) app private copies of files they write under %APPDATA%.
 * A private copy of the app's `Local State` holds a different encryption key from the one the app saved its API key with.
 */
export function privateCopies(localAppData: string | undefined): string[] {
  if (!localAppData) return [];
  const packages = path.join(localAppData, "Packages");
  try {
    return readdirSync(packages)
      .map((name) => path.join(packages, name, "LocalCache", "Roaming", "poe2-companion", "Local State"))
      .filter((file) => existsSync(file));
  } catch {
    return [];
  }
}

export function undecryptableKeyMessage(provider: ProviderId, why: string, copies: string[]): string {
  const lines = [`The saved ${PROVIDER_NAMES[provider]} key couldn't be decrypted: ${why}`];
  if (copies.length) {
    lines.push("A packaged app has its own copy of the app's encryption key file, and a terminal inside that app reads the copy:", ...copies.map((c) => `  ${c}`), "Run this from your own terminal instead (docs/development.md, Evals).");
  }
  return lines.join("\n");
}
