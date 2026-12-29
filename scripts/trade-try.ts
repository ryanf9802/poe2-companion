// A check of the experimental price estimate (decision 0027), run by hand.
//   npx tsx scripts/trade-try.ts <item file> [--yes]   one item; with --yes it makes REAL requests to the trade site
//   npx tsx scripts/trade-try.ts --all                 every example in scripts/examples (a dry run: no requests at all)
//   add --stats=<file> to a dry run to match modifiers against a saved copy of the site's stat list ({"result":[{"entries":[...]}]}),
//   so the searches show the real stat ids and which modifiers the site has no stat for.
// <item file> holds an item as the game copies it (Ctrl+C or Ctrl+Alt+C). Needs data/game-data.json (npm run data).
// Without --yes it prints the searches it would make and stops. With --yes it makes at most 3 searches and 1 fetch, like the app,
// and needs the wiki index (for the exchange rates). The examples are listed with where each came from in scripts/examples/index.json.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { analyzeItem } from "../src/engine/analyze";
import { GameDataIndex } from "../src/engine/data/gamedata";
import type { GameData } from "../src/engine/data/types";
import { looksLikeGem, parseGem } from "../src/engine/gem/parse";
import { parseItem } from "../src/engine/item/parse";
import { gemPriceAnswer, priceAnswer, type InstantPrice } from "../src/engine/market";
import { applyOutcome, NOT_LISTED } from "../src/engine/trade/answer";
import { TradeClient, tradeUserAgent } from "../src/engine/trade/client";
import { planSearches, StatIndex } from "../src/engine/trade/query";
import { PriceService } from "../src/engine/trade/service";
import { createLookups, loadWikiSearch } from "../src/answer/knowledge";

const [first, ...flags] = process.argv.slice(2).filter((a) => !a.startsWith("--stats="));
const statsFile = process.argv.find((a) => a.startsWith("--stats="))?.slice("--stats=".length);
if (!first) {
  console.error("usage: npx tsx scripts/trade-try.ts <item file> [--yes]   or   npx tsx scripts/trade-try.ts --all");
  process.exit(2);
}
const all = first === "--all";
const live = flags.includes("--yes");
if (all && live) {
  console.error("--all only does the dry run. Check one item at a time with --yes.");
  process.exit(2);
}
const version = (JSON.parse(await readFile("package.json", "utf8")) as { version: string }).version;
const index = new GameDataIndex(JSON.parse(await readFile("data/game-data.json", "utf8")) as GameData);

const savedStats = statsFile
  ? new StatIndex(
      (JSON.parse(await readFile(statsFile, "utf8")) as { result: Array<{ entries: Array<{ id: string; text: string; type: string }> }> }).result.flatMap((g) => g.entries.map((e) => ({ id: e.id, text: e.text, type: e.type }))),
    )
  : undefined;

/** What the price check would show with lookups off, for an item copy. */
function answerFor(text: string): InstantPrice {
  if (looksLikeGem(text)) return gemPriceAnswer(parseGem(text), index.data.gameVersion);
  return priceAnswer(analyzeItem(parseItem(text), index));
}

/** The dry run: the searches, with placeholder stat ids (the site's own list is read only in a live run). */
function dryRun(text: string): void {
  const base = answerFor(text);
  const card = base.components["market:p1"] ?? base.fallback;
  if (!card) {
    console.log(base.text || "(no card)");
    return;
  }
  if (base.currency) console.log(`On the currency exchange: ${base.currency.name} x${base.currency.amount}. If the exchange doesn't list it, the card below is searched by name.`);
  console.log(`Item: ${card.name}  (${card.category}, game data ${card.gameVersion})`);
  console.log(`Headline: ${base.text.replace(/\n\n\[\[market:p1\]\]/, "") || "(none)"}`);
  if (card.metrics) console.log(`Its own numbers: ${JSON.stringify(card.metrics)}`);
  if (card.trade) console.log(`Trade spec: ${JSON.stringify(card.trade)}`);
  for (const r of card.rows) console.log(`  ${r.need === "must" ? "must" : "nice"}: ${r.text} >= ${r.min}${r.lowerMin !== undefined ? ` (lowered: ${r.lowerMin})` : ""}`);
  const stats = savedStats ?? new StatIndex([
    ...card.rows.map((r, i) => ({ id: `explicit.stat_${i}`, text: r.text, type: "explicit" })),
    ...(card.pseudo ? [{ id: "pseudo.total", text: `+#% ${card.pseudo.text}`, type: "pseudo" }] : []),
  ]);
  const plan = planSearches(card, !!card.corrupted, stats);
  if (Array.isArray(plan)) plan.forEach((p, i) => console.log(`\n${i + 1}. ${p.role === "opinion" ? "[second opinion, only run if the ceiling found enough and a search is left] " : ""}${p.when === "nothing" ? "[only run if nothing else was found and a search is left] " : ""}${p.label}\n${JSON.stringify(p.query)}`));
  else console.log(`No search: ${plan.reason}`);
}

if (all) {
  const list = JSON.parse(await readFile("scripts/examples/index.json", "utf8")) as Array<{ file: string; type: string; source: string }>;
  for (const e of list) {
    console.log(`\n==================== ${e.file}: ${e.type} (${e.source})`);
    dryRun(await readFile(path.join("scripts/examples", e.file), "utf8"));
  }
  process.exit(0);
}

const text = await readFile(first, "utf8");
if (!live) {
  dryRun(text);
  console.log("\nDry run: no requests were made. Run again with --yes to make the real requests (at most 3 searches and 1 fetch).");
  process.exit(0);
}

const base = answerFor(text);
console.log(`User-Agent: ${tradeUserAgent(version)}\n`);
const client = new TradeClient({
  userAgent: tradeUserAgent(version),
  enabled: () => live,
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
      console.log(`    ${price.padEnd(16)} ${age.padEnd(12)} ${l.stackSize ? `stack ${l.stackSize}  ` : ""}${nums}`);
      for (const m of (l.details?.mods ?? []).slice(0, 12)) console.log(`        ${m}`);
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
  enabled: () => live,
  league: async () => (await rates.rate("Divine Orb", "Exalted Orb")).league,
  exaltedPer: async (name) => (name === "Exalted Orb" ? 1 : (await rates.rate(name, "Exalted Orb")).rate),
});

const card = base.components["market:p1"];
if (base.currency) {
  // As the app does: the exchange's rate when it lists the item, otherwise a search by name.
  try {
    const r = await rates.rate(base.currency.name, "Exalted Orb");
    console.log(`Exchange: 1 ${base.currency.name} = ${r.rate} Exalted Orb (${r.league})`);
    process.exit(0);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.log(`Exchange: ${message}`);
    if (!NOT_LISTED.test(message) || !base.fallback) process.exit(1);
    const outcome = await service.check(base.fallback);
    console.log("\nOutcome:", JSON.stringify(outcome, null, 1));
    console.log("\nWhat the player sees:\n" + applyOutcome({ text: "", components: { "market:p1": base.fallback } }, base.fallback, outcome).text);
    process.exit(0);
  }
}
if (!card || card.type !== "market") {
  console.log(base.text || "This item has no price check card.");
  process.exit(0);
}
console.log(`League: ${await rates.rate("Divine Orb", "Exalted Orb").then((r) => r.league)}`);
const outcome = await service.check(card);
console.log("\nOutcome:", JSON.stringify(outcome, null, 1));
console.log("\nWhat the player sees:\n" + applyOutcome(base, card, outcome).text);
