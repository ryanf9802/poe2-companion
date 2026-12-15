import type { WikiClient } from "../wiki/fetch";
import { parseGameVersion } from "../version";
import { refreshPatchNotes } from "./build";
import type { PatchNotesFile } from "./types";

/** How often the app may look for notes for a version it doesn't have: the wiki is polite-use, and a page appears a few hours to days after a patch. */
export const NOTES_CHECK_INTERVAL_MS = 3 * 3_600_000;

/** "1.0.0b" -> "1.0.0b"; "1.0.0.4" (a data export) -> "1.0.0". */
export function exactVersion(gameVersion: string | undefined): string | undefined {
  const v = parseGameVersion(gameVersion);
  return v ? `${v.major}.${v.minor}.${v.patch}${v.hotfix ?? ""}` : undefined;
}

/** Whether the notes we hold lack a page for the player's exact version, so a check is worth making. */
export function lacksNotesFor(notes: PatchNotesFile, gameVersion: string | undefined): boolean {
  const exact = exactVersion(gameVersion);
  return !!exact && !notes.versions.some((v) => v.version === exact);
}

/**
 * Look for the player's version page on the wiki and add it (decision 0024). The check is two requests: the revision stamps of the
 * player's own page and of its major patch's page (hotfix notes are often appended there), then a download of what is new or edited.
 * Returns the updated file, or undefined when nothing was added. Throws when the wiki can't be reached; callers stay quiet about it.
 */
export async function checkForNotes(client: WikiClient, current: PatchNotesFile, gameVersion: string | undefined): Promise<{ file: PatchNotesFile; added: string[] } | undefined> {
  const exact = exactVersion(gameVersion);
  const v = parseGameVersion(gameVersion);
  if (!exact || !v || !lacksNotesFor(current, gameVersion)) return undefined;
  const titles = [...new Set([`Version ${exact}`, `Version ${v.major}.${v.minor}.${v.patch}`])];
  const { file, added } = await refreshPatchNotes(client, current, titles);
  return added.length ? { file, added } : undefined;
}
