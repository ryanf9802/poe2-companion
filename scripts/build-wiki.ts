// Builds or updates data/wiki-index.json from poe2wiki.net (decision 0010).
// Usage: npm run wiki            (incremental: only new or edited pages are downloaded)
//        npm run wiki -- --full  (re-download everything)
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildWikiIndex } from "../src/engine/wiki/build";
import { WikiClient, wikiUserAgent } from "../src/engine/wiki/fetch";
import type { WikiIndexFile } from "../src/engine/wiki/types";

async function main(): Promise<void> {
  const pkg = JSON.parse(await readFile("package.json", "utf8")) as { version: string };
  const outDir = path.resolve("data");
  const outFile = path.join(outDir, "wiki-index.json");
  const full = process.argv.includes("--full");

  let previous: WikiIndexFile | undefined;
  try {
    previous = JSON.parse(await readFile(outFile, "utf8")) as WikiIndexFile;
    if (previous.schema !== 1) previous = undefined;
  } catch {
    previous = undefined;
  }
  console.log(previous && !full ? `Updating ${previous.pages.length} pages from ${previous.builtAt}` : "Building a new wiki index (about 5 minutes at 1 request per second)");

  const client = new WikiClient({ userAgent: wikiUserAgent(pkg.version) });
  const { index, stats } = await buildWikiIndex(client, previous, { full, log: (m) => console.log(m) });
  await mkdir(outDir, { recursive: true });
  const json = JSON.stringify(index);
  await writeFile(outFile, json);
  const chars = index.pages.reduce((n, p) => n + p.sections.reduce((m, s) => m + s.text.length, 0), 0);
  console.log(
    `Wrote ${outFile}: ${index.pages.length} pages, ${(json.length / 1024 / 1024).toFixed(1)} MB (${(chars / 1024 / 1024).toFixed(1)} MB of text), ` +
      `wiki version ${index.latestVersion ?? "unknown"}. ${stats.fetched} downloaded, ${stats.reused} reused, ${stats.skipped} empty or redirects skipped, ${client.requests} API requests.`,
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
