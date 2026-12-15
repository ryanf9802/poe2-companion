import type { WikiClient } from "../wiki/fetch";
import { compareVersions } from "../wiki/fetch";
import { WIKI_BASE, WIKI_LICENSE } from "../wiki/types";
import { parsePatchNotesPage } from "./parse";
import { versionOfTitle, type PatchNotesFile, type PatchNotesVersion } from "./types";

export interface NotesBuildStats {
  listed: number;
  fetched: number;
  reused: number;
  skipped: number;
}

/** Every "Version X.Y.Z" page title on the wiki: one request. */
export async function versionPageTitles(client: WikiClient): Promise<string[]> {
  const titles: string[] = [];
  let cont: Record<string, string> = {};
  for (let guard = 0; guard < 20; guard++) {
    const body = await client.query({ action: "query", list: "allpages", apprefix: "Version ", apnamespace: "0", aplimit: "500", ...cont });
    for (const p of ((body.query as { allpages?: { title: string }[] } | undefined)?.allpages ?? [])) if (versionOfTitle(p.title)) titles.push(p.title);
    if (!body.continue) break;
    cont = body.continue as Record<string, string>;
  }
  return titles;
}

function assemble(versions: PatchNotesVersion[], now: Date): PatchNotesFile {
  return {
    schema: 1,
    builtAt: now.toISOString(),
    source: WIKI_BASE,
    license: WIKI_LICENSE,
    versions: [...versions].sort((a, b) => compareVersions(a.version, b.version)),
  };
}

/**
 * Update the notes for these page titles: a page is downloaded only when its last-revision timestamp differs from the one held
 * (or it isn't held). Two requests for a check that finds nothing new. Held pages missing from `titles` are dropped when `dropMissing` (a full listing).
 */
export async function refreshPatchNotes(
  client: WikiClient,
  previous: PatchNotesFile | undefined,
  titles: string[],
  opts: { full?: boolean; dropMissing?: boolean; now?: () => Date; log?: (message: string) => void } = {},
): Promise<{ file: PatchNotesFile; stats: NotesBuildStats; added: string[] }> {
  const log = opts.log ?? (() => undefined);
  const held = new Map((previous?.versions ?? []).map((v) => [v.title, v]));
  const stamps = await client.revisionTimestamps(titles);
  const keep = new Map(held);
  const fetch: string[] = [];
  let reused = 0;
  for (const t of titles) {
    const have = held.get(t);
    if (have && stamps.get(t) === have.revisionTimestamp && !opts.full) reused++;
    else if (stamps.has(t)) fetch.push(t);
  }
  if (opts.dropMissing) for (const t of held.keys()) if (!titles.includes(t)) keep.delete(t);
  log(`${reused} unchanged, ${fetch.length} new or edited.`);
  const pages = await client.pageContents(fetch, (done) => log(`  downloaded ${done}/${fetch.length}`));
  let skipped = 0;
  const added: string[] = [];
  for (const p of pages) {
    const parsed = parsePatchNotesPage(p.title, p.timestamp, p.content);
    if (parsed) {
      keep.set(p.title, parsed);
      added.push(parsed.version);
    } else skipped++;
  }
  return { file: assemble([...keep.values()], opts.now?.() ?? new Date()), stats: { listed: titles.length, fetched: pages.length, reused, skipped }, added };
}

/** The whole build: every version page, incrementally. */
export async function buildPatchNotes(client: WikiClient, previous: PatchNotesFile | undefined, opts: { full?: boolean; now?: () => Date; log?: (message: string) => void } = {}) {
  const titles = await versionPageTitles(client);
  opts.log?.(`${titles.length} version pages on the wiki.`);
  return refreshPatchNotes(client, previous, titles, { ...opts, dropMissing: true });
}
