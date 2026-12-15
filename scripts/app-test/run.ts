// App test: runs the real app and panel in a hidden window with a simulated desktop (src/app/testPlatform.ts) and
// a throwaway profile. It never touches the mouse, keyboard, clipboard, focus or a running game, so it's safe to
// run while playing. Run: npm run test:app. Screenshots and the app's output land in app-test-out/.
//
// What it can't cover: whether PoE2 itself answers the copy keypress, real window focus, and fullscreen behaviour.
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fakeSkill, GEM_BLOODIED_BLADE, GEM_HERALD_OF_BLOOD, GEM_SUPPORT_EFFICIENCY_II, GEM_SUPPORT_ODD_CLASS } from "../../src/engine/gem/fixtures";
import { addSupport, createProfile, saveSkill, serialize, setSlot } from "../../src/engine/profile";
import { MAGIC_RING, RARE_HELM, RARE_SWORD_ADVANCED, RARE_SWORD_SIMPLE, RARE_VEST, UNIQUE_BOOTS } from "../../src/engine/item/fixtures";
import { iconChecks } from "./iconChecks";

const root = path.resolve(import.meta.dirname, "../..");
/** A constructed magic flask (scripts/examples), the item of the maintainer's first report. */
const MAGIC_FLASK = readFileSync(path.join(root, "scripts/examples/magic-flask.txt"), "utf8");
const out = path.join(root, "app-test-out");
const userData = path.join(out, "userdata");
const electron = createRequire(import.meta.url)("electron") as unknown as string;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

rmSync(out, { recursive: true, force: true });
mkdirSync(userData, { recursive: true });
writeFileSync(path.join(out, "Client.txt"), "");
const ANSWER = `**No.**

- Efficiency II **can't support skills that reserve Spirit**.
- War Banner reserves **30 Spirit**.

| Support | Works |
|---|---|
| Efficiency II | No |

*poe2wiki: Efficiency II*`;
writeFileSync(
  path.join(userData, "history.json"),
  JSON.stringify({ version: 1, threads: [{ id: "t1", created: Date.now(), updated: Date.now(), turns: [{ q: "does efficiency 2 work on war banner", a: ANSWER, at: Date.now() }] }] }),
);

const env: NodeJS.ProcessEnv = { ...process.env, POE2C_APP_TEST: "1", POE2C_USER_DATA: userData, POE2_CLIENT_LOG: path.join(out, "Client.txt") };
for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY"]) delete env[key];

let app: ChildProcess;
let output = "";
const replies = new Map<number, (m: { result?: unknown; error?: string }) => void>();

