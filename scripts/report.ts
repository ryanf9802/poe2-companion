// Print a readable timeline from a problem report zip: npm run report -- <file.zip>
// The zip is treated as untrusted: it is read into memory with size limits and never extracted to disk or run.
import { readFileSync, statSync } from "node:fs";
import { renderTimeline } from "../src/app/report/timeline";
import { readZip } from "../src/app/report/zip";

const file = process.argv[2];
if (!file) {
  console.error("Usage: npm run report -- <report.zip>");
  process.exit(2);
}
const MAX_FILE = 64 * 1024 * 1024;
try {
  if (statSync(file).size > MAX_FILE) throw new Error("That file is larger than 64 MB, which a report never is.");
  console.log(renderTimeline(readZip(readFileSync(file))));
} catch (err) {
  console.error(`Couldn't read ${file}: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
