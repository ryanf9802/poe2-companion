// One live check of the experimental price estimate (decision 0027), run by hand: it makes REAL requests to the trade site.
//   npx tsx scripts/trade-try.ts <item file> [--yes]
// <item file> holds an item as the game copies it (Ctrl+Alt+C). Needs data/game-data.json (npm run data) and the wiki index.
// Without --yes it prints the searches it would make and stops. It makes at most 3 searches and 1 fetch, like the app.
import { readFile } from "node:fs/promises";
import { analyzeItem } from "../src/engine/analyze";
import { GameDataIndex } from "../src/engine/data/gamedata";
import type { GameData } from "../src/engine/data/types";
import { parseItem } from "../src/engine/item/parse";
import { priceAnswer } from "../src/engine/market";
import { applyOutcome } from "../src/engine/trade/answer";
import { TradeClient, tradeUserAgent } from "../src/engine/trade/client";
import { planSearches, StatIndex } from "../src/engine/trade/query";
import { PriceService } from "../src/engine/trade/service";
import { createLookups, loadWikiSearch } from "../src/answer/knowledge";

const [file, ...flags] = process.argv.slice(2);
if (!file) {
  console.error("usage: npx tsx scripts/trade-try.ts <item file> [--yes]");
  process.exit(2);
}
const version = (JSON.parse(await readFile("package.json", "utf8")) as { version: string }).version;
const index = new GameDataIndex(JSON.parse(await readFile("data/game-data.json", "utf8")) as GameData);
const report = analyzeItem(parseItem(await readFile(file, "utf8")), index);
const base = priceAnswer(report);
const card = base.components["market:p1"];
if (!card || card.type !== "market") {
  console.log(base.text || "This item has no price check card (currency, gem, magic or normal item).");
  process.exit(0);
}
console.log(`Item: ${card.name}  (${card.category}, game data ${card.gameVersion})`);
if (card.metrics) console.log(`Its own numbers: ${JSON.stringify(card.metrics)}`);
console.log(`User-Agent: ${tradeUserAgent(version)}\n`);

const client = new TradeClient({
  userAgent: tradeUserAgent(version),
  enabled: () => flags.includes("--yes"),
  onSearch: (query, total) => {
    console.log(`  query: ${JSON.stringify(query)}`);
    console.log(`  site total: ${total}`);
  },
  onListings: (listings) => {
    console.log(`  ${listings.length} listings fetched (cheapest first; no seller details are read or kept):`);
    const now = Date.now();
    for (const l of listings) {
      const age = l.indexed ? `${Math.max(0, Math.round((now - Date.parse(l.indexed)) / 3_600_000))} h old` : "age unknown";
      const price = l.price ? `${l.price.amount} ${l.price.currency}` : "no price";
      const nums = Object.entries(l.details?.numbers ?? {}).map(([k, v]) => `${k} ${Math.round(v)}`).join(", ");
      console.log(`    ${price.padEnd(16)} ${age.padEnd(12)} ${nums}`);
      for (const m of (l.details?.mods ?? []).slice(0, 4)) console.log(`        ${m}`);
    }
  },
  onRequest: (i) => {
    console.log(`${i.method} ${i.url} -> ${i.status ?? "no response"}`);
    for (const [k, v] of Object.entries(i.limits ?? {})) console.log(`    ${k}: ${v}`);
  },
});
const rates = createLookups(await loadWikiSearch("data"), version).rates;
const service = new PriceService({
  api: client,
  enabled: () => flags.includes("--yes"),
  league: async () => (await rates.rate("Divine Orb", "Exalted Orb")).league,
  exaltedPer: async (name) => (name === "Exalted Orb" ? 1 : (await rates.rate(name, "Exalted Orb")).rate),
});

if (!flags.includes("--yes")) {
  const plan = planSearches(card, !!card.corrupted, new StatIndex(card.rows.map((r, i) => ({ id: `explicit.stat_${i}`, text: r.text, type: "explicit" }))));
  console.log("Dry run (no requests). The searches it would make, in order (stat ids are placeholders until the site's stat list is read):");
  if (Array.isArray(plan)) plan.forEach((p, i) => console.log(`\n${i + 1}. ${p.label}\n${JSON.stringify(p.query)}`));
  else console.log(plan.reason);
  console.log("\nRun again with --yes to make the real requests (at most 3 searches and 1 fetch).");
  process.exit(0);
}

console.log(`League: ${await rates.rate("Divine Orb", "Exalted Orb").then((r) => r.league)}`);
const outcome = await service.check(card);
console.log("\nOutcome:", JSON.stringify(outcome, null, 1));
console.log("\nWhat the player sees:\n" + applyOutcome(base, card, outcome).text);
