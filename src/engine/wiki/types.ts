/** One readable chunk of a wiki page: the unit the search ranks and the model is shown. */
export interface WikiSection {
  /** Heading path, e.g. "Mechanics > Formula". "Summary" for the infobox, "" for the lead paragraph. */
  heading: string;
  text: string;
}

export interface WikiPage {
  title: string;
  url: string;
  /** Timestamp of the wiki revision this text came from (ISO 8601). Used for incremental updates. */
  revisionTimestamp: string;
  license: string;
  attribution: string;
  sections: WikiSection[];
}

/** The on-disk index (data/wiki-index.json). Plain JSON: the search structures are rebuilt at load. */
export interface WikiIndexFile {
  schema: 1;
  builtAt: string;
  source: string;
  /** Newest "Version X.Y.Z" page on the wiki when this was built, i.e. roughly the game patch the text reflects. */
  latestVersion?: string;
  license: { name: string; url: string };
  pages: WikiPage[];
}

export const WIKI_BASE = "https://www.poe2wiki.net";
export const WIKI_LICENSE = { name: "CC BY-NC-SA 3.0", url: "https://creativecommons.org/licenses/by-nc-sa/3.0/" };

export function pageUrl(title: string): string {
  return `${WIKI_BASE}/wiki/${encodeURIComponent(title.replace(/ /g, "_")).replace(/%2F/g, "/").replace(/%3A/g, ":").replace(/%2C/g, ",").replace(/%27/g, "'")}`;
}

export function attributionFor(title: string): string {
  return `poe2wiki.net, "${title}", ${WIKI_LICENSE.name}`;
}
