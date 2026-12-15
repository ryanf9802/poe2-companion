import { parseGameVersion } from "../engine/version";

// Decision 0021: the release date of the player's current major patch, read from the wiki's `versions` table (never a constant).
// Web pages older than it describe another game.

export interface PatchInfo {
  /** The major patch, "1.0.0": the player's version without hotfix letter or build number. */
  version: string;
  /** YYYY-MM-DD, when the wiki lists the patch. */
  date?: string;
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

/** The player's major patch and its release date. The date is missing when the wiki can't be reached or doesn't list the patch. */
export async function currentPatch(client: PatchClient, gameVersion: string | undefined): Promise<PatchInfo | undefined> {
  const version = patchOf(gameVersion);
  if (!version) return undefined;
  try {
    const body = await client.query({ action: "cargoquery", tables: "versions", fields: "version,release_date", where: `version LIKE '${version}%'`, order_by: "release_date", limit: "20" });
    const rows = ((body.cargoquery ?? []) as { title: Record<string, unknown> }[]).map((r) => r.title);
    // The release itself ("1.0.0"), else the earliest hotfix listed.
    const exact = rows.find((r) => r.version === version) ?? rows[0];
    const date = exact ? dateOf(exact) : undefined;
    return { version, ...(date ? { date } : {}) };
  } catch {
    return { version };
  }
}

/** Today as YYYY-MM-DD in the player's own calendar. */
export function todayOf(now: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
