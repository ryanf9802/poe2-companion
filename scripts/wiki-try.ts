// Scratch helper for tuning search against a real data/wiki-index.json (or the test fixture with --fixture).
import { readFileSync } from "node:fs";
import { WIKI_EVALS } from "../src/engine/testdata/wiki-evals";
import { makePage } from "../src/engine/wiki/build";
import { WikiSearch } from "../src/engine/wiki/search";
import { WIKI_LICENSE, type WikiIndexFile, type WikiPage } from "../src/engine/wiki/types";

const args = process.argv.slice(2);
let data: WikiIndexFile;
if (args[0] === "--fixture") {
  args.shift();
  const f = JSON.parse(readFileSync("src/engine/testdata/wiki-pages.json", "utf8")) as { pages: Record<string, { timestamp: string; wikitext: string }> };
  const pages = Object.entries(f.pages).map(([t, p]) => makePage(t, p.timestamp, p.wikitext)).filter((p): p is WikiPage => !!p);
  data = { schema: 1, builtAt: "", source: "", license: WIKI_LICENSE, pages };
} else data = JSON.parse(readFileSync("data/wiki-index.json", "utf8")) as WikiIndexFile;
const search = new WikiSearch(data);
const [mode, ...rest] = args;
if (mode === "titles") {
  const re = new RegExp(rest[0]!, "i");
  console.log(data.pages.filter((p) => re.test(p.title)).map((p) => p.title).join("; "));
} else if (mode === "grep") {
  const re = new RegExp(rest[0]!, "i");
  for (const p of data.pages) for (const s of p.sections) if (re.test(s.text)) console.log(`${p.title} > ${s.heading}: ${s.text.slice(Math.max(0, s.text.search(re) - 60), s.text.search(re) + 100).replace(/\n/g, " ")}`);
} else if (mode === "evals") {
  let pass = 0;
  for (const e of WIKI_EVALS) {
    const titles = search.search(e.question, { limit: 6 }).map((h) => h.title);
    const ok = (e.any ? e.any.some((t) => titles.includes(t)) : true) && (e.all ? e.all.every((t) => titles.includes(t)) : true);
    if (ok) pass++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${e.question.slice(0, 80)}\n      ${titles.join(" | ")}`);
  }
  console.log(`${pass}/${WIKI_EVALS.length}`);
} else {
  for (const q of [mode!, ...rest]) {
    console.log(`\n## ${q}`);
    for (const h of search.search(q, { limit: 12, relativeCutoff: 0 })) console.log(`${h.score.toFixed(1).padStart(6)}  ${h.title} > ${h.heading || "(lead)"}  :: ${h.snippet.slice(0, 90).replace(/\n/g, " ")}`);
  }
}
