// Builds or updates data/wiki-index.json from poe2wiki.net (decision 0010).
// Also builds data/patch-notes.json, the official patch notes (decision 0024), kept apart from the index.
// Usage: npm run wiki            (incremental: only new or edited pages are downloaded)
//        npm run wiki -- --full  (re-download everything)
//        npm run wiki -- --notes-only  (just the patch notes: three requests when nothing changed)
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildPatchNotes } from "../src/engine/patchnotes/build";
import { PATCH_NOTES_FILE, type PatchNotesFile } from "../src/engine/patchnotes/types";
import { buildWikiIndex } from "../src/engine/wiki/build";
import { buildWikiItems, WIKI_ITEMS_FILE } from "../src/engine/wiki/items";
import { WikiClient, wikiUserAgent } from "../src/engine/wiki/fetch";
import type { WikiIndexFile } from "../src/engine/wiki/types";

async function main(): Promise<void> {
  const pkg = JSON.parse(await readFile("package.json", "utf8")) as { version: string };
  const outDir = path.resolve("data");
  const outFile = path.join(outDir, "wiki-index.json");
  const full = process.argv.includes("--full");

  const client = new WikiClient({ userAgent: wikiUserAgent(pkg.version) });
  if (process.argv.includes("--notes-only")) return notes(client, outDir, full);

  let previous: WikiIndexFile | undefined;
  try {
    previous = JSON.parse(await readFile(outFile, "utf8")) as WikiIndexFile;
    if (previous.schema !== 1) previous = undefined;
  } catch {
    previous = undefined;
  }
  console.log(previous && !full ? `Updating ${previous.pages.length} pages from ${previous.builtAt}` : "Building a new wiki index (about 5 minutes at 1 request per second)");

  const { index, stats } = await buildWikiIndex(client, previous, { full, log: (m) => console.log(m) });
  await mkdir(outDir, { recursive: true });
  const json = JSON.stringify(index);
  await writeFile(outFile, json);
  const chars = index.pages.reduce((n, p) => n + p.sections.reduce((m, s) => m + s.text.length, 0), 0);
  console.log(
    `Wrote ${outFile}: ${index.pages.length} pages, ${(json.length / 1024 / 1024).toFixed(1)} MB (${(chars / 1024 / 1024).toFixed(1)} MB of text), ` +
      `wiki version ${index.latestVersion ?? "unknown"}. ${stats.fetched} downloaded, ${stats.reused} reused, ${stats.skipped} empty or redirects skipped, ${client.requests} API requests.`,
  );
  if (!process.argv.includes("--no-notes")) await notes(client, outDir, full);
  await wikiItems(client, outDir);
}

/** The names of the items the PoE2 wiki lists, so the tables can drop the Path of Exile 1 items the game files still carry. */
async function wikiItems(client: WikiClient, outDir: string): Promise<void> {
  const built = await buildWikiItems(client);
  await writeFile(path.join(outDir, WIKI_ITEMS_FILE), JSON.stringify(built));
  console.log(`Wrote ${path.join(outDir, WIKI_ITEMS_FILE)}: ${built.items.length} items`);
}

async function notes(client: WikiClient, outDir: string, full: boolean): Promise<void> {
  await mkdir(outDir, { recursive: true });
  const file = path.join(outDir, PATCH_NOTES_FILE);
  let previous: PatchNotesFile | undefined;
  try {
    previous = JSON.parse(await readFile(file, "utf8")) as PatchNotesFile;
    if (previous.schema !== 1) previous = undefined;
  } catch {
    previous = undefined;
  }
  console.log(previous && !full ? `Updating patch notes: ${previous.versions.length} versions from ${previous.builtAt}` : "Building the patch notes");
  const started = Date.now();
  const { file: built, stats } = await buildPatchNotes(client, previous, { full, log: (m) => console.log(m) });
  const json = JSON.stringify(built);
  await writeFile(file, json);
  const entries = built.versions.reduce((n, v) => n + v.sections.reduce((m, s) => m + s.entries.length, 0), 0);
  console.log(
    `Wrote ${file}: ${built.versions.length} versions (${built.versions[0]?.version} to ${built.versions.at(-1)?.version}), ${entries} entries, ${(json.length / 1024 / 1024).toFixed(2)} MB. ` +
      `${stats.fetched} downloaded, ${stats.reused} reused, ${stats.skipped} skipped, ${((Date.now() - started) / 1000).toFixed(0)} s.`,
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
