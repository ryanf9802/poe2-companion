import { copyFile, constants } from "node:fs/promises";
import path from "node:path";
import { storedVersion } from "../engine/profile";

/** The first profile version without gear and skills (decision 0009). Older files are kept once. */
const GEAR_DROPPED = 5;

/** The copy of a profile written before gear and skills were dropped (decision 0009). */
export const OLD_PROFILE_FILE = "profile.v4.json";
/** The copy of a v5 profile, which still has the build line that memory took over (decision 0030). */
export const V5_PROFILE_FILE = "profile.v5.json";

/**
 * Before the first write of a newer profile, keep the old file as it was: its gear and skills are not migrated. An existing copy is
 * never overwritten, so a later start can't replace it with something already trimmed. Resolves true when a copy was made.
 */
export async function keepOldProfile(file: string, text: string): Promise<boolean> {
  const version = storedVersion(text);
  if (version === undefined || version >= GEAR_DROPPED + 1) return false;
  try {
    await copyFile(file, path.join(path.dirname(file), version < GEAR_DROPPED ? OLD_PROFILE_FILE : V5_PROFILE_FILE), constants.COPYFILE_EXCL);
    return true;
  } catch {
    return false;
  }
}
