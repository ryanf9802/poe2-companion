import { parseGameVersion } from "../engine/version";

// Decision 0021: the release date of the player's current major patch, never a constant. Web pages older than it describe another game.
// Sources, in order: the official patch notes we already hold (their version box has the release date, and the wiki's `versions` table has
// lacked 1.0.0's), then the wiki's `versions` table.
import type { PatchNotes } from "../engine/patchnotes/notes";

export interface PatchInfo {
  /** The major patch, "1.0.0": the player's version without hotfix letter or build number. */
  version: string;
  /** YYYY-MM-DD, when a source lists the patch. */
  date?: string;
  /** Where the date came from, for the log and the eval report. */
  source?: "patch notes" | "wiki";
}

/** What the lookup needs of the wiki client. */
export interface PatchClient {
  query(params: Record<string, string>): Promise<Record<string, unknown>>;
}

/** "1.0.0.4" and "1.0.0b" are both patch "1.0.0". */
export function patchOf(gameVersion: string | undefined): string | undefined {
  const v = parseGameVersion(gameVersion);
  return v ? `${v.major}.${v.minor}.${v.patch}` : undefined;
}

/** The date out of a row of the versions table. The Cargo field comes back as "release date" with a space. */
function dateOf(row: Record<string, unknown>): string | undefined {
  const raw = row["release date"] ?? row.release_date;
  const m = typeof raw === "string" ? /^(\d{4}-\d{2}-\d{2})/.exec(raw) : null;
  return m?.[1];
}

/** The release date from the patch notes: the major patch's own entry, else the earliest hotfix of it that has a date. No request. */
export function patchFromNotes(notes: PatchNotes | undefined, gameVersion: string | undefined): PatchInfo | undefined {
  const version = patchOf(gameVersion);
  if (!version || !notes) return undefined;
  const entries = notes.versions.filter((v) => v.version === version || (v.version.startsWith(version) && /^[a-z]$/.test(v.version.slice(version.length))));
  const own = entries.find((v) => v.version === version && v.date) ?? entries.filter((v) => v.date).sort((a, b) => a.date!.localeCompare(b.date!))[0];
  return own?.date ? { version, date: own.date, source: "patch notes" } : undefined;
}

/**
 * The player's major patch and its release date: from the patch notes when they have it, else the wiki's versions table. The date is missing when
 * neither lists the patch (or the wiki can't be reached).
 */
export async function currentPatch(client: PatchClient, gameVersion: string | undefined, notes?: PatchNotes): Promise<PatchInfo | undefined> {
  const version = patchOf(gameVersion);
  if (!version) return undefined;
  const fromNotes = patchFromNotes(notes, gameVersion);
  if (fromNotes) return fromNotes;
  try {
    const body = await client.query({ action: "cargoquery", tables: "versions", fields: "version,release_date", where: `version LIKE '${version}%'`, order_by: "release_date", limit: "20" });
    const rows = ((body.cargoquery ?? []) as { title: Record<string, unknown> }[]).map((r) => r.title);
    // The release itself ("1.0.0"), else the earliest hotfix listed.
    const exact = rows.find((r) => r.version === version) ?? rows[0];
    const date = exact ? dateOf(exact) : undefined;
    return { version, ...(date ? { date, source: "wiki" as const } : {}) };
  } catch {
    return { version };
  }
}

/** Today as YYYY-MM-DD in the player's own calendar. */
export function todayOf(now: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
