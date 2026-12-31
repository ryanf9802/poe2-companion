import { app, safeStorage } from "electron";
import { existsSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checkKey, forgetClients } from "../answer/providers";
import type { ProviderId } from "../answer/types";

// API keys, one per provider, stored encrypted with the OS (never in plain text). No logging in this file:
// the eval runner's Electron entry loads keys through it too.

// anthropic-key.bin is where keys have always lived, so a key saved by an earlier version keeps working.
const FILES: Record<ProviderId, string> = { anthropic: "anthropic-key.bin", openai: "openai-key.bin" };
const ENV: Record<ProviderId, string[]> = { anthropic: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"], openai: ["OPENAI_API_KEY"] };

const stored: Partial<Record<ProviderId, string>> = {};
/** Why a saved key couldn't be decrypted: the error message only. */
const failed: Partial<Record<ProviderId, string>> = {};

const keyFile = (provider: ProviderId): string => path.join(app.getPath("userData"), FILES[provider]);

/** Load the keys saved from the panel, if any. */
export async function loadStoredKeys(): Promise<void> {
  for (const provider of Object.keys(FILES) as ProviderId[]) {
    delete stored[provider];
    delete failed[provider];
    let saved: Buffer;
    try {
      saved = await readFile(keyFile(provider));
    } catch {
      continue; // no key saved
    }
    try {
      stored[provider] = safeStorage.decryptString(saved);
    } catch (err) {
      failed[provider] = err instanceof Error ? err.message : String(err);
    }
  }
}

/** Set when a key is saved but the last load couldn't decrypt it. */
export function keyLoadError(provider: ProviderId): string | undefined {
  return failed[provider];
}

/** The key to use: a saved one, else an environment variable. Undefined lets the SDK look for its own credentials. */
export function keyFor(provider: ProviderId): string | undefined {
  return stored[provider] ?? ENV[provider].map((name) => process.env[name]).find(Boolean);
}

/** Check a key with a free call, then store it encrypted. */
export async function setApiKey(provider: ProviderId, key: string, baseUrl?: string, check = checkKey): Promise<void> {
  const trimmed = key.trim();
  await check(provider, trimmed, baseUrl);
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Secure storage isn't available on this system.");
  await writeFile(keyFile(provider), safeStorage.encryptString(trimmed));
  stored[provider] = trimmed;
  delete failed[provider];
}

export async function clearApiKey(provider: ProviderId): Promise<void> {
  forgetClients();
  await unlink(keyFile(provider)).catch(() => undefined);
  delete stored[provider];
  delete failed[provider];
}

/** True when credentials exist: a saved key, an API key env var, or (Anthropic) an `ant auth login` profile. The app test ignores the machine's own profile. */
export function hasCredentials(provider: ProviderId): boolean {
  return Boolean(stored[provider] || ENV[provider].some((name) => process.env[name]) || (provider === "anthropic" && !process.env.POE2C_APP_TEST && existsSync(path.join(os.homedir(), ".config", "anthropic"))));
}

/** For the problem report's redaction only: every key value that is loaded (saved or from the environment). Never print or log these. */
export function knownSecrets(): string[] {
  return [...Object.values(stored), ...Object.values(ENV).flat().map((name) => process.env[name])].filter((v): v is string => !!v);
}

/** For the problem report's redaction only: the raw bytes of the encrypted key files, so they are removed if they ever appear in text. */
export async function keyBlobs(): Promise<Buffer[]> {
  const blobs: Buffer[] = [];
  for (const provider of Object.keys(FILES) as ProviderId[]) {
    try {
      blobs.push(await readFile(keyFile(provider)));
    } catch {
      /* no key saved */
    }
  }
  return blobs;
}