/** Start the app and wait until it's ready. Later starts keep the profile, like a player reopening it. */
async function start(): Promise<void> {
  const from = output.length;
  app = spawn(electron, [root], { env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  app.stdout!.on("data", (d: Buffer) => (output += d.toString()));
  app.stderr!.on("data", (d: Buffer) => (output += d.toString()));
  app.on("message", (m: { id: number; result?: unknown; error?: string }) => replies.get(m.id)?.(m));
  for (let i = 0; i < 200 && !output.slice(from).includes('"event":"started"'); i++) await sleep(100);
  if (!output.slice(from).includes('"event":"started"')) throw new Error("The app didn't start");
  await sleep(300);
}
async function stop(): Promise<void> {
  const gone = new Promise((r) => app.once("exit", r));
  app.kill();
  await gone;
}

let nextId = 1;
function send<T = unknown>(cmd: string, extra: { arg?: string; x?: number; y?: number } = {}): Promise<T> {
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${cmd} timed out`)), 5000);
    replies.set(id, (m) => {
      clearTimeout(timer);
      replies.delete(id);
      if (m.error) reject(new Error(m.error));
      else resolve(m.result as T);
    });
    app.send({ id, cmd, ...extra });
  });
}

interface Look {
  open: boolean;
  recording: boolean;
  active: string;
  text: string;
  contentHeight: number;
  /** Open and taking the mouse, rather than letting it through to the game. */
  clickable: boolean;
  bounds: Electron.Rectangle;
  workArea: Electron.Rectangle;
  winOpacity: number;
  rootOpen: boolean;
  rootOpacity: number;
  rootTransform: string;
  thread: { scrollHeight: number; clientHeight: number; scrollTop: number } | null;
  inputTop: number | null;
  inputBottom: number | null;
  inputFocused: boolean;
  moreHint: boolean;
  ready: string | undefined;
  /** The titles of the clickable sources under the answers, and all the source text. */
  sourceLinks: string[];
  sourceText: string;
}
const look = () => send<Look>("look");
const press = async () => {
  await send("hotkey");
  await sleep(250);
};
const click = async (selector: string) => {
  const found = await send<boolean>("click", { arg: selector });
  await sleep(150);
  return found;
};
let shots = 0;
async function shot(name: string): Promise<void> {
  const file = path.join(out, `${String(++shots).padStart(2, "0")}-${name}.png`);
  // The offscreen renderer sometimes fails a capture right after a resize; a second try works.
  for (let i = 0; i < 4; i++) {
    try {
      await send("screenshot", { arg: file });
      return;
    } catch {
      await sleep(200);
    }
  }
  throw new Error(`Couldn't capture ${name}`);
}
/** Ask through the scripted model and wait for the answer to finish. */
async function askScripted(question: string, reply: string, wait = 400): Promise<Look> {
  await send("reply", { arg: reply });
  await send("ask", { arg: question });
  await sleep(wait);
  return look();
}

/** Ctrl+N in the panel: a new thread. */
const newThread = async () => {
  await send("chord", { arg: "ctrl+n" });
  await sleep(250);
};
/** Nothing left to come back to: open the box, start a new thread, close it. Steps that need an empty box begin with this. */
const startFresh = async () => {
  await send("hover", { x: 300, y: 800 });
  await press();
  await newThread();
  await send("clickGame");
  await sleep(300);
};

let failed = 0;
let total = 0;
function check(name: string, ok: boolean, seen?: unknown): void {
  total++;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || seen === undefined ? "" : `\n      saw: ${JSON.stringify(seen).slice(0, 400)}`}`);
}
/** Open and shown, or closed and invisible: never stuck half way. */
const settled = (l: Look, open: boolean): boolean => (open ? l.open && l.rootOpen && l.rootOpacity === 1 && l.winOpacity === 1 : !l.open && !l.rootOpen && l.rootOpacity === 0 && l.winOpacity === 0);

const COMPARE_ANSWER = `**Yes: more DPS.**

[[compare:hovered,weapon1]]

[[item:hovered]]

[[item:ring9]]

[[chart:hovered]]

- The **physical roll** is the gain.

Sources: Game data; Efficiency II`;
const lines = (n: number) => Array.from({ length: n }, (_, i) => `- Point number ${i + 1} about how glory works in the game`).join("\n");

const MARKET_HELM = `Item Class: Helmets
Rarity: Rare
Doom Crown
Gallant Helm
--------
Armour: 169
Evasion Rating: 153
--------
Requires: Level 61, 62 Str, 62 Dex
--------
Item Level: 62
--------
+78 to maximum Life
+22% to Fire Resistance
+9% to Cold Resistance`;
const MARKET_STATS = `"stats":["life","fire resistance","cold resistance","lightning resistance","movement speed"]`;
const marketReply = (call: string, line = "**Search armour/evasion helmets, level 64 or lower.**"): string => `@market ${call}\n${line}\n\n[[market:m1]]\n\nLife and resistances first.`;

/** The Market card (decision 0025): what it shows, and that the panel stays up while the player uses the in-game Market. */
async function marketChecks(): Promise<void> {
  console.log("\nMarket filters");
  const profileFile = path.join(userData, "profile.json");
  const keep = readFileSync(profileFile, "utf8");
  await stop();
  writeFileSync(profileFile, serialize(setSlot(createProfile("Brannoch", "Duelist", 64), "helmet", MARKET_HELM, Date.now())));
  await start();
  await send("ai", { arg: "on" });
  await send("hover", { x: 300, y: 800 });
  await press();
  let l = await askScripted("I need a new helmet", marketReply(`{"slot":"helmet",${MARKET_STATS},"budget_amount":2,"budget_currency":"Divine Orb"}`), 600);
  check("the card shows the category, level, base type and max price", /Helmet/.test(l.text) && /Level \u2264 64/.test(l.text) && /armour\/evasion/.test(l.text) && /Max price 2 Divine Orb/.test(l.text), l.text.slice(0, 400));
  check("it lists stat rows with a minimum, and the player's own value", /\+# to maximum Life/.test(l.text) && /\u2265 \d+/.test(l.text) && /yours: 78/.test(l.text) && /yours: 22/.test(l.text), l.text.slice(0, 700));
  check("a stat that can't roll on a helmet isn't a row, and the marker is gone", !/Movement/.test(l.text) && !l.text.includes("[["), l.text);
  check("it says what to loosen first", /Too many results\? Add:[\s\S]*No results\? Lower /.test(l.text), l.text);
  check("there is a Copy button per row", (await send<number>("count", { arg: ".mcopy" })) >= 4);
  await shot("market-card");
  const copied = await send<string>("copiedText");
  check("nothing was copied by showing it", copied === undefined || copied === null);

  await send("clickGame");
  await sleep(400);
  await send("hover", { x: 1500, y: 900 });
  await sleep(700);
  l = await look();
  check("the panel stays up when the game takes focus and the cursor moves away", settled(l, true) && l.active === "game", l);
  check("the panel still takes clicks", l.clickable, l);
  await click(".mcopy");
  await sleep(200);
  l = await look();
  const text = await send<string | undefined>("copiedText");
  check("Copy puts the stat text on the clipboard", text === "+# to maximum Life", text);
  check("and gives focus back to the game, with the card still up", l.active === "game" && settled(l, true), l);
  check("the card says the minimum came from the tiers", /T\d+ of \d+/.test(l.text), l.text.slice(0, 500));

  console.log("\nMarket filters: closing and capturing");
  await send("hover", { x: 400, y: 400, arg: RARE_SWORD_ADVANCED });
  await press();
  l = await look();
  check("the hotkey over an item still captures it, and the card stays on screen with it as the chip", l.open && l.active === "panel" && /Morbid Saw/.test(l.text) && /Level \u2264 64/.test(l.text) && /\+# to maximum Life/.test(l.text), l.text.slice(0, 400));
  await send("clickGame");
  await sleep(300);
  check("the card is still the answer on screen, so clicking the game doesn't close it", settled(await look(), true), await look());
  await click("#qNew");
  await sleep(150);
  await send("clickGame");
  await sleep(300);
  check("and with no card up (a new thread), clicking the game closes it again", settled(await look(), false), await look());

  await send("hover", { x: 300, y: 800 });
  await press();
  await askScripted("I need a new helmet", marketReply(`{"slot":"helmet"}`), 500);
  await send("clickGame");
  await sleep(300);
  await press();
  l = await look();
  check("the hotkey over nothing closes the card", settled(l, false) && l.active === "game", l);
  await press();
  l = await look();
  check("and the next press brings the card back", l.open && l.active === "panel" && /Level \u2264 64/.test(l.text) && /\+# to maximum Life/.test(l.text), l.text.slice(0, 300));
  await send("clickGame");
  await sleep(300);
  check("with the panel staying up for the Market again", settled(await look(), true), await look());
  await askScripted("I need a new helmet", marketReply(`{"slot":"helmet"}`), 500);
  await send("clickGame");
  await sleep(300);
  await send("escape");
  await sleep(300);
  check("Esc in the game closes the card", settled(await look(), false), await look());
  await press();
  await askScripted("I need a new helmet", marketReply(`{"slot":"helmet"}`), 500);
  await send("escape");
  await sleep(300);
  check("Esc in the panel closes it", settled(await look(), false), await look());
  await press();
  await askScripted("is this fine", "**OK.**\n\n- fine", 400);
  await send("clickGame");
  await sleep(300);
  check("any other answer still closes when the game is clicked", settled(await look(), false), await look());

  console.log("\nMarket filters: history and no profile");
  await press();
  await askScripted("I need a new helmet", marketReply(`{"slot":"helmet","stats":["life","fire resistance"]}`), 500);
  await click("#qHist");
  const row = await send<string>("firstRow");
  await click(`.hrow[data-id="${row}"]`);
  l = await look();
  check("history draws the card again", /Level \u2264 64/.test(l.text) && /\+# to maximum Life/.test(l.text) && !l.text.includes("[["), l.text.slice(0, 300));
  await send("clickGame");
  await sleep(300);
  check("a card brought back from history stays up as well", settled(await look(), true), await look());
  await send("escape");
  await sleep(300);
  await stop();
  rmSync(profileFile, { force: true });
  await start();
  await send("ai", { arg: "on" });
  await send("hover", { x: 300, y: 800 });
  await press();
  l = await askScripted("ring with fire res under 2 divine", marketReply(`{"slot":"ring","stats":["life","fire res","cold res"],"budget_amount":2,"budget_currency":"Divine Orb"}`, "**Search a ring with life and resistances, under 2 Divine.**"), 600);
  check("without a profile the card still works, and says the level is unknown", /Ring/.test(l.text) && /Max price 2 Divine Orb/.test(l.text) && /Level unknown/.test(l.text) && !/Level \u2264/.test(l.text), l.text.slice(0, 500));
  check("and has no comparison with an item it doesn't have", !/yours:/.test(l.text), l.text.slice(0, 500));
  await shot("market-card-no-profile");
  await send("escape");
  await sleep(300);
  await stop();
  writeFileSync(profileFile, keep);
  await start();
  await send("ai", { arg: "on" });
}

/** The price check (decision 0026): the hovered item as a Market card, with no model and no key. */
async function priceCheckChecks(): Promise<void> {
  console.log("\nPrice check");
  await send("ai", { arg: "off" });
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  check("over nothing there is no price check button", !/Price check/.test((await look()).text), (await look()).text.slice(0, 200));
  await send("escape");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  let l = await look();
  check("the box has a Price check button and its key when an item is hovered", /Price check\s*Ctrl\+P/.test(l.text), l.text.slice(0, 300));
  check("and there is no model: AI answers are off", !/Ask a question/.test(l.text) || /AI answers are off/.test(l.text), l.text.slice(0, 200));
  await click("#qPrice");
  await sleep(400);
  l = await look();
  check("the card shows straight away, from the engine", /Price check: Doom Crown/.test(l.text) && /\+# to maximum Life/.test(l.text) && /\+#% to Fire Resistance/.test(l.text), l.text.slice(0, 500));
  check("each row has the item's own roll and the tier, and a minimum at or below it", /rolled 78 of 60\u201379/.test(l.text) && /\u2265 60/.test(l.text) && /rolled 22 of 21\u201325/.test(l.text), l.text.slice(0, 600));
  check("low tiers are named as left out, with the reason", /Left out:.*Cold Resistance.*low tier/.test(l.text), l.text);
  check("it says what to do with no results, and states no price", /No results\? Lower/.test(l.text) && !/\b\d+\s*(Divine|Exalted|Chaos)/.test(l.text), l.text);
  check("it shows the item's defences", /169 armour/.test(l.text), l.text.slice(0, 300));
  await shot("price-check-rare");
  await send("clickGame");
  await sleep(400);
  await send("hover", { x: 1500, y: 900 });
  await sleep(600);
  check("the panel stays up while the player uses the Market, like any Market card", settled(await look(), true), await look());
  await click(".mcopy");
  await sleep(200);
  check("Copy works on it too", (await send<string>("copiedText")) === "+# to maximum Life");
  await send("escape");
  await sleep(300);
  check("Esc closes it", settled(await look(), false), await look());

  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  check("the key works too", (await send("chord", { arg: "ctrl+p" })) === true);
  await sleep(400);
  l = await look();
  check("a weapon shows its DPS and names the roll that has two numbers", /\d+(\.\d)? DPS \(all physical\)/.test(l.text) && /Also rolls, no minimum .*Adds 9 to 15 Physical Damage/.test(l.text), l.text.slice(0, 700));
  await shot("price-check-weapon");
  await send("escape");
  await sleep(300);

  await send("hover", { x: 300, y: 300, arg: UNIQUE_BOOTS });
  await press();
  await click("#qPrice");
  await sleep(400);
  l = await look();
  check("a unique is searched by name", /Search by name: Bramblejack/.test(l.text) && (await send<number>("count", { arg: ".mkt-name .mcopy" })) === 1, l.text.slice(0, 400));
  await shot("price-check-unique");
  await send("escape");
  await sleep(300);

  await send("hover", { x: 300, y: 300, arg: MAGIC_RING });
  await press();
  await newThread(); // the cards above would be counted
  await click("#qPrice");
  await sleep(400);
  l = await look();
  check("a magic item gets a card: its base type and its modifiers to copy", /Search for: Iron Ring/.test(l.text) && /\+# to Dexterity/.test(l.text) && !/too few modifiers/.test(l.text) && (await send<number>("count", { arg: ".mkt" })) === 1, l.text.slice(0, 300));
  await send("escape");
  await sleep(300);

  console.log("\nPrice check as a question");
  await send("ai", { arg: "on" });
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  const promptBefore = await send<string>("prompt");
  await send("ask", { arg: "what's this worth?" });
  await sleep(600);
  l = await look();
  check("a question that is only a price question gets the card, and the model is never called", /rolled 78 of 60\u201379/.test(l.text) && (await send<string>("prompt")) === promptBefore, l.text.slice(0, 400));
  await send("clickGame");
  await sleep(300);
  check("and it is pinned as well", settled(await look(), true), await look());
  await send("escape");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  l = await askScripted("what's this worth for my build", `@price {}\n**Low-value helm. Not worth much.** Life raises its price.\n\n[[market:p1]]`, 600);
  check("any other question goes to the model, and its card comes with the model's line", /rolled 78 of 60\u201379/.test(l.text), l.text.slice(0, 400));
  check("but its judgements of worth are left out, with the engine's headline instead", !/Low-value|worth much|raises its price/.test(l.text) && /Start with maximum Life and Fire Resistance/.test(l.text), l.text.slice(0, 400));
  await send("escape");
  await sleep(300);
}

/** The experimental trade price estimate (decision 0027), with a fake trade client: no request leaves the test. */
async function tradeChecks(): Promise<void> {
  console.log("\nPrice estimate from the trade site (experimental)");
  const calls = () => send<{ searches: number; fetches: number; stats: number }>("tradeCalls");
  const none = async (): Promise<boolean> => {
    const c = await calls();
    return c.searches + c.fetches + c.stats === 0;
  };
  const priceNow = async (): Promise<Look> => {
    await send("clickGame");
    await sleep(300);
    await send("hover", { x: 300, y: 300, arg: RARE_HELM });
    await press();
    await newThread();
    await click("#qPrice");
    await sleep(500);
    return look();
  };
  await send("ai", { arg: "off" });
  await send("tradeReset");

  // Off by default: price check is the filter card, and nothing is sent.
  let l = await priceNow();
  check("off by default: the filter card shows as before, with no hint of the setting", /Price check: Doom Crown/.test(l.text) && /\+# to maximum Life/.test(l.text) && !/List it for|Show filters|trade site|Experimental/.test(l.text), l.text.slice(0, 400));
  check("and the trade client was never called", await none(), await calls());
  await send("escape");
  await sleep(300);

  // The setting, in Settings under a collapsed Experimental section, with the catch beside it.
  await send("hotkey");
  await sleep(250);
  await click("#qSettings");
  await sleep(300);
  l = await look();
  check("Settings has an Experimental section, collapsed, with the toggle off", /Experimental/.test(l.text) && !/Use at your own risk/.test(l.text) && (await send<boolean>("evalJs", { arg: "document.getElementById('tradeLookups').checked === false && !document.querySelector('.experimental').open" })), l.text.slice(-300));
  await click(".experimental summary");
  await sleep(200);
  l = await look();
  check("opened, it says what it does and the catch", /Estimate gear prices from the trade site/.test(l.text) && /endpoints GGG doesn't document, which their terms of use don't allow\. Use at your own risk/.test(l.text) && /search filters/.test(l.text) && /nothing about your account/.test(l.text), l.text.slice(-700));
  await shot("settings-experimental");
  await click("#tradeLookups");
  await sleep(300);
  check("turning it on works without a restart", await send<boolean>("evalJs", { arg: "document.getElementById('tradeLookups').checked === true" }));
  await send("escape");
  await sleep(300);

  const scenario = async (name: string, shotName?: string): Promise<Look> => {
    await send("tradeScenario", { arg: name });
    await send("escape");
    await sleep(300);
    const r = await priceNow();
    if (shotName) await shot(shotName);
    return r;
  };

  l = await scenario("normal", "price-estimate-normal");
  check("a normal price: one bold line in Exalted and the range under it", /List it for about 3 Exalted\./.test(l.text) && /2 to 6 Exalted across 9 similar listings/.test(l.text), l.text.slice(0, 400));
  check("the filters are behind Show filters, not shown", /Show filters/.test(l.text) && !/\+# to maximum Life/.test(l.text), l.text.slice(0, 400));
  check("it made at most 3 searches and 1 fetch", (await calls()).searches <= 3 && (await calls()).fetches === 1, await calls());
  await click(".mkt-fold summary");
  await sleep(200);
  l = await look();
  check("Show filters opens the card", /\+# to maximum Life/.test(l.text) && /Copy/.test(l.text));
  await shot("price-estimate-filters");
  const before = await calls();
  await send("escape");
  await sleep(300);
  await priceNow();
  check("the same item again within 10 minutes is answered from the cache", (await calls()).searches === before.searches && (await calls()).fetches === before.fetches, [before, await calls()]);

  l = await scenario("cheap", "price-estimate-cheap");
  check("a cheap item is priced in Regal Orbs", /List it for about \d+(\.\d+)? Regal Orbs?\./.test(l.text) && !/Exalted\./.test(l.text.split("similar")[0]!.split("across")[0]!.slice(0, 40)), l.text.slice(0, 300));

  l = await scenario("cheaper", "price-estimate-cheaper");
  check("below a Regal Orb it is priced in Orbs of Alchemy, the range in the same unit", /List it for about \d+(\.\d+)? Orbs of Alchemy\./.test(l.text) && /\d+ to \d+ Orbs of Alchemy across 9/.test(l.text) && !/Regal/.test(l.text.slice(0, 200)), l.text.slice(0, 300));

  l = await scenario("dust", "price-estimate-dust");
  check("below an Orb of Alchemy it says less than 1 Orb of Alchemy", /List it for less than 1 Orb of Alchemy\./.test(l.text) && /all under 1 Orb of Alchemy across 9/.test(l.text), l.text.slice(0, 300));

  l = await scenario("expensive", "price-estimate-expensive");
  check("an expensive item is priced in Divine, with the Exalted amount", /List it for about [\d.]+ Divine \(about \d+ Exalted\)\./.test(l.text), l.text.slice(0, 300));

  l = await scenario("glut", "price-estimate-glut");
  check("a pile of old listings at the floor says it may not sell", /Worth 1 Exalted at most, and it may not sell\./.test(l.text) && /1162 similar ones are listed, the cheapest at 1 Exalted, many for over a day\./.test(l.text) && !/List it for/.test(l.text), l.text.slice(0, 300));

  l = await scenario("none", "price-estimate-none");
  check("with no listings it says why and shows the filters straight away", /No price: no similar listings found/.test(l.text) && /\+# to maximum Life/.test(l.text) && !/Show filters/.test(l.text), l.text.slice(0, 400));

  l = await scenario("limited", "price-estimate-limited");
  check("rate limited: it says how long to wait and shows the filters", /No price: .*Try again in 42 seconds/.test(l.text) && /\+# to maximum Life/.test(l.text), l.text.slice(0, 400));

  // The question and the model's tool give the same estimate.
  // A magic flask: with lookups on it is priced from its base type and modifiers (matched on the site's own stat list).
  await send("tradeScenario", { arg: "normal" });
  await send("escape");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: MAGIC_FLASK });
  await press();
  await newThread();
  await click("#qPrice");
  await sleep(500);
  l = await look();
  check("a magic flask gets a price, not 'too few modifiers'", /List it for about 3 Exalted\./.test(l.text) && !/too few modifiers/.test(l.text), l.text.slice(0, 300));
  await click(".mkt-fold summary");
  await sleep(200);
  l = await look();
  check("its filters are the base type and its modifiers", /Search for: Ultimate Life Flask/.test(l.text) && /#% increased Recovery rate/.test(l.text), l.text.slice(0, 500));
  await shot("price-estimate-flask");
  await send("escape");
  await sleep(300);

  await send("tradeScenario", { arg: "normal" });
  await send("ai", { arg: "on" });
  await send("escape");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await newThread();
  await send("ask", { arg: "what's this worth?" });
  await sleep(600);
  l = await look();
  check("a price question gets the estimate too, with no model call", /List it for about 3 Exalted\./.test(l.text), l.text.slice(0, 300));
  await send("escape");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await newThread();
  l = await askScripted("is this worth selling or keeping", "@price {}\n**Sell it: it is cheap to craft but List it for about 3 Exalted.** These sell for 40 Divine. Life is the key stat.\n\n[[market:p1]]", 800);
  check("the model's tool returns the estimate: its statement of the real price stays, an invented price goes", /about 3 Exalted/.test(l.text) && !/40 Divine/.test(l.text) && /Life is the key stat/.test(l.text), l.text.slice(0, 500));
  await send("escape");
  await sleep(300);

  // Turning it off stops it at once: nothing more is sent.
  await send("ai", { arg: "off" });
  await send("hotkey");
  await sleep(250);
  await click("#qSettings");
  await sleep(300);
  await click("#tradeLookups");
  await sleep(300);
  await send("escape");
  await sleep(300);
  await send("tradeReset");
  await send("tradeScenario", { arg: "normal" });
  l = await priceNow();
  check("turned off again: the filter card, and nothing is sent", /\+# to maximum Life/.test(l.text) && !/List it for|No price/.test(l.text) && (await none()), [l.text.slice(0, 200), await calls()]);
  await send("escape");
  await sleep(300);
  // With lookups off a magic flask still gets the card: its base type and modifiers as Copy rows, not a sentence about too few modifiers.
  await send("hover", { x: 300, y: 300, arg: MAGIC_FLASK });
  await press();
  await newThread();
  await click("#qPrice");
  await sleep(500);
  l = await look();
  check("lookups off, a magic flask gets the card with its base type and modifiers to copy", /Search for: Ultimate Life Flask/.test(l.text) && /#% increased Recovery rate/.test(l.text) && /#% increased Charges per use/.test(l.text) && !/too few modifiers|List it for/.test(l.text) && (await send<number>("evalJs", { arg: "document.querySelectorAll('.mkt .mcopy').length" })) >= 3 && (await none()), l.text.slice(0, 400));
  await shot("price-card-flask");
  await send("escape");
  await sleep(300);
  await send("ai", { arg: "on" });
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await send("escape");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await newThread();
  await askScripted("what's this worth for my build", "@price {}\n**Looks fine.**\n\n[[market:p1]]", 600);
  check("the model's price_check with the setting off sends nothing either", await none(), await calls());
  await send("escape");
  await sleep(300);
}

/** Wait until the page shows something, or give up after a while (the check that follows then fails). */
async function until(test: (l: Look) => boolean, ms = 12_000): Promise<Look> {
  let l = await look();
  for (let waited = 0; !test(l) && waited < ms; waited += 250) {
    await sleep(250);
    l = await look();
  }
  return l;
}

/** Opening and closing (decision 0016): the panel comes back where the player left it, and Ctrl+N starts a new thread. */
async function leftOffChecks(): Promise<void> {
  console.log("\nComing back where you left off");
  const savedHistory = () => JSON.parse(readFileSync(path.join(userData, "history.json"), "utf8")) as { threads: Array<{ id: string; item?: string; turns: Array<{ q: string; a: string; item?: string; facts?: string }> }> };
  /** A click on the icon; first the game becomes the active window (the icon only shows then), unless the panel is up and should be closed. */
  const clickIcon = async (fromGame = true) => {
    if (fromGame) {
      await send("clickGame");
      await sleep(500);
    }
    const b = (await send<{ bounds: Electron.Rectangle }>("iconLook")).bounds;
    const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    await send("iconDown", c);
    await sleep(100);
    await send("iconUp", c);
    await sleep(300);
  };
  const hasConversation = (l: Look): boolean => /Thread ·/.test(l.text);

  await stop();
  await start();
  await send("ai", { arg: "on" });
  await send("hover", { x: 300, y: 800 });
  await press();
  let l = await look();
  check("after a restart there is nothing to come back to: an empty box", l.open && l.inputFocused && !hasConversation(l) && !/Morbid|Glinting/.test(l.text), l.text);
  await send("clickGame");
  await sleep(300);

  console.log("\nThe conversation, its item, unsent text and scroll");
  await send("hover", { x: 300, y: 300, arg: MAGIC_RING });
  await press();
  await askScripted("is this any good", `**Decent.**\n\n${lines(60)}`, 1200);
  await send("fill", { arg: "half a thought" });
  l = await look();
  const scrolled = l.thread!.scrollTop;
  check("a long answer is on screen, scrolled to its end", l.thread!.scrollHeight > l.thread!.clientHeight + 50 && scrolled > 50, l.thread);
  await press();
  l = await look();
  check("the hotkey closes the panel", !l.open && l.active === "game", l);
  await send("hover", { x: 300, y: 800 });
  await press();
  l = await look();
  check("the hotkey over nothing brings back the conversation, with its item chip", l.open && l.active === "panel" && /is this any good/.test(l.text) && /Point number 60/.test(l.text) && /Glinting Iron Ring/.test(l.text), l.text.slice(0, 300));
  check("at the same scroll position", Math.abs(l.thread!.scrollTop - scrolled) <= 2, { before: scrolled, after: l.thread!.scrollTop });
  check("with the unsent text still in the box, and the cursor in it", l.inputFocused && (await send("key", { arg: "!" })) === "half a thought!");
  await shot("left-off");
  await send("clickGame");
  await sleep(300);
  await clickIcon();
  l = await look();
  check("the companion icon brings back the same", l.open && l.active === "panel" && /is this any good/.test(l.text) && /Glinting Iron Ring/.test(l.text) && /Point number 60/.test(l.text) && (await send("key", { arg: "?" })) === "half a thought!?", l.text.slice(0, 300));
  await click("#qSettings");
  await clickIcon(false);
  check("a second click on the icon closes it", settled(await look(), false), await look());
  await clickIcon();
  l = await look();
  check("from Settings: opens on the question box, conversation intact", l.open && l.inputFocused && !/Hotkey/i.test(l.text) && /is this any good/.test(l.text) && /Point number 60/.test(l.text), l.text.slice(0, 300));
  await sleep(700);
  await send("scroll", { arg: "top" });
  await sleep(150);
  await click("#qSettings");
  await click("#back");
  await sleep(700);
  l = await look();
  check("and scrolled to the top, as left, after a visit to Settings", l.thread!.scrollTop === 0 && l.thread!.scrollHeight > l.thread!.clientHeight, l.thread);
  await send("scroll", { arg: "bottom" });
  await sleep(150);
  await click("#qHist");
  await send("escape");
  await sleep(700);
  l = await look();
  check("or at the bottom after a visit to History", l.thread!.scrollTop > 50 && /Point number 60/.test(l.text), l.thread);

  console.log("\nAn answer on its way, and a visit to another view");
  await send("fill", { arg: "" });
  await send("reply", { arg: `**Long.**\n\n${lines(500)}` });
  await send("ask", { arg: "tell me more" });
  await sleep(150);
  await press();
  await send("hover", { x: 300, y: 800 });
  await press();
  l = await look();
  const grown = l.thread!.scrollHeight;
  check("closing while an answer arrives and reopening shows it on its way", l.open && /tell me more/.test(l.text) && /Point number 1\b/.test(l.text) && !/Point number 500/.test(l.text), l.text.slice(-200));
  await sleep(400);
  check("and it keeps arriving", (await look()).thread!.scrollHeight > grown, { grown, now: (await look()).thread!.scrollHeight });
  l = await until((x) => /Point number 500/.test(x.text));
  check("until it is finished", /Point number 500/.test(l.text), l.text.slice(-200));
  await send("reply", { arg: `**Longer.**\n\n${lines(500)}` });
  await send("ask", { arg: "and again" });
  await click("#qSettings");
  await sleep(300);
  await click("#back");
  l = await until((x) => /and again/.test(x.text) && /Point number 500/.test(x.text.slice(x.text.indexOf("and again"))), 40_000);
  check("an answer that arrives while Settings is up is there when the box returns", /and again/.test(l.text) && /Point number 500/.test(l.text.slice(l.text.indexOf("and again"))), l.text.slice(-200));
  check("and the conversation has all its questions", /Thread · 3 questions/.test(l.text), l.text.slice(0, 200));

  console.log("\nIt opens at once, from wherever it was left");
  await send("clickGame");
  await sleep(300);
  await send("copyDelay", { arg: "500" });
  await send("hotkey");
  await sleep(80);
  l = await look();
  check("with the copy still running the box is up, with the conversation, not yet typeable", l.open && l.active === "game" && l.rootOpen && /and again/.test(l.text) && /Glinting Iron Ring/.test(l.text) && l.ready === "0", l);
  await sleep(700);
  l = await look();
  check("then it takes focus", l.active === "panel" && l.inputFocused && l.ready === "1", l);
  await send("copyDelay", { arg: "0" });
  for (const [what, selector] of [["Settings", "#qSettings"], ["History", "#qHist"], ["Gear and gems", "#qGear"]] as const) {
    await click(selector);
    // The gear screen stays up when the game is clicked (it is recording): Esc closes it.
    await send(what === "Gear and gems" ? "escape" : "clickGame");
    await sleep(300);
    check(`closed while on ${what}: it is closed`, settled(await look(), false), await look());
    await press();
    l = await look();
    check(`reopened after ${what}: the question box, conversation intact, ready to type`, l.open && l.inputFocused && /and again/.test(l.text) && /Thread · 3 questions/.test(l.text) && /Glinting Iron Ring/.test(l.text), l.text.slice(0, 250));
  }

  console.log("\nRecording gear doesn't lose the conversation");
  await click("#qGear");
  await send("hover", { x: 700, y: 300, arg: MAGIC_RING });
  await sleep(200);
  await press();
  l = await look();
  check("recording from the conversation", l.recording && /1 saved this time/.test(l.text), l.text);
  await send("escape");
  await sleep(150);
  await send("hover", { x: 300, y: 800 });
  await press();
  l = await look();
  check("a press while the summary is up goes straight back to the conversation", l.open && !l.recording && l.inputFocused && /and again/.test(l.text) && /Thread · 3 questions/.test(l.text) && !/Saved 1 item/i.test(l.text), l.text.slice(0, 250));
  await click("#qGear");
  await send("escape");
  await sleep(300);
  check("leaving with nothing saved shows no summary: the panel just closes", settled(await look(), false), await look());
  await press();
  l = await look();
  check("and the next opening has the conversation, not the summary", l.open && l.inputFocused && /and again/.test(l.text) && /Thread · 3 questions/.test(l.text), l.text.slice(0, 250));

  console.log("\nA Market card, from the hotkey and from the icon");
  await newThread();
  await askScripted("ring please", marketReply(`{"slot":"ring"}`), 600);
  await send("escape");
  await sleep(300);
  await clickIcon();
  l = await look();
  check("the icon brings the card back", l.open && (await send<number>("count", { arg: ".mkt" })) === 1 && /Ring/.test(l.text), l.text.slice(0, 300));
  await send("clickGame");
  await sleep(400);
  check("and with its pinning: it stays up for the Market", settled(await look(), true), await look());
  await send("escape");
  await sleep(300);

  console.log("\nCtrl+N: a new thread");
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("fill", { arg: "unsent" });
  l = await look();
  check("the shortcut is shown next to the others", /History\s*Ctrl\+H/.test(l.text) && /New thread\s*Ctrl\+N/.test(l.text) && /Settings\s*Ctrl\+,/.test(l.text), l.text);
  await newThread();
  l = await look();
  check("from the box: the conversation and the unsent text are gone, the cursor is in the box", !hasConversation(l) && !/ring please|and again/.test(l.text) && l.inputFocused && (await send("key", { arg: "x" })) === "x", l.text.slice(0, 250));
  check("and the item from before isn't carried over", !/Glinting/.test(l.text), l.text.slice(0, 200));
  await send("fill", { arg: "" });
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_SIMPLE });
  await send("clickGame");
  await sleep(300);
  await press();
  await askScripted("one", "**One.**");
  await send("clickGame");
  await sleep(300);
  await press();
  await newThread();
  l = await look();
  check("an item copied on this opening stays as the chip of the new thread", !hasConversation(l) && /Morbid Saw/.test(l.text) && !/\bone\b.*One\./.test(l.text), l.text.slice(0, 250));
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  l = await look();
  check("it is still the chip on the next opening (where it was left)", /Morbid Saw/.test(l.text), l.text.slice(0, 200));
  await newThread();
  check("but an older item doesn't survive Ctrl+N", !/Morbid Saw/.test((await look()).text), (await look()).text.slice(0, 200));
  await askScripted("two", "**Two.**");
  for (const [what, selector] of [["Settings", "#qSettings"], ["History", "#qHist"], ["Gear and gems", "#qGear"]] as const) {
    await click(selector);
    await newThread();
    l = await look();
    check(`from ${what}: back on an empty box with the cursor in it`, l.open && !hasConversation(l) && l.inputFocused && !/Hotkey/i.test(l.text) && !/saved thread/i.test(l.text), l.text.slice(0, 200));
    await askScripted(`three ${what}`, "**Three.**");
  }
  check("the \"New\" control does the same", (await click("#newThread")) && !hasConversation(await look()) && (await look()).inputFocused, await look());

  console.log("\nCtrl+N while an answer is on its way");
  await send("reply", { arg: `**Slow.**\n\n${lines(500)}` });
  await send("ask", { arg: "slow question" });
  await sleep(200);
  await newThread();
  await sleep(500);
  l = await look();
  const before = l.text;
  await sleep(3000);
  l = await look();
  check("the new thread stays empty: the old answer never shows there", l.text === before && !/slow question|Point number/.test(l.text) && !hasConversation(l), l.text.slice(0, 200));
  await askScripted("a fresh question", "**Fresh.**");
  const prompt = await send<string>("prompt");
  check("and the next question starts a conversation of its own", /isn't hovering an item/.test(prompt) && !/slow question/.test(prompt), prompt.slice(0, 200));
  // The old answer finishes (and is saved) on its own time.
  let saved = savedHistory().threads;
  for (let waited = 0; waited < 15_000 && !saved.some((t) => t.turns.some((x) => x.q === "slow question")); waited += 500) {
    await sleep(500);
    saved = savedHistory().threads;
  }
  const slow = saved.find((t) => t.turns.some((x) => x.q === "slow question"));
  const fresh = saved.find((t) => t.turns.some((x) => x.q === "a fresh question"));
  check("the answer that was on its way is saved in its own thread's history", !!slow && /Point number 500/.test(slow.turns[0]!.a) && slow.turns.length === 1, slow?.turns.map((x) => x.q));
  l = await look();
  check("and the new thread still doesn't show it once it has finished", !/Point number|slow question/.test(l.text) && /Fresh\./.test(l.text), l.text.slice(0, 200));
  check("and the new thread's history has only its own question", !!fresh && fresh.id !== slow?.id && fresh.turns.length === 1, fresh?.turns.map((x) => x.q));
  await send("clickGame");
  await sleep(300);

  console.log("\nAnother item while there is a conversation");
  await startFresh();
  await send("hover", { x: 300, y: 300, arg: MAGIC_RING });
  await press();
  await askScripted("is this any good", "**Meh.**\n\n- A ring.");
  check("the first question carries the ring", /Glinting Iron Ring/.test(await send<string>("prompt")), await send("prompt"));
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_SIMPLE });
  await send("clickGame");
  await sleep(300);
  await press();
  l = await look();
  check("the hotkey over another item keeps the conversation on screen", l.open && /is this any good/.test(l.text) && /Meh\./.test(l.text) && /Thread · 1 question/.test(l.text), l.text.slice(0, 250));
  check("and the new item is the chip", /Morbid Saw/.test(l.text.slice(0, 80)) && !/Glinting/.test(l.text.slice(0, 80)), l.text.slice(0, 120));
  await shot("another-item");
  await press();
  await send("clickGame");
  await sleep(300);
  await press();
  check("the same item again changes nothing", /Morbid Saw/.test((await look()).text.slice(0, 80)) && /Thread · 1 question/.test((await look()).text), (await look()).text.slice(0, 200));
  await send("ask", { arg: "" });
  await sleep(300);
  l = await look();
  check("Enter on an empty box shows the attached item's card", /Morbid Saw/.test(l.text) && /best upgrade/i.test(l.text) && /Wearing this\?/.test(l.text), l.text.slice(0, 300));
  l = await askScripted("how about this one", "**Better.**\n\n- More DPS.");
  const told = await send<string>("prompt");
  check("the next question carries the new item's facts", /<facts>[\s\S]*Morbid Saw/.test(told) && !/Glinting/.test(told), told.slice(0, 300));
  check("and its comparison with what is saved", /<comparison>/.test(told) && /different item/.test(told), told.slice(0, 600));
  check("the turn says which item it was about", /About Morbid Saw/.test(l.text) && (await send<number>("count", { arg: ".qitem" })) === 1, l.text.slice(0, 300));
  await askScripted("and the crit?", "**Low.**");
  const follow = await send<string>("prompt");
  check("a follow-up about it doesn't repeat the facts or the comparison", !/<facts>|<comparison>|different item/.test(follow) && /Question: and the crit/.test(follow), follow.slice(0, 300));
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await send("clickGame");
  await sleep(300);
  await press();
  await click("#qPrice");
  await sleep(500);
  l = await look();
  check("Price check acts on the newest item", /Price check: Doom Crown/.test(l.text) && /rolled 78 of 60–79/.test(l.text), l.text.slice(-300));
  await askScripted("is it worth equipping", "**Maybe.**");
  check("and a question after that goes on with it, repeating nothing", !/<facts>|different item/.test(await send<string>("prompt")), await send("prompt"));
  const savedNow = savedHistory().threads.find((t) => t.turns.some((x) => x.q === "how about this one"));
  const turns = savedNow?.turns ?? [];
  check("history saves the other item with the question that was about it, and only there", turns.map((t) => t.item ?? "").join("|") === "|Morbid Saw||Doom Crown|" && !!turns[1]?.facts && savedNow?.item === "Glinting Iron Ring of the Lynx", turns.map((t) => [t.q, t.item]));
  await send("clickGame");
  await sleep(300);
  await press();
  await click("#qHist");
  await click(`.hrow[data-id="${savedNow?.id}"]`);
  await send("evalJs", { arg: `document.querySelectorAll(".qa.collapsed .q").forEach((q) => q.click())` });
  await sleep(100);
  l = await look();
  check("and the resumed thread shows it under that question", /About Morbid Saw/.test(l.text) && /About Doom Crown/.test(l.text) && (await send<number>("count", { arg: ".qitem" })) === 2, l.text.slice(0, 400));
  await shot("history-other-item");
  await send("escape");
  await send("clickGame");
  await sleep(300);
}

async function main(): Promise<void> {
  await start();
  await send("ai", { arg: "on" });
  let l: Look;

  console.log("\nOpening");
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  l = await look();
  check("hotkey over an item opens the question box, focused", l.open && l.active === "panel" && l.inputFocused && l.ready === "1", l);
  check("the item is a chip in the box", /Morbid Saw/.test(l.text) && !/Wearing this/.test(l.text), l);
  check("no header bar, no suggested questions", !/poe2c/.test(l.text) && !/Which affix/.test(l.text), l.text);
  check("quick access shows its shortcuts", /History\s*Ctrl\+H/.test(l.text) && /Gear and gems\s*Ctrl\+G/.test(l.text) && /Settings\s*Ctrl\+,/.test(l.text), l.text);
  check("panel fits on screen and fits its content", l.bounds.x >= l.workArea.x && l.bounds.y >= l.workArea.y && l.bounds.x + l.bounds.width <= l.workArea.x + l.workArea.width && l.bounds.y + l.bounds.height <= l.workArea.y + l.workArea.height && Math.abs(l.contentHeight - l.bounds.height) <= 4, l);
  check("the build prompt shows while no build is set", /Add your build once/.test(l.text));
  await shot("ask-item");
  check("a digit types as the first character", (await send("key", { arg: "1" })) === "1");
  await send("fill", { arg: "" }); // clear what was typed
  await press();
  l = await look();
  check("pressing again closes it and the game gets focus back", !l.open && l.active === "game", l);
  await sleep(250);
  check("the window goes transparent after the fade", settled(await look(), false), await look());

  await send("hover", { x: 300, y: 800 });
  await press();
  l = await look();
  check("over nothing it opens where it was left: the item is still the chip, focused", l.open && l.active === "panel" && l.inputFocused && /Morbid/.test(l.text), l);
  await newThread();
  l = await look();
  check("over nothing it is just the box, focused", l.open && l.active === "panel" && l.inputFocused && !/Morbid/.test(l.text), l);
  await shot("ask-empty");
  await send("ask", { arg: "" });
  await sleep(100);
  check("Enter with an empty box and no item does nothing", (await look()).text === l.text);
  await send("clickGame");
  await sleep(300);
  check("clicking the game closes it", settled(await look(), false), await look());

  console.log("\nOpening and closing animation");
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await send("copyDelay", { arg: "400" });
  await send("hotkey");
  await sleep(60);
  l = await look();
  check("the box shows at once while the copy runs, game still has focus", l.open && l.active === "game" && l.winOpacity === 1 && l.rootOpen, l);
  check("it is animating in: partly visible, scaled", l.rootOpacity > 0 && l.rootOpacity < 1 && l.rootTransform !== "none", { o: l.rootOpacity, t: l.rootTransform });
  check("it leaves the mouse to the game while the item is copied", !l.clickable, l);
  check("it doesn't claim to be ready yet, and has no item yet", l.ready === "0" && !l.inputFocused && !/Morbid/.test(l.text), l);
  await shot("opening-mid-animation");
  await sleep(600);
  l = await look();
  check("when the copy is done it takes focus and shows the item", l.active === "panel" && l.inputFocused && /Morbid Saw/.test(l.text) && settled(l, true), l);
  await send("copyDelay", { arg: "0" });

  await send("hotkey");
  await sleep(40);
  l = await look();
  check("closing: focus is back with the game at once, the window fades out", !l.open && l.active === "game" && !l.rootOpen && l.winOpacity === 1, l);
  await shot("closing-mid-animation");
  await send("hotkey");
  await sleep(500);
  l = await look();
  check("opening again during a close works cleanly", settled(l, true) && l.active === "panel", l);
  await send("copyDelay", { arg: "70" });
  await send("clickGame");
  await sleep(300);
  await send("hotkey");
  await sleep(115);
  await send("hotkey");
  await sleep(400);
  l = await look();
  check("closing during an opening works cleanly", settled(l, false) && l.active === "game", l);
  await send("copyDelay", { arg: "0" });
  await press();
  await sleep(300);
  check("and it opens fine afterwards", settled(await look(), true));
  await send("clickGame");
  await sleep(300);

  console.log("\nA slow game");
  await startFresh();
  await send("slowGame", { arg: "on" });
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await send("hotkey");
  await sleep(80);
  l = await look();
  check("the box is up and focused before the item arrives", l.open && l.active === "panel" && !/Morbid/.test(l.text), l);
  await sleep(300);
  l = await look();
  check("the late item attaches as a chip without taking focus away", /Morbid Saw/.test(l.text) && l.active === "panel" && l.inputFocused, l);
  await send("clickGame");
  await sleep(300);
  await startFresh();
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await send("hotkey");
  await sleep(80);
  await send("key", { arg: "x" });
  await sleep(350);
  l = await look();
  check("a late item doesn't attach once something is typed", !/Morbid/.test(l.text), l);
  await send("fill", { arg: "" });
  await send("slowGame", { arg: "off" });
  await send("clickGame");
  await sleep(300);

  console.log("\nQuestions and the chip");
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  l = await askScripted("is this any good", "**Yes.**\n\n- Fine roll.");
  check("the model is told about the hovered item", /<facts>/.test(await send<string>("prompt")), await send("prompt"));
  check("the answer shows", /Yes\./.test(l.text) && !l.text.includes("**"), l);
  check("up recalls the last question", (await send("key", { arg: "ArrowUp" })) === "is this any good");
  await send("clickGame");
  await sleep(300);
  await press();
  await newThread(); // the item was copied on this opening, so it stays as the chip of the empty box
  await click("#chipX");
  l = await look();
  check("removing the chip drops the item", !/Morbid/.test(l.text), l);
  await askScripted("does glory matter", "**No.**");
  const prompt = await send<string>("prompt");
  check("and the model is told there is no hovered item", !/<facts>/.test(prompt) && /isn't hovering/.test(prompt), prompt);
  await send("clickGame");
  await sleep(300);

  console.log("\nAn answer that arrives while it is closed");
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("reply", { arg: "**Glory is a requirement.**" });
  await send("ask", { arg: "how does glory work" });
  await send("clickGame");
  await sleep(400);
  check("closing the panel while asking is fine", !(await look()).open);
  await press();
  l = await look();
  check("the next press brings the answer back", l.open && l.active === "panel" && /how does glory work/i.test(l.text) && /requirement/.test(l.text), l);
  await sleep(5200);
  await send("clickGame");
  await sleep(300);
  await press();
  l = await look();
  check("an answer that was read comes back too: it no longer matters", l.open && /how does glory work/i.test(l.text) && /requirement/.test(l.text), l);
  await send("clickGame");
  await sleep(300);

  console.log("\nUnsent text");
  await send("hover", { x: 300, y: 800 });
  await press();
  for (const key of ["o", "n"]) await send("key", { arg: key });
  await send("clickGame");
  await sleep(300);
  await press();
  check("text typed but not sent is still there after closing", (await send("key", { arg: "e" })) === "one");
  await click("#qSettings");
  await send("escape");
  await sleep(300);
  await press();
  check("and after a look at Settings", (await send("key", { arg: "!" })) === "one!");
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  l = await look();
  check("it stays when the next press is over an item, which is attached", /Morbid/.test(l.text) && (await send("key", { arg: "?" })) === "one!?", l.text);
  await send("hover", { x: 300, y: 800 });
  l = await askScripted("is it good", "**It is good.**");
  check("sending empties the box", (await send("key", { arg: "w" })) === "w");
  await sleep(5200);
  await send("clickGame");
  await sleep(300);
  await press();
  l = await look();
  check("a follow-up that wasn't sent comes back with its thread and item", /It is good/.test(l.text) && /Morbid/.test(l.text) && (await send("key", { arg: "y" })) === "wy", l.text);
  await askScripted("and now", "**Done.**");
  await sleep(5200);
  await send("clickGame");
  await sleep(300);

  console.log("\nQuick access");
  await press();
  await send("chord", { arg: "ctrl+h" });
  await sleep(200);
  l = await look();
  check("Ctrl+H opens history", /saved thread/.test(l.text) && /Filter/.test(l.text) || /saved threads/.test(l.text), l.text);
  await send("escape");
  await sleep(100);
  l = await look();
  check("Esc steps back to the box", l.open && l.inputTop !== null, l);
  await send("chord", { arg: "ctrl+g" });
  await sleep(200);
  l = await look();
  check("Ctrl+G opens the gear screen, which is recording already", l.recording && /Hover each piece/.test(l.text), l.text);
  await send("chord", { arg: "ctrl+," });
  await sleep(200);
  l = await look();
  check("Ctrl+, opens settings, and that ends the session", /hotkey/i.test(l.text) && !l.recording, l);
  await click("#back");
  l = await look();
  check("and Back returns to the question box, not to the gear screen", l.inputTop !== null && !l.recording, l);
  await send("clickGame");
  await sleep(300);
  await press();
  check("the quick row buttons work with the mouse", await click("#qHist"));
  await send("escape");
  await sleep(100);
  await send("clickGame");
  await sleep(300);

  console.log("\nGear recording");
  await press();
  check("the gear list opens from the box", await click("#qGear"));
  l = await look();
  check("and says nothing is saved yet", /Gear and gems/i.test(l.text) && /0 of 17/.test(l.text), l);
  check("opening it started recording by itself, and the game has focus", l.open && l.recording && l.active === "game", l);
  check("there are no record or done buttons any more", (await send<number>("count", { arg: "#recordGear, #doneRec" })) === 0, await send("count", { arg: "#recordGear, #doneRec" }));
  check("the hint is one line: hover, press the key, a skill first", /Hover each piece and press `?[^ ]+`?\. A skill first, then its supports\./.test(l.text), l.text.slice(0, 200));
  await shot("recording-start");
  const pieces = [["sword", RARE_SWORD_ADVANCED, 300], ["vest", RARE_VEST, 700], ["ring", MAGIC_RING, 1100]] as const;
  for (const [i, [name, text, x]] of pieces.entries()) {
    await send("hover", { x, y: 300, arg: text });
    await sleep(200);
    await press();
    l = await look();
    check(`${name} saved, checklist still open`, l.open && l.recording && l.text.includes(`${i + 1} saved this time`), l);
  }
  await shot("recording-3");
  await click("#undoRec");
  l = await look();
  check("Undo removes the last one and recording goes on", l.open && l.recording && l.active === "game" && l.text.includes("2 saved this time"), l);
  await send("escape");
  await sleep(100);
  l = await look();
  check("Esc in the game ends recording with a summary", !l.recording && l.open && /Saved 2 items/i.test(l.text), l);
  await shot("recording-done");
  await send("hover", { x: 300, y: 900 });
  await sleep(600);
  check("the summary doesn't vanish when the cursor moves", (await look()).open);
  await sleep(3800);
  check("the summary closes by itself", settled(await look(), false), await look());

  await send("hover", { x: 300, y: 300, arg: MAGIC_RING });
  await press();
  await send("ask", { arg: "" });
  await sleep(300);
  await click("#recordGear");
  check("the Record gear link on an item's details opens the gear screen, recording", (await look()).recording, await look());
  const savedBefore = readFileSync(path.join(userData, "profile.json"), "utf8");
  await click("#close");
  await sleep(300);
  l = await look();
  check("the close button with nothing saved just closes: no summary, game has focus", !l.recording && settled(l, false) && l.active === "game", l);
  check("and looking at the screen changed nothing in the profile", readFileSync(path.join(userData, "profile.json"), "utf8") === savedBefore);
  await send("hover", { x: 300, y: 300, arg: UNIQUE_BOOTS });
  await press();
  l = await look();
  check("a press right after leaving opens the box with the item", l.open && !l.recording && l.active === "panel" && /Bramblejack/.test(l.text) && !/Gear recorded/i.test(l.text), l);
  await sleep(4300);
  check("and it stays open", (await look()).open);
  await press();

  console.log("\nSkills and supports");
  const support = (text: string, y: number, zoom?: string) => ({ lines: [{ text, x: 280, y, w: 140, h: 20 }, { text: "Supports any skill, making it cost less", x: 280, y: y + 36, w: 300, h: 16 }], ...(zoom ? { zoom: [{ text: zoom, x: 280, y, w: 160, h: 20 }] } : {}) });
  const seen = async (): Promise<string> => (await look()).text;
  await send("hover", { x: 300, y: 400 });
  await press();
  await click("#qGear");
  l = await look();
  check("the gear screen says how supports work", l.recording && /A skill first, then its supports\./.test(l.text), l.text);
  await send("hover", { x: 300, y: 300, arg: GEM_BLOODIED_BLADE });
  await press();
  l = await look();
  check("a skill gem is added and supports are told where they go", /Bloodied Blade/.test(l.text) && /Supports go to Bloodied Blade/.test(l.text) && /Saved Bloodied Blade as a skill/.test(l.text), l.text);
  await send("hover", { x: 300, y: 400 });
  await send("screen", { arg: JSON.stringify(support("EFFICIENCY II", 395)) });
  await press();
  check("a press that copies nothing reads the support's name from the screen", /Saved Efficiency II as a support for Bloodied Blade/.test(await seen()) && /Lv 14 \u00b7 1\/4/.test(await seen()), await seen());
  await send("screen", { arg: JSON.stringify(support("PRECISION", 395, "PRECISION II")) });
  await press();
  const reads = await send<{ count: number; zoomed: number }>("reads");
  check("a missing tier numeral is recovered by a second, enlarged look", /Saved Precision II/.test(await seen()) && reads.count === 2 && reads.zoomed === 1, { reads, text: await seen() });
  await send("screen", { arg: JSON.stringify(support("THORNSKIN", 395)) });
  await press();
  l = await look();
  check("a tier that can't be read is not guessed: the tiers are offered", /Which tier/.test(l.text) && /Thornskin I\b/.test(l.text) && !/Saved Thornskin/.test(l.text), l.text);
  await shot("recording-pick-tier");
  await click('.pick[data-name="Thornskin II"]');
  check("picking one saves it", /Saved Thornskin II as a support for Bloodied Blade/.test(await seen()), await seen());
  await send("screen", { arg: JSON.stringify(support("EFFICIENCY II", 395)) });
  await press();
  check("a support already on the skill is refused", /Efficiency II is already saved on Bloodied Blade/.test(await seen()), await seen());
  await send("hover", { x: 300, y: 400, arg: GEM_SUPPORT_ODD_CLASS });
  await press();
  check("a support that can be copied is taken from the copy", /Saved Bleed I as a support for Bloodied Blade/.test(await seen()) && /Lv 14 \u00b7 4\/4/.test(await seen()), await seen());
  await send("hover", { x: 300, y: 300, arg: GEM_HERALD_OF_BLOOD });
  await press();
  check("the next skill takes the supports from then on", /Supports go to Herald of Blood/.test(await seen()), await seen());
  await send("hover", { x: 300, y: 400 });
  await send("screen", { arg: JSON.stringify(support("MYSTICISM II", 395)) });
  await press();
  await send("screen", { arg: JSON.stringify(support("CLARITY' II", 395)) });
  await press();
  await send("screen", { arg: JSON.stringify({ lines: [{ text: "Nothing to see here", x: 10, y: 10, w: 100, h: 20 }] }) });
  await press();
  check("nothing readable says so and saves nothing", /no support or skill name found/.test(await seen()), await seen());
  await click("#undoRec");
  check("undo takes back the last support", !/Clarity II/.test(await seen()) && /Mysticism II/.test(await seen()), await seen());
  await shot("recording-skills");
  await send("escape");
  await sleep(100);
  l = await look();
  check("Esc ends recording with a summary of gems too", !l.recording && /Saved 2 skills, 5 supports/.test(l.text), l.text);
  check("the list shows each skill with its level and supports", /Bloodied Blade Lv 14 \u00b7 4\/4 Efficiency II \u00b7 Precision II \u00b7 Thornskin II \u00b7 Bleed I/.test(l.text) && /Herald of Blood Lv 13 \u00b7 1\/3 Mysticism II/.test(l.text), l.text);
  await shot("gear-and-gems");
  // A new session, with the support pressed first. Then a slow read, with the next press made before it is done.
  await press();
  await click("#qGear");
  await send("screen", { arg: JSON.stringify(support("EFFICIENCY II", 395)) });
  await press();
  l = await look();
  check("a support pressed before any skill isn't lost: the panel asks which skill", /Read Efficiency II/.test(l.text) && /Which skill is it in/.test(l.text), l.text);
  await shot("recording-which-skill");
  await click('.pickskill[data-name="Herald of Blood"]');
  check("picking the skill saves it there, and the next ones go there too", /Saved Efficiency II as a support for Herald of Blood/.test(await seen()) && /Supports go to Herald of Blood/.test(await seen()), await seen());
  await send("screen", { arg: JSON.stringify([{ text: "SWORD SLASH", x: 420, y: 250, w: 140, h: 20 }, { text: "Strike with your Sword. Fires a shockwave", x: 420, y: 290, w: 300, h: 16 }]) });
  await press();
  check("an attack without a gem is read from its tooltip and takes the supports", /Saved Sword Slash as a skill/.test(await seen()) && /Supports go to Sword Slash/.test(await seen()) && /Sword Slash no gem/.test(await seen()), await seen());
  await click("#undoRec");
  await click('.grant[data-name="Sword Slash"]');
  await send("screen", { arg: JSON.stringify(support("BRUTALITY II", 395)) });
  await press();
  check("or added with its button, and a support goes into it", /Saved Brutality II as a support for Sword Slash/.test(await seen()), await seen());
  await shot("recording-sword-slash");
  await click("#undoRec");
  await send("hover", { x: 300, y: 300, arg: GEM_HERALD_OF_BLOOD });
  await press();
  await send("hover", { x: 300, y: 400 });
  await send("readDelay", { arg: "900" });
  await send("screen", { arg: JSON.stringify(support("CLARITY II", 395)) });
  await press();
  check("a support press shows at once that it is being read", /Reading the support/.test(await seen()), await seen());
  await send("hover", { x: 300, y: 300, arg: GEM_BLOODIED_BLADE });
  await press();
  await sleep(1200);
  l = await look();
  check("a press made while a support is read isn't lost, and the support stays with its own skill", /Herald of Blood Lv 13 \u00b7 3\/3 Mysticism II \u00b7 Efficiency II \u00b7 Clarity II/.test(l.text) && /Supports go to Bloodied Blade/.test(l.text) && !/Reading the support/.test(l.text), l.text);
  await send("screen", { arg: JSON.stringify(support("PRECISION II", 395)) });
  await send("hover", { x: 300, y: 400 });
  await press();
  await send("escape");
  await sleep(1300);
  l = await look();
  check("ending while a support is being read still saves it", !l.recording && /Saved 3 skills, 3 supports/.test(l.text), l.text);
  await send("readDelay", { arg: "0" });
  await press();
  await click("#qGear");
  for (const [skill, sup] of [["Herald of Blood", "Efficiency II"], ["Herald of Blood", "Clarity II"]]) await click(`.rmsup[data-skill="${skill}"][data-sup="${sup}"]`);
  await click('.rmskill[data-skill="Sword Slash"]');
  await click('.rmskill[data-skill="Sword Slash"]');
  await send("escape");
  await sleep(300);

  console.log("\nEditing skills and supports");
  await send("hover", { x: 300, y: 800 });
  await press();
  await click("#qGear");
  await click('.rmsup[data-skill="Herald of Blood"]');
  check("a support can be removed", !/Mysticism II/.test(await seen()) && /Herald of Blood Lv 13 \u00b7 0\/3/.test(await seen()), await seen());
  await click('.addsup[data-skill="Herald of Blood"]');
  for (const k of ["m", "y", "s"]) await send("key", { arg: k });
  check("the picker filters known supports as you type", /Mysticism I\b/.test(await seen()), await seen());
  await shot("support-picker");
  await send("key", { arg: "ArrowDown" });
  await send("key", { arg: "Enter" });
  await sleep(150);
  check("arrow keys and Enter add the chosen support", /Herald of Blood Lv 13 \u00b7 1\/3 Mysticism II/.test(await seen()), await seen());
  await send("key", { arg: "Escape" });
  await click('.rmskill[data-skill="Herald of Blood"]');
  check("removing a skill asks first", /Remove\?/.test(await seen()) && /Herald of Blood/.test(await seen()));
  await click('.rmskill[data-skill="Herald of Blood"]');
  check("then removes it with its supports", !/Herald of Blood/.test(await seen()) && /Bloodied Blade/.test(await seen()), await seen());
  await send("escape");
  await sleep(300);

  console.log("\nThe gear screen records by itself");
  const profilePath = path.join(userData, "profile.json");
  const copies = () => send<{ keys: number; misses: number }>("copies");
  await send("hover", { x: 300, y: 800 });
  await press();
  const reader0 = await send<{ starts: number; stops: number }>("reader");
  await send("screen", { arg: "[]" });
  await click("#qGear");
  l = await look();
  const reader1 = await send<{ starts: number; stops: number }>("reader");
  check("opening the gear screen starts the screen reader, and nothing has been read", reader1.starts === reader0.starts + 1 && (await send<{ count: number }>("reads")).count === 0, { reader0, reader1 });
  await click(".rechint");
  l = await look();
  check("a click in the panel gives it focus", l.active === "panel" && l.recording, l);
  const c0 = await copies();
  await send("hover", { x: 700, y: 300, arg: MAGIC_RING });
  await sleep(100);
  await send("hotkey");
  await sleep(400);
  l = await look();
  const c1 = await copies();
  check("the hotkey with the panel focused saves what is under the cursor", /1 saved this time/.test(l.text) && l.recording, l.text.slice(0, 200));
  check("the panel gave focus back first, so the one copy keypress reached the game", l.active === "game" && c1.keys === c0.keys + 1 && c1.misses === c0.misses, { c0, c1, active: l.active });
  await shot("gear-hotkey-panel-focused");
  // The "+ support" box: typing in it must work, and the hotkey must neither be typed nor record.
  await click('.addsup[data-skill="Bloodied Blade"]');
  l = await look();
  check("the + support box takes focus so it can be typed in", l.active === "panel" && (await send<number>("count", { arg: "#pickInput" })) === 1, l);
  for (const k of ["m", "y"]) await send("key", { arg: k });
  const typedHotkey = await send<string>("key", { arg: "`" });
  check("typing works, and the hotkey character is not typed into it", typedHotkey === "my", typedHotkey);
  await send("hover", { x: 300, y: 300, arg: UNIQUE_BOOTS });
  const c2 = await copies();
  await send("hotkey");
  await sleep(300);
  l = await look();
  check("the hotkey while the box has the cursor saves nothing and sends no copy keypress", /1 saved this time/.test(l.text) && !/Bramblejack/.test(l.text) && (await copies()).keys === c2.keys && l.active === "panel", { l: l.text.slice(0, 200), c2, now: await copies() });
  await send("key", { arg: "Escape" });
  await sleep(300);
  l = await look();
  check("Esc in the box closes only the box, and the game gets focus back", l.recording && l.active === "game" && (await send<number>("count", { arg: "#pickInput" })) === 0, l);
  await send("hotkey");
  await sleep(400);
  l = await look();
  check("then the hotkey saves again", /Bramblejack/.test(l.text) && /2 saved this time/.test(l.text), l.text.slice(0, 250));
  // Leaving while a support is still being read. Herald of Blood is added for this, and removed again at the end, so the skills after this stay as they were.
  await send("hover", { x: 300, y: 300, arg: GEM_HERALD_OF_BLOOD });
  await press();
  await send("hover", { x: 300, y: 400 });
  await send("readDelay", { arg: "900" });
  await send("screen", { arg: JSON.stringify(support("CLARITY II", 395)) });
  await send("hotkey");
  await sleep(150);
  l = await look();
  check("a support press is being read", /Reading the support/.test(l.text), l.text.slice(0, 300));
  await click("#close");
  await sleep(1500);
  l = await look();
  check("closing with the button while it is read waits for it and saves it", !l.recording && /Saved 2 items, 1 skill, 1 support/.test(l.text) && (await send<{ stops: number }>("reader")).stops === reader1.stops + 1, l.text.slice(0, 200));
  check("and the support is in the profile", /Clarity II/.test(readFileSync(profilePath, "utf8")));
  await shot("gear-summary");
  await send("hover", { x: 300, y: 900 });
  await sleep(4400);
  check("the summary closes by itself", settled(await look(), false), await look());
  await send("hover", { x: 300, y: 800 });
  await press();
  await click("#qGear");
  await send("hover", { x: 300, y: 300, arg: GEM_HERALD_OF_BLOOD });
  await send("hotkey");
  await sleep(300);
  await send("hover", { x: 300, y: 400 });
  await send("screen", { arg: JSON.stringify(support("MYSTICISM II", 395)) });
  await send("hotkey");
  await sleep(150);
  await send("chord", { arg: "ctrl+h" });
  await sleep(1400);
  l = await look();
  check("going to History while a support is read saves it and ends the session, with no summary", !l.recording && /saved threads?/.test(l.text) && !/Saved 1 support/.test(l.text) && /Mysticism II/.test(readFileSync(profilePath, "utf8")), l.text.slice(0, 200));
  await send("escape");
  await sleep(200);
  await click("#qGear");
  await send("hover", { x: 300, y: 300, arg: GEM_HERALD_OF_BLOOD });
  await send("hotkey");
  await sleep(300);
  await send("hover", { x: 300, y: 400 });
  await send("readDelay", { arg: "600" });
  await send("screen", { arg: JSON.stringify(support("PRECISION II", 395)) });
  await send("hotkey");
  await sleep(100);
  await send("chord", { arg: "ctrl+n" });
  await sleep(1200);
  l = await look();
  check("a new thread ends the session too, and shows the empty question box", !l.recording && l.inputTop !== null && !/Thread/.test(l.text), l.text.slice(0, 200));
  await send("readDelay", { arg: "0" });
  await send("escape");
  await sleep(300);
  // Take Herald of Blood out again (two clicks: the first asks).
  await press();
  await click("#qGear");
  await click('.rmskill[data-skill="Herald of Blood"]');
  await click('.rmskill[data-skill="Herald of Blood"]');
  check("a skill can be removed on the gear screen (it asks first)", !/Herald of Blood/.test(await seen()), await seen());
  await send("escape");
  await sleep(300);
  // Looking and leaving changes nothing.
  await press();
  const quietBefore = readFileSync(profilePath, "utf8");
  await click("#qGear");
  await send("escape");
  await sleep(300);
  check("Esc after only looking closes with no summary and changes nothing", settled(await look(), false) && readFileSync(profilePath, "utf8") === quietBefore, await look());
  // The idle timeout.
  await send("recordIdle", { arg: "900" });
  await press();
  await click("#qGear");
  await sleep(1400);
  check("the idle timeout ends the session and closes the panel", settled(await look(), false) && !(await look()).recording, await look());
  await send("recordIdle", { arg: "120000" });
  const reader2 = await send<{ starts: number; stops: number }>("reader");
  check("the screen reader stops whenever the screen closes", reader2.starts - reader2.stops === reader0.starts - reader0.stops, { reader0, reader2 });

  console.log("\nHistory resumes a thread in one step");
  await send("ai", { arg: "on" });
  await send("hover", { x: 300, y: 800 });
  await press();
  await newThread();
  await askScripted("alpha question", "**Alpha answer.**");
  await newThread();
  await askScripted("beta question", "**Beta answer.**");
  await send("fill", { arg: "half typed" });
  await click("#qHist");
  l = await look();
  const rowOf = (word: string) => send<string>("evalJs", { arg: `[...document.querySelectorAll(".hrow")].find((r) => r.textContent.includes("${word}"))?.dataset.id` });
  const alpha = await rowOf("alpha question");
  const beta = await rowOf("beta question");
  check("the list shows the threads, the first row highlighted, no intermediate view to come", !!alpha && !!beta && (await send<string>("evalJs", { arg: `document.querySelector(".hrow.on")?.dataset.id` })) === beta, { alpha, beta });
  await shot("history-list");
  await click(`.hrow[data-id="${alpha}"]`);
  l = await look();
  const boxValue = () => send<string>("evalJs", { arg: `document.getElementById("question").value` });
  check("a click on a row goes straight to the main panel with that thread resumed", /Alpha answer/.test(l.text) && /Thread \u00b7 1 question/.test(l.text) && !/Beta answer/.test(l.text) && (await send<number>("count", { arg: ".hrow, #cont, #histFilter" })) === 0, l.text.slice(0, 300));
  check("the cursor is in the box and the unsent text is still there", l.inputFocused && (await boxValue()) === "half typed", { focused: l.inputFocused, value: await boxValue() });
  check("the thread is scrolled to its end", !l.thread || l.thread.scrollTop + l.thread.clientHeight >= l.thread.scrollHeight - 24, l.thread);
  await shot("history-resumed");
  await send("ask", { arg: "and a follow-up" });
  await sleep(400);
  check("and it can be continued from there", /Thread \u00b7 2 questions/.test((await look()).text), (await look()).text.slice(0, 200));
  await send("fill", { arg: "" });
  await click("#qHist");
  const order = await send<string[]>("evalJs", { arg: `[...document.querySelectorAll(".hrow")].map((r) => r.dataset.id)` });
  await send("key", { arg: "ArrowDown" });
  const second = await send<string>("evalJs", { arg: `document.querySelector(".hrow.on")?.dataset.id` });
  check("the arrow keys move the highlight", second === order[1] && order.length >= 2, { order, second });
  await send("key", { arg: "Enter" });
  await sleep(200);
  l = await look();
  check("Enter on the highlighted row resumes that thread on the main panel", l.inputFocused && (await send<number>("count", { arg: ".hrow" })) === 0 && /Beta answer/.test(l.text) && !/follow-up/.test(l.text), l.text.slice(0, 300));
  await click("#qHist");
  await send("evalJs", { arg: `(() => { const f = document.getElementById("histFilter"); f.value = "beta"; f.dispatchEvent(new Event("input", { bubbles: true })); })()` });
  await send("key", { arg: "Enter" });
  await sleep(200);
  l = await look();
  check("the filter narrows the list and Enter picks the first match", /Beta answer/.test(l.text) && !/Alpha answer/.test(l.text), l.text.slice(0, 300));
  await click("#qHist");
  await send("escape");
  await sleep(150);
  l = await look();
  check("Esc from the list returns to where the player was, thread intact", l.open && l.inputTop !== null && /Beta answer/.test(l.text), l.text.slice(0, 200));
  await send("escape");
  await sleep(300);

  console.log("\nThe gem card");
  await send("hover", { x: 300, y: 300, arg: GEM_HERALD_OF_BLOOD });
  await press();
  await newThread(); // the gem was copied on this opening, so it stays; the questions before it go
  l = await look();
  check("a gem is a chip, and not a broken item", /Herald of Blood/.test(l.text) && !/not found/i.test(l.text), l.text);
  await send("ask", { arg: "" });
  await sleep(300);
  l = await look();
  check("Enter shows the gem card: level, quality, reservation, sockets", /Skill gem/.test(l.text) && /13 level/.test(l.text) && /\+5% quality/.test(l.text) && /30 Spirit reserved/.test(l.text) && /3 support sockets/.test(l.text) && /Add to my skills/.test(l.text), l.text);
  check("with no mods or comparison", !/Best upgrade/i.test(l.text) && !/Show all/.test(l.text));
  await shot("gem-card");
  await click("#addGem");
  check("Add to my skills saves it", /Saved\./.test(await seen()) && /Update saved skill/.test(await seen()), await seen());
  await askScripted("what supports for this", "**Efficiency.**");
  const gemPrompt = await send<string>("prompt");
  check("the model gets the gem's details and description", /Herald of Blood \(skill gem\)/.test(gemPrompt) && /Description: While active, Bleeding/.test(gemPrompt) && /Skills the player recorded/.test(gemPrompt) && /Bloodied Blade \(level 14/.test(gemPrompt), gemPrompt.slice(0, 600));
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: GEM_SUPPORT_EFFICIENCY_II });
  await press();
  await send("ask", { arg: "" });
  await sleep(300);
  l = await look();
  check("a support's card offers each saved skill", /Support gem/.test(l.text) && /Add to:/.test(l.text) && /Bloodied Blade \(has it\)/.test(l.text) && /Herald of Blood/.test(l.text), l.text);
  await shot("gem-card-support");
  await click('.addTo[data-skill="Herald of Blood"]');
  check("and adds it to the one picked", /Herald of Blood \(has it\)/.test(await seen()), await seen());
  await send("clickGame");
  await sleep(300);
  await press();
  await click("#qGear");
  check("it shows in the list", /Herald of Blood Lv 13 \u00b7 1\/3 Efficiency II/.test(await seen()), await seen());
  await send("escape");
  await sleep(300);

  console.log("\nEnter with an empty box");
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_SIMPLE });
  await press();
  await send("ask", { arg: "" });
  await sleep(300);
  l = await look();
  check("shows the item card, best upgrade and a comparison with the saved weapon", /Morbid Saw/.test(l.text) && /best upgrade/i.test(l.text) && /vs Morbid Saw.*Weapon \(set 1\)/.test(l.text) && /DPS/.test(l.text) && /Wearing this\?/.test(l.text), l.text);
  check("with no AI involved", !/Yes\./.test(l.text));
  await shot("peek-upgrade");
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  await send("ask", { arg: "" });
  await sleep(300);
  l = await look();
  check("the item that is already worn gets no comparison", /Wearing this \(Weapon \(set 1\)\)/.test(l.text) && !/\bWorn\b.*DPS/.test(l.text), l.text);
  check("a card with more mods shows the top ones and offers the rest", /Show all \d+ mods/.test(l.text), l.text);
  await shot("peek-top-mods");
  await click(".showall");
  l = await look();
  check("Show all expands it", /Show fewer/.test(l.text) && /Unrevealed/.test(l.text), l.text);
  await shot("peek-all-mods");
  await send("clickGame");
  await sleep(300);

  console.log("\nAnswers with components");
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_SIMPLE });
  await press();
  await send("reply", { arg: COMPARE_ANSWER });
  await send("ask", { arg: "is this better than mine" });
  await sleep(12);
  l = await look();
  check("while streaming no raw marker shows", !l.text.includes("[["), l.text);
  await sleep(500);
  l = await look();
  check("the comparison and the card are drawn from engine data", /This\s+Worn/.test(l.text) && /Morbid Saw/.test(l.text) && /DPS/.test(l.text) && /Show all|Rippled|Physical/.test(l.text), l.text);
  check("unknown components and refs are dropped quietly", !l.text.includes("[[") && !/ring9|chart/.test(l.text), l.text);
  check("the verdict is plain text", /Yes: more DPS\./.test(l.text) && !l.text.includes("**"), l.text);
  const told = await send<string>("prompt");
  check("the model got the engine's comparison and the slot ids", /<comparison>/.test(told) && /weapon1/.test(told) && /DPS:/.test(told) && /Slot ids that hold recorded gear/.test(told), told.slice(0, 300));
  check("the Game data source is plain text and the wiki page is a link", l.sourceLinks.join(",") === "Efficiency II" && /Game data/.test(l.sourceText) && /Wiki text: poe2wiki\.net/.test(l.sourceText), { links: l.sourceLinks, text: l.sourceText });
  await shot("answer-components");
  await send("clickGame");
  await sleep(300);

  console.log("\nLong answers");
  await press();
  await newThread();
  l = await look();
  const boxTop = l.bounds.y + l.inputTop!;
  const edge = l.bounds.y + l.bounds.height;
  l = await askScripted("how does glory work", `**Short.**\n\n${lines(8)}`);
  check("the question box stays put beside the icon while the answer grows", Math.abs(l.bounds.y + l.inputTop! - boxTop) <= 30, { before: boxTop, after: l.bounds.y + l.inputTop! });
  check("a medium answer fits fully: the window is as tall as its content and nothing scrolls", l.thread !== null && l.thread.scrollHeight <= l.thread.clientHeight + 2 && Math.abs(l.contentHeight - l.bounds.height) <= 4 && !l.moreHint, l);
  await shot("answer-medium");
  l = await askScripted("tell me everything about glory", `**Long.**\n\n${lines(140)}`, 1200);
  const limit = Math.round(l.workArea.height * 0.8);
  check("a very long answer stops at the limit", Math.abs(l.bounds.height - limit) <= 2, { h: l.bounds.height, limit });
  check("the box and quick row stay visible, the conversation scrolls", l.inputTop !== null && l.inputTop >= 0 && l.inputBottom! < l.bounds.height && l.thread!.scrollHeight > l.thread!.clientHeight + 50, l);
  check("it follows the text while the player is at the bottom", l.thread!.scrollTop + l.thread!.clientHeight >= l.thread!.scrollHeight - 30, l.thread);
  await send("scroll", { arg: "top" });
  await sleep(150);
  l = await look();
  check("scrolled up, a hint says there is more below", l.moreHint, l);
  await shot("answer-very-long");
  await askScripted("and now something short", "**OK.**");
  // The window resizes after the answer lands: wait for it rather than a fixed delay (a loaded machine is slower).
  l = await until((x) => x.bounds.height < limit - 300 && /OK\./.test(x.text), 30_000);
  check("the window shrinks again after a short answer", l.bounds.height < limit - 300 && l.bounds.height > 150, { h: l.bounds.height, limit });
  await click("#newThread");
  await sleep(300);
  l = await look();
  check("and is back exactly where it was, beside the icon", Math.abs(l.bounds.y + l.bounds.height - edge) <= 1, { before: edge, after: l.bounds.y + l.bounds.height });
  const spot = l.bounds;
  await click("#qHist");
  await sleep(400);
  const tall = (await look()).bounds.height;
  await send("escape");
  await sleep(400);
  l = await look();
  check("opening and leaving history puts the panel back in the same place", tall > spot.height && l.bounds.x === spot.x && l.bounds.y === spot.y && l.bounds.height === spot.height, { tall, before: spot, after: l.bounds, text: l.text.slice(0, 80) });
  await send("clickGame");
  await sleep(300);

  console.log("\nAnswers from before");
  await press();
  await click("#qHist");
  await click('.hrow[data-id="t1"]');
  l = await look();
  check("a past answer renders as structured text", /Efficiency II/.test(l.text) && !l.text.includes("**") && !l.text.includes("|---"), l);
  await shot("answer");
  await send("escape");
  await sleep(200);
  await send("clickGame");
  await sleep(300);

  console.log("\nAfter a restart");
  await stop();
  const line = (text: string, i: number) => `2026/12/14 20:0${i}:00 1 abc [INFO Client 1] : ${text}\n`;
  appendFileSync(
    env.POE2_CLIENT_LOG!,
    ["Friend has joined the area.", "Nadoros (Master at Arms) is now level 58", "Friend (Shaman) is now level 59", "Nadoros (Master at Arms) is now level 59", "Friend (Shaman) is now level 60"].map(line).join(""),
  );
  await start();
  await send("hover", { x: 300, y: 300 });
  await press();
  await click("#qGear");
  l = await look();
  check("recorded gear is still there", /Morbid Saw/.test(l.text) && /Grim Shell/.test(l.text), l);
  check("and so are the skills and supports, after a party member's level-up lines", /Bloodied Blade Lv 14 \u00b7 4\/4 Efficiency II/.test(l.text) && /Herald of Blood Lv 13 \u00b7 1\/3 Efficiency II/.test(l.text), l.text);
  check("the character is the player, not the party member", /Nadoros, level 59 Master at Arms/.test(l.text), l);
  await shot("gear-after-restart");
  await send("escape");
  await sleep(300);
  await send("ai", { arg: "on" });
  await press();
  await askScripted("which skills do I have", "**OK.**");
  const skillsPrompt = await send<string>("prompt");
  check("after a restart the model still gets the skills and their supports", /Bloodied Blade \(level 14/.test(skillsPrompt) && /supports Efficiency II, Precision II, Thornskin II, Bleed I, no free support sockets/.test(skillsPrompt), skillsPrompt.slice(0, 700));
  await sleep(5200);
  await send("clickGame");
  await sleep(300);
  await press();
  await click("#qHist");
  await click('.hrow[data-id="t1"]');
  l = await look();
  check("history still has the old answers (a file without components loads)", /Efficiency II/.test(l.text), l.text.slice(0, 200));
  await send("escape");
  await sleep(200);
  await press();
  await click("#qHist");
  const saved = JSON.parse(readFileSync(path.join(userData, "history.json"), "utf8")) as { threads: Array<{ id: string; turns: Array<{ a: string; components?: Record<string, unknown> }> }> };
  const thread = saved.threads.find((t) => t.turns.some((x) => x.a.includes("[[compare")));
  const comps = thread?.turns.find((x) => x.a.includes("[[compare"))?.components;
  check("the saved turn carries its component data, small", !!comps && Object.keys(comps).join() === "compare:hovered,weapon1,item:hovered" && JSON.stringify(comps).length < 5000, comps && Object.keys(comps));
  await click(`.hrow[data-id="${thread?.id}"]`);
  l = await look();
  check("an old answer still draws its components after a restart", /This\s+Worn/.test(l.text) && !l.text.includes("[["), l.text.slice(0, 300));
  await shot("answer-from-history");

  console.log("\nA crowded list");
  const profileFile = path.join(userData, "profile.json");
  const before = readFileSync(profileFile, "utf8");
  await stop();
  let crowded = createProfile("Nadoros", "Master at Arms", 59);
  const supports = ["Efficiency II", "Precision II", "Clarity II", "Direstrike II", "Vitality II"];
  const skillNames = ["Bloodied Blade", "Herald of Blood", "Lunging Assault", "Whirling Slash", "War Banner", "Stampede", "Perfect Strike", "Hammer of the Gods", "Rolling Slam"];
  for (const [i, name] of skillNames.entries()) {
    crowded = saveSkill(crowded, fakeSkill(name, 8 + i), Date.now()).profile;
    for (const sup of supports.slice(0, i % 3 === 0 ? 5 : i % 3 === 1 ? 3 : 4)) crowded = addSupport(crowded, name, sup, Date.now());
  }
  writeFileSync(profileFile, serialize(crowded));
  await start();
  await press();
  await click("#qGear");
  l = await look();
  check("nine skills with up to five supports stay readable: all shown, the panel fits the screen", skillNames.every((n) => l.text.includes(n)) && l.bounds.height <= l.workArea.height * 0.8 + 2, { h: l.bounds.height, max: l.workArea.height * 0.8 });
  await shot("gear-and-gems-crowded");
  await stop();
  writeFileSync(profileFile, before);
  await start();
  await stop();
  await start();
  await press();
  await click("#qGear");
  check("and after another restart", /Morbid Saw/.test((await look()).text));
  await send("escape");
  await sleep(300);

  console.log("\nWhere the player is");
  // The simulated log, with the real clock so "entered 4 min ago" can be checked. Decision 0023.
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = (minAgo: number) => {
    const d = new Date(Date.now() - minAgo * 60_000);
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };
  const row = (minAgo: number, rest: string) => `${stamp(minAgo)} 1234567 abc ${rest}\n`;
  const sessionStart = (minAgo: number) => row(minAgo, "[INFO Client 1] [HTTP2] User agent: PoE poe2_production/tags/1.0.0b Windows x64");
  const move = (minAgo: number, level: number, id: string, name: string) =>
    row(minAgo, `[DEBUG Client 1] Generating level ${level} area "${id}" with seed 1`) + row(minAgo, "[INFO Client 1] [SCENE] Set Source [(null)]") + row(minAgo, `[INFO Client 1] [SCENE] Set Source [${name}]`);
  const slain = (minAgo: number, name: string) => row(minAgo, `[INFO Client 1] : ${name} has been slain.`);
  const logFile = env.POE2_CLIENT_LOG!;
  const promptAfter = async (question: string): Promise<string> => {
    await askScripted(question, "**OK.**");
    return send<string>("prompt");
  };
  const reopen = async (): Promise<void> => {
    await send("ai", { arg: "on" });
    await send("clickGame");
    await sleep(300);
    await press();
  };

  await stop();
  appendFileSync(logFile, sessionStart(30) + move(20, 64, "G6_town", "All That Remains") + move(4, 61, "G6_1", "Corrupted Expanse") + slain(3, "Nadoros") + slain(2, "Friend") + slain(1, "Nadoros"));
  await start();
  await reopen();
  let placePrompt = await promptAfter("who is the boss here");
  check(
    "after a restart the model is told the area, how long ago, where they were before and their own deaths",
    placePrompt.includes("<place>\nThe player is in Corrupted Expanse (Act 6, area level 61), entered 4 min ago. Before that: All That Remains (town).") && placePrompt.includes(" The player has died 2 times here this session.\n"),
    placePrompt.slice(0, 500),
  );
  check("with the rule for using it", /Never open an answer with where the player is/.test(placePrompt) && /ignore it for everything else/.test(placePrompt));
  check("and the log says which area it found", /"event":"place"[^\n]*"id":"G6_1"/.test(output), output.slice(-400));

  appendFileSync(logFile, move(0, 3, "G1_3", "Mud Burrow"));
  placePrompt = await promptAfter("and now who is the boss here");
  check("moving while the app runs: the next question has the new area and the old ones behind it", /The player is in Mud Burrow \(Act 1, area level 3\), entered less than a minute ago\. Before that: Corrupted Expanse, and earlier All That Remains \(town\)\./.test(placePrompt), placePrompt.slice(0, 500));
  await sleep(300);
  const placeHistory = JSON.parse(readFileSync(path.join(userData, "history.json"), "utf8")) as { threads: Array<{ turns: Array<{ q: string; area?: string }> }> };
  const placeTurns = placeHistory.threads.flatMap((t) => t.turns).filter((t) => /who is the boss here/.test(t.q));
  check("each question is saved with the area it was asked in", placeTurns.map((t) => t.area).sort().join() === "Corrupted Expanse,Mud Burrow", placeTurns);
  await send("escape");
  await sleep(300);
  await send("clickGame");
  await sleep(300);
  await press();
  await click("#qHist");
  l = await look();
  check("the history list shows the area where there is no item", /Mud Burrow \u00b7 2 questions/.test(l.text), l.text.slice(0, 300));
  await send("escape");
  await send("escape");

  await stop();
  await start();
  await reopen();
  placePrompt = await promptAfter("where do I go next");
  check("a second restart still has the right area", /The player is in Mud Burrow \(Act 1, area level 3\)/.test(placePrompt), placePrompt.slice(0, 400));

  appendFileSync(logFile, sessionStart(0));
  placePrompt = await promptAfter("who is the boss here");
  check("a new game session clears it while the app runs: nothing is said about an area", !placePrompt.includes("<place>") && !placePrompt.includes("Mud Burrow"), placePrompt.slice(0, 400));
  await stop();
  await start();
  await reopen();
  placePrompt = await promptAfter("who is the boss here");
  check("and after a restart the older session's area is not presented as current", !placePrompt.includes("<place>") && !placePrompt.includes("Mud Burrow"), placePrompt.slice(0, 400));

  appendFileSync(logFile, move(0, 1, "G1_1", "The Riverbank"));
  placePrompt = await promptAfter("who is the boss here");
  check("the first area of the new session is picked up", /The player is in The Riverbank \(Act 1, area level 1\)/.test(placePrompt) && !/Before that/.test(placePrompt), placePrompt.slice(0, 400));

  // A log that is replaced by a longer one while the app runs (rotated), then truncated.
  writeFileSync(logFile, sessionStart(0) + "x".repeat(20000) + "\n" + move(0, 13, "G2_6", "Valley of the Titans") + move(0, 1, "G1_1", "The Riverbank") + move(0, 2, "G1_2", "Clearfell"));
  placePrompt = await promptAfter("where do I go next");
  check("a rotated log is read again from its start", /The player is in Clearfell \(Act 1, area level 2\)[^\n]*Before that: The Riverbank, and earlier Valley of the Titans\.[^\n]*Connects to: [^\n]*Mud Burrow/.test(placePrompt), placePrompt.slice(0, 500));
  writeFileSync(logFile, sessionStart(0) + move(0, 15, "G1_town", "Clearfell Encampment"));
  placePrompt = await promptAfter("where do I go next");
  check("a truncated log is read again too", /The player is in Clearfell Encampment \(Act 1, town, area level 15\)/.test(placePrompt) && !/Valley/.test(placePrompt), placePrompt.slice(0, 500));
  await marketChecks();
  await priceCheckChecks();
  await tradeChecks();
  await leftOffChecks();

  // Back to the state the icon checks expect: a fresh app with the panel open on the gear view.
  await stop();
  await start();
  await press();
  await click("#qSettings");

  await iconChecks({ send, sleep, check, look, press, click, out, restart: async () => { await stop(); await start(); } });

  console.log("\nEval runner (Electron entry, fake model)");
  // Runs in its own throwaway profile. It must start, answer from the scripted model, write a report, open no window and leave no app files behind.
  const evalData = path.join(out, "eval-userdata");
  const evalOut = path.join(out, "eval-report");
  mkdirSync(evalData, { recursive: true });
  const evalRun = await new Promise<{ code: number | null; text: string }>((resolve) => {
    const child = spawn(electron, [path.join(root, "out", "eval-electron.cjs"), "--fake", "--cases", "data-war-banner-spirit,meta-best-class", "--out", evalOut], { env: { ...env, POE2C_USER_DATA: evalData, POE2C_ROOT: root }, stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    child.stdout.on("data", (d: Buffer) => (text += d.toString()));
    child.stderr.on("data", (d: Buffer) => (text += d.toString()));
    const timer = setTimeout(() => child.kill(), 60_000);
    child.on("exit", (code) => (clearTimeout(timer), resolve({ code, text })));
  });
  check("the eval entry runs and exits cleanly", evalRun.code === 0, evalRun.text.slice(-300));
  check("it writes a report", existsSync(path.join(evalOut, "report.md")) && existsSync(path.join(evalOut, "report.json")));
  const left = readdirSync(evalData).filter((f) => /^(settings|history|profile|costs|anthropic-key|openai-key)|logs/.test(f));
  check("it writes no app settings, history, profile, cost, key or log files", left.length === 0, left);

  console.log("\nErrors");
  const errors = output.split("\n").filter((x) => /uncaughtException|unhandledRejection|ui:error|ui:rejection|hotkeyFailed|rendererGone/.test(x));
  check("no errors in the app log", errors.length === 0, errors);
}

let crash: unknown;
await main().catch((err: unknown) => (crash = err));
writeFileSync(path.join(out, "output.log"), output);
app!.kill();
if (crash) console.error(crash);
console.log(`\n${total - failed}/${total} passed. Screenshots and log: ${out}`);
process.exit(crash || failed ? 1 : 0);
