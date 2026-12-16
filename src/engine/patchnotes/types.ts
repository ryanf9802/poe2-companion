/** One group of entries under one heading path of a version's patch notes. */
export interface PatchNoteSection {
  /** Heading path without the page's own "Patch notes" root, e.g. "Skill Changes > Bow Skill Changes" or "Hotfixes > Hotfix 3". "" for text under no heading. */
  path: string;
  /** YYYY-MM-DD, only for hotfix sections, which have their own date. */
  date?: string;
  /** One change or one small group of changes each (a bullet with its sub-bullets), as plain text. */
  entries: string[];
}

/** One "Version X.Y.Z" page of the wiki: the official notes of that patch or hotfix build. */
export interface PatchNotesVersion {
  /** "1.0.0", "0.5.5h". */
  version: string;
  /** Wiki page title, "Version 1.0.0". */
  title: string;
  url: string;
  /** YYYY-MM-DD, from the page's version box. */
  date?: string;
  /** YYYY-MM-DD the notes were published, when that is not the release date (1.0.0: notes on 12-08, release on 12-11). Wiki editors update pages from publication. */
  published?: string;
  before?: string;
  after?: string;
  /** Timestamp of the wiki revision this came from. Used for incremental updates. */
  revisionTimestamp: string;
  sections: PatchNoteSection[];
}

/** The on-disk file (data/patch-notes.json): kept apart from the wiki index so the notes can't drown other results. */
export interface PatchNotesFile {
  schema: 1;
  builtAt: string;
  source: string;
  license: { name: string; url: string };
  versions: PatchNotesVersion[];
}

export const PATCH_NOTES_FILE = "patch-notes.json";

/** "Version 1.0.0b" -> "1.0.0b"; undefined for other titles. */
export function versionOfTitle(title: string): string | undefined {
  return /^Version (\d+\.\d+\.\d+[a-z]?)$/.exec(title)?.[1];
}
