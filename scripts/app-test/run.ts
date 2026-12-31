// App test: runs the real app and panel in a hidden window with a simulated desktop (src/app/testPlatform.ts) and
// a throwaway profile. It never touches the mouse, keyboard, clipboard, focus or a running game, so it's safe to
// run while playing. Run: npm run test:app. Screenshots and the app's output land in app-test-out/.
//
// What it can't cover: whether PoE2 itself answers the copy keypress, real window focus, and fullscreen behaviour.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { GEM_HERALD_OF_BLOOD, GEM_SUPPORT_EFFICIENCY_II } from "../../src/engine/gem/fixtures";
import { DIVINE_ORB, FIXTURE_FOLDERS, NORMAL_IRON_RING, writeFixtureFolder } from "../../src/engine/filter/fixtures";
import { createProfile, serialize } from "../../src/engine/profile";
import { MAGIC_RING, RARE_HELM, RARE_SWORD_ADVANCED, RARE_SWORD_SIMPLE, RARE_VEST, UNIQUE_BOOTS } from "../../src/engine/item/fixtures";
import { readZip } from "../../src/app/report/zip";
import { iconChecks } from "./iconChecks";
import { capScenario, layoutScenario, sweepScenario, type LayoutContext, type LayoutLook } from "./layoutChecks";

const root = path.resolve(import.meta.dirname, "../..");
/** A constructed magic flask (scripts/examples), the item of the maintainer's first report. */
/** A made-up ring with the mods of a real report (its resistances are in the implicit, an explicit line and a desecrated one). */
const RING_FIXTURE = `Item Class: Rings
Rarity: Rare
Test Band
Prismatic Ring
--------
Requirements:
Level: 70
--------
Item Level: 76
--------
{ Implicit Modifier — Elemental, Resistance }
+9(7-10)% to all Elemental Resistances (implicit)
--------
{ Prefix Modifier "Flaring" (Tier: 3) — Damage, Elemental, Cold, Attack }
Adds 15(13-17) to 24(22-27) Cold damage to Attacks
{ Prefix Modifier "Mindful" (Tier: 6) — Mana }
+86(80-89) to maximum Mana
{ Prefix Modifier "Frosted" (Tier: 6) — Damage, Elemental, Cold }
9(8-10)% increased Cold Damage
{ Suffix Modifier "of Recovery" (Tier: 6) — Mana }
10(9-11)% increased Mana Regeneration Rate
{ Suffix Modifier "of Resistance" (Tier: 2) — Elemental, Resistance }
+14(13-15)% to all Elemental Resistances
{ Desecrated Suffix Modifier "of the Tempest" (Tier: 4) — Elemental, Lightning, Resistance }
+28(26-30)% to Lightning Resistance`;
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
  JSON.stringify({ version: 1, threads: [
      { id: "t1", created: Date.now(), updated: Date.now(), turns: [{ q: "does efficiency 2 work on war banner", a: ANSWER, at: Date.now() }] },
      // Saved before several items: one item at a time, its name and facts on the thread.
      // Saved before price checks left the threads: a price check as a turn, with its card.
      { id: "oldprice", created: Date.now() - 9000, updated: Date.now() - 9000, items: [{ ref: "item1", name: "Old Sword", rarity: "Rare" }],
        turns: [{ q: "Price check: [Old Sword]", a: "**Start with maximum Life.**\n\n[[market:p1]]", at: Date.now() - 9000, segs: [{ t: "Price check: " }, { item: "item1" }], items: [{ ref: "item1", at: 0 }],
          components: { "market:p1": { type: "market", name: "Old Sword", slot: "Two Hand Sword", category: "Two Hand Sword", gameVersion: "1.0.0", loosen: ["Drop the last filter"], notes: [], rows: [{ text: "+# to maximum Life", min: 60, need: "must", basis: "item", top: 79, tier: 2, tierCount: 6, current: 70, range: [60, 79] }] } } }] },
      // Started from a price check (the one-day price view): its first turn carries what the model read apart from what the player saw.
      { id: "oldcontext", created: Date.now() - 9500, updated: Date.now() - 9500, items: [{ ref: "item1", name: "Old Helm", rarity: "Rare" }],
        turns: [{ q: "Price check: [Old Helm]", a: "**Start with maximum Life.**\n\n[[market:p1]]", context: "The player price checked Old Helm.", at: Date.now() - 9500, segs: [{ t: "Price check: " }, { item: "item1" }], items: [{ ref: "item1", at: 0 }],
          components: { "market:p1": { type: "market", name: "Old Helm", slot: "Helmet", category: "Helmet", gameVersion: "1.0.0", loosen: [], notes: [], rows: [{ text: "+# to maximum Life", min: 60, need: "must", basis: "item", top: 79, tier: 2, tierCount: 6, current: 70, range: [60, 79] }] } } },
          { q: "is that a fair price", a: "It is a **fair price**.", at: Date.now() - 9400 }] },
      { id: "legacy", item: "Old Sword", facts: "LEGACY SWORD FACTS", created: Date.now() - 5000, updated: Date.now() - 5000, turns: [{ q: "legacy question", a: "**Old.**", at: Date.now() - 5000 }] },
    ],
  }),
);

const env: NodeJS.ProcessEnv = { ...process.env, POE2C_APP_TEST: "1", POE2C_USER_DATA: userData, POE2_CLIENT_LOG: path.join(out, "Client.txt") };
for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY"]) delete env[key];

let app: ChildProcess;
/** Extra command-line switches for the next start (a scale factor, for the fractional-scaling checks). */
let extraArgs: string[] = [];
let output = "";
const replies = new Map<number, (m: { result?: unknown; error?: string }) => void>();

/** Start the app and wait until it's ready. Later starts keep the profile, like a player reopening it. */
async function start(): Promise<void> {
  const from = output.length;
  app = spawn(electron, [root, ...extraArgs], { env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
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
  /** The question box as plain text (an item as its name in brackets), its height, and its tokens. */
  boxText: string | null;
  boxHeight: number | null;
  tokens: { name: string; cls: string; w: number; h: number }[];
  /** The titles of the clickable sources under the answers, and all the source text. */
  sourceLinks: string[];
  sourceText: string;
}
const look = () => send<Look>("look");
/** The tooltips of the quick row's buttons, which is where the shortcuts are written. */
const quickTitles = (): Promise<string> => send<string>("evalJs", { arg: `[...document.querySelectorAll(".qbtn")].map((b) => b.title).join(" | ")` });
/** The quick row is one line: every button of it sits on the same line. */
const quickOneLine = (): Promise<boolean> => send<boolean>("evalJs", { arg: `(() => { const tops = [...document.querySelectorAll(".qbtn")].filter((b) => !b.hidden).map((b) => Math.round(b.getBoundingClientRect().top)); return tops.length > 0 && Math.max(...tops) - Math.min(...tops) < 4; })()` });
const press = async () => {
  await send("hotkey");
  await sleep(250);
};
/** Only this item in the box, and a thread of its own: what the older steps that look at one item assume. */
const only = async (item: string, x = 300, y = 300) => {
  await send("box", { arg: "clear" });
  await send("chord", { arg: "ctrl+n" });
  await sleep(150);
  await send("hover", { x, y, arg: item });
  await press();
};
/**
 * A click on the companion icon: the panel opens where it was left (the hotkey opens a new thread). First the game becomes the active window (the icon
 * only shows then), unless the panel is up and should be closed.
 */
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
/** The cursor over the panel, with nothing under it. */
const overPanel = async () => {
  const b = (await look()).bounds;
  await send("hover", { x: b.x + 30, y: b.y + 30 });
};
/** The hotkey with the cursor over the panel: it closes at once. */
const pressClose = async () => {
  await overPanel();
  await press();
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
  await send("replyClear");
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
  writeFileSync(profileFile, serialize(createProfile("Brannoch", "Duelist", 64)));
  await start();
  // The helmet under the cursor is the item in the question, and so the baseline of the search.
  await only(MARKET_HELM, 300, 800);
  let l = await askScripted("I need a new helmet", marketReply(`{"slot":"helmet",${MARKET_STATS},"budget_amount":2,"budget_currency":"Divine Orb"}`), 600);
  check("the card shows the category, level, base type and max price", /Helmet/.test(l.text) && /Level \u2264 64/.test(l.text) && /armour\/evasion/.test(l.text) && /Max price 2 Divine Orb/.test(l.text), l.text.slice(0, 400));
  check("it lists stat rows with a minimum, and the attached item's value", /\+# to maximum Life/.test(l.text) && /\u2265 \d+/.test(l.text) && /this item: 78/.test(l.text) && /this item: 22/.test(l.text), l.text.slice(0, 700));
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
  check("the hotkey over an item still captures it, and the card stays on screen with it as a token", l.open && l.active === "panel" && l.tokens.length === 1 && /Morbid Saw/.test(l.text) && /Level \u2264 64/.test(l.text) && /\+# to maximum Life/.test(l.text), l.text.slice(0, 400));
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

  console.log("\nMarket filters: a better one than the attached item");
  await only(RARE_SWORD_SIMPLE, 300, 800);
  l = await askScripted("find me a better one", marketReply(`{"stats":["physical damage","attack speed","critical"]}`, "**Search two-hand swords above this one.**"), 600);
  check("with a sword attached and no slot named, the card is for that sword's class", /Two Hand Sword/.test(l.text) && !/Level unknown/.test(l.text) && !/nothing to compare with/.test(l.text), l.text.slice(0, 500));
  check("and its rows are measured against the sword", /this item: (none|\d)/.test(l.text), l.text.slice(0, 700));
  await shot("market-card-sword");
  const swordPrompt = await send<string>("prompt");
  check("the model got the sword's facts", /<item ref="item1"[\s\S]*Morbid Saw/.test(swordPrompt) && !/<comparison>/.test(swordPrompt), swordPrompt.slice(0, 400));
  await send("clickGame");
  await sleep(300);
  await send("escape");
  await sleep(300);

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
  await send("hover", { x: 300, y: 800 });
  await press();
  l = await askScripted("ring with fire res under 2 divine", marketReply(`{"slot":"ring","stats":["life","fire res","cold res"],"budget_amount":2,"budget_currency":"Divine Orb"}`, "**Search a ring with life and resistances, under 2 Divine.**"), 600);
  check("without a profile the card still works, and says the level is unknown", /Ring/.test(l.text) && /Max price 2 Divine Orb/.test(l.text) && /Level unknown/.test(l.text) && !/Level \u2264/.test(l.text), l.text.slice(0, 500));
  check("and has no comparison with an item it doesn't have, and says so", !/this item:/.test(l.text) && /nothing to compare with/.test(l.text), l.text.slice(0, 700));
  await shot("market-card-no-profile");
  await send("escape");
  await sleep(300);
  await stop();
  writeFileSync(profileFile, keep);
  await start();
}

/** The price check (decision 0026): the hovered item as a Market card, answered with no model call. */
async function priceCheckChecks(): Promise<void> {
  console.log("\nPrice check");
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  check("the panel has no Price check button, and Ctrl+P does nothing in it", !/Price check/.test((await look()).text) && (await send("chord", { arg: "ctrl+p" })) === false, (await look()).text.slice(0, 200));
  await send("escape");
  await sleep(300);
  await only(RARE_HELM);
  let l = await look();
  check("still no button or key when an item is hovered: a price check is asked for in words", !/Price check/.test(l.text), l.text.slice(0, 300));
  await send("ask", { arg: "price check" });
  await sleep(400);
  l = await look();
  check("the card shows straight away, from the engine", /Doom Crown price check/.test(l.text) && /total maximum Life/.test(l.text) && /\+#% to Fire Resistance/.test(l.text), l.text.slice(0, 500));
  check("each row has the item's own roll and the tier, and a minimum at or below it", /this item: 78/.test(l.text) && /\u2265 70/.test(l.text) && /rolled 22 of 21\u201325/.test(l.text), l.text.slice(0, 600));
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
  check("Copy works on it too", (await send<string>("copiedText")) === "total maximum Life");
  await send("escape");
  await sleep(300);
  check("Esc closes it", settled(await look(), false), await look());

  await only(RARE_SWORD_ADVANCED);
  await send("ask", { arg: "pc" });
  await sleep(400);
  l = await look();
  check("a weapon shows its DPS and names the roll that has two numbers", /\d+(\.\d)? DPS \(all physical\)/.test(l.text) && /Also rolls, no minimum .*Adds 9 to 15 Physical Damage/.test(l.text), l.text.slice(0, 700));
  await shot("price-check-weapon");
  await send("escape");
  await sleep(300);

  await only(UNIQUE_BOOTS);
  await send("ask", { arg: "price check" });
  await sleep(400);
  l = await look();
  check("a unique is searched by name", /Search by name: Bramblejack/.test(l.text) && (await send<number>("count", { arg: ".mkt-name .mcopy" })) === 1, l.text.slice(0, 400));
  await shot("price-check-unique");
  await send("escape");
  await sleep(300);

  await only(MAGIC_RING);
  await newThread(); // the cards above would be counted
  await send("ask", { arg: "price check" });
  await sleep(400);
  l = await look();
  check("a magic item gets a card: its base type and its modifiers to copy", /Search for: Iron Ring/.test(l.text) && /\+# to Dexterity/.test(l.text) && !/too few modifiers/.test(l.text) && (await send<number>("count", { arg: ".mkt" })) === 1, l.text.slice(0, 300));
  await send("escape");
  await sleep(300);

  console.log("\nPrice check as a question");
  await only(RARE_HELM);
  const promptBefore = await send<string>("prompt");
  await send("ask", { arg: "what's this worth?" });
  await sleep(600);
  l = await look();
  check("a question that is only a price question gets the card, and the model is never called", /this item: 78/.test(l.text) && (await send<string>("prompt")) === promptBefore, l.text.slice(0, 400));
  await send("clickGame");
  await sleep(300);
  check("and it is pinned as well", settled(await look(), true), await look());
  await send("escape");
  await sleep(300);
  await only(RARE_HELM);
  l = await askScripted("what's this worth for my build", `@price {}\n**Low-value helm. Not worth much.** Life raises its price.\n\n[[market:p1]]`, 600);
  check("any other question goes to the model, and its card comes with the model's line", /this item: 78/.test(l.text), l.text.slice(0, 400));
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
    await send("ask", { arg: "price check" });
    await sleep(500);
    return look();
  };
  await send("tradeReset");

  // Off by default: price check is the filter card, and nothing is sent.
  let l = await priceNow();
  check("off by default: the filter card shows as before, with no hint of the setting", /Doom Crown price check/.test(l.text) && /total maximum Life/.test(l.text) && !/List it for|Show filters|trade site|Experimental/.test(l.text), l.text.slice(0, 400));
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
  check("a normal price: one bold line in Exalted, competitive to sell fast, and the range under it", /List it for about 2 Exalted to sell fast\./.test(l.text) && /The cheapest 9 of 30 ask 2 to 8 Exalted\./.test(l.text), l.text.slice(0, 400));
  check("the filters are behind Show filters, not shown", /Show filters/.test(l.text) && !/total maximum Life/.test(l.text), l.text.slice(0, 400));
  check("it made at most 3 searches and 1 fetch", (await calls()).searches <= 3 && (await calls()).fetches === 1, await calls());
  await click(".mkt-fold summary");
  await sleep(200);
  l = await look();
  check("Show filters opens the card", /total maximum Life/.test(l.text) && /Copy/.test(l.text));
  await shot("price-estimate-filters");
  const before = await calls();
  await send("escape");
  await sleep(300);
  await priceNow();
  check("the same item again within 10 minutes is answered from the cache", (await calls()).searches === before.searches && (await calls()).fetches === before.fetches, [before, await calls()]);

  l = await scenario("cheap", "price-estimate-cheap");
  check("listings in Regal Orbs are priced in Regal Orbs, with no other currency beside it", /List it for about 2 Regal Orbs to sell fast\./.test(l.text) && !/Exalted/.test(l.text.slice(l.text.lastIndexOf("List it for"))), l.text.slice(0, 300));

  l = await scenario("cheaper", "price-estimate-cheaper");
  check("listings in Orbs of Alchemy are priced in them, the range in the same currency", /List it for about 2 Orbs of Alchemy to sell fast\./.test(l.text) && /The cheapest 9 of 30 ask 2 to 4 Orbs of Alchemy/.test(l.text), l.text.slice(0, 300));

  l = await scenario("dust", "price-estimate-dust");
  check("an amount under one is shown as listed", /List it for about 0\.\d+ Orbs of Alchemy to sell fast\./.test(l.text), l.text.slice(0, 300));

  l = await scenario("expensive", "price-estimate-expensive");
  check("an expensive item is priced in Divine alone", /List it for about [\d.]+ Divine to sell fast\./.test(l.text), l.text.slice(0, 300));

  l = await scenario("vaal", "price-estimate-vaal");
  check("an item selling for Vaal Orbs is priced in Vaal Orbs", /List it for about 3 Vaal Orbs to sell fast\./.test(l.text) && /The cheapest 9 of 30 ask 2 to 6 Vaal Orbs/.test(l.text), l.text.slice(0, 300));

  l = await scenario("glut", "price-estimate-glut");
  check("a broad search on two modifiers says it couldn't narrow the price down, and what it searched", /No price: couldn't narrow the price down: 1,162 similar helmets match a search on 70\+ total maximum life, 21%\+ fire resistance, 135\+ armour and 122\+ evasion/.test(l.text) && !/may not sell|List it for/.test(l.text), l.text.slice(0, 400));
  // With no price the filters stay open and cover the spot the ring is hovered at: close first.
  await send("escape");
  await sleep(300);
  // A ring priced on its resistance total and its flat damage, not on separate resistance lines.
  await send("hover", { x: 300, y: 300, arg: RING_FIXTURE });
  await press();
  await newThread();
  await send("ask", { arg: "pc" });
  await sleep(700);
  l = await look();
  check("a ring with resistances in several places is searched on their total, and a glut says which filters", /similar rings with \d+%\+ total elemental resistance, \d+\+ average added cold damage to attacks and 80\+ maximum mana are listed/.test(l.text), l.text.slice(0, 500));
  await click(".mkt-fold summary");
  l = await look();
  check("its card names the total (97%) and the flat cold damage, not the single resistance lines", /total Elemental Resistance/.test(l.text) && /\u2265 87/.test(l.text) && /total of every line/.test(l.text) && /rolled Adds \d+ to \d+, average \d/.test(l.text) && !/\+#% to all Elemental Resistances/.test(l.text) && !/Lightning Resistance/.test(l.text), l.text.slice(0, 700));
  await shot("price-ring-total");
  // A price request that names something, with no item.
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await newThread();
  await send("tradeScenario", { arg: "normal" });
  await send("ask", { arg: "price check on irradiated tablets?" });
  await sleep(1300);
  l = await look();
  check("price check on irradiated tablets, with no item, is answered from the name: the spread of asking prices", /price check on irradiated tablets/.test(l.text) && /Asking prices run from 2 to 8 Exalted: to sell fast/.test(l.text) && /asking prices, not what it sells for/.test(l.text) && !/I can't price/.test(l.text), l.text.slice(0, 500));
  await click(".mkt-fold summary");
  check("and the card is the search by its type", /Irradiated Tablet/.test((await look()).text), (await look()).text.slice(0, 500));
  await send("ask", { arg: "how much is Bramblejack worth" });
  await sleep(1300);
  l = await look();
  check("a unique by name gets the same: a spread, with the count listed", /Bramblejack/.test(l.text) && /Asking prices run from 2 to 8 Exalted: to sell fast/.test(l.text) && /of 30 listed|all \d+ listed/.test(l.text), l.text.slice(-400));
  await send("reply", { arg: "**Not a thing I know.**" });
  await send("ask", { arg: "price check on blorpgrab" });
  await sleep(600);
  check("a name the game data doesn't know goes to the model, which says so", /Not a thing I know/.test((await look()).text), (await look()).text.slice(-200));
  await send("reply", { arg: '@price {"name":"irradiated tablets"}\n**Asking prices only.**\n\n[[market:p1]]' });
  await send("ask", { arg: "what do you think irradiated tablets go for lately" });
  await sleep(1000);
  const last = await send<string>("evalJs", { arg: `(() => { document.querySelectorAll(".mkt-fold").forEach((d) => (d.open = true)); return document.querySelector("#thread .qa:last-child .a").innerText; })()` });
  check("the model's price_check takes a name too: its answer has the card of that tablet, tucked behind the prices it was given", /Asking prices only/.test(last) && /Irradiated Tablet/.test(last) && /Show filters/.test(last), last.slice(0, 300));
  await send("clickGame");
  await sleep(300);

  l = await scenario("chance", "price-estimate-chance");
  check("listings in a currency with no rate say what they ask, not that there is no price", /All similar ones ask 3 Orbs of Chance\./.test(l.text) && /All 9 listings checked, out of 30 on the site\. Orbs of Chance have no Exalted rate right now\./.test(l.text) && !/No price/.test(l.text), l.text.slice(0, 400));

  l = await scenario("none", "price-estimate-none");
  check("with no listings it says why and shows the filters straight away", /No price: no similar listings found/.test(l.text) && /total maximum Life/.test(l.text) && !/Show filters/.test(l.text), l.text.slice(0, 400));

  l = await scenario("limited", "price-estimate-limited");
  check("rate limited: it says how long to wait and shows the filters", /No price: .*Try again in 42 seconds/.test(l.text) && /total maximum Life/.test(l.text), l.text.slice(0, 400));

  l = await scenario("down", "price-estimate-down");
  check("the trade site not answering: it says so with no status code, and still shows the filters", /No price: the trade site seems to be down right now/.test(l.text) && !/\b(405|5\d\d)\b/.test(l.text) && /total maximum Life/.test(l.text), l.text.slice(0, 400));

  // The question and the model's tool give the same estimate.
  // A magic flask: with lookups on it is priced from its base type and modifiers (matched on the site's own stat list).
  await send("tradeScenario", { arg: "normal" });
  await send("escape");
  await sleep(300);
  await only(MAGIC_FLASK);
  await newThread();
  await send("ask", { arg: "price check" });
  await sleep(500);
  l = await look();
  check("a magic flask gets a price, not 'too few modifiers'", /List it for about 2 Exalted to sell fast\./.test(l.text) && !/too few modifiers/.test(l.text), l.text.slice(0, 300));
  await click(".mkt-fold summary");
  await sleep(200);
  l = await look();
  check("its filters are the base type and its modifiers", /Search for: Ultimate Life Flask/.test(l.text) && /#% increased Recovery rate/.test(l.text), l.text.slice(0, 500));
  await shot("price-estimate-flask");
  await send("escape");
  await sleep(300);

  await send("tradeScenario", { arg: "normal" });
  await send("escape");
  await sleep(300);
  await only(RARE_HELM);
  await newThread();
  await send("ask", { arg: "what's this worth?" });
  await sleep(600);
  l = await look();
  check("a price question gets the estimate too, with no model call", /List it for about 2 Exalted to sell fast\./.test(l.text), l.text.slice(0, 300));
  await send("escape");
  await sleep(300);
  await only(RARE_HELM);
  await newThread();
  l = await askScripted("is this worth selling or keeping", "@price {}\n**Sell it: it is cheap to craft but List it for about 2 Exalted.** These sell for 40 Divine. Life is the key stat.\n\n[[market:p1]]", 800);
  check("the model's tool returns the estimate: its statement of the real price stays, an invented price goes", /about 2 Exalted/.test(l.text) && !/40 Divine/.test(l.text) && /Life is the key stat/.test(l.text), l.text.slice(0, 500));
  await send("escape");
  await sleep(300);

  // Turning it off stops it at once: nothing more is sent.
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
  check("turned off again: the filter card, and nothing is sent", /total maximum Life/.test(l.text) && !/List it for|No price/.test(l.text) && (await none()), [l.text.slice(0, 200), await calls()]);
  await send("escape");
  await sleep(300);
  // With lookups off a magic flask still gets the card: its base type and modifiers as Copy rows, not a sentence about too few modifiers.
  await only(MAGIC_FLASK);
  await newThread();
  await send("ask", { arg: "price check" });
  await sleep(500);
  l = await look();
  check("lookups off, a magic flask gets the card with its base type and modifiers to copy", /Search for: Ultimate Life Flask/.test(l.text) && /#% increased Recovery rate/.test(l.text) && /#% increased Charges per use/.test(l.text) && !/too few modifiers|List it for/.test(l.text) && (await send<number>("evalJs", { arg: "document.querySelectorAll('.mkt .mcopy').length" })) >= 3 && (await none()), l.text.slice(0, 400));
  await shot("price-card-flask");
  await send("escape");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await send("escape");
  await sleep(300);
  await only(RARE_HELM);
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
/** Report a problem (issue #91): what is in the file, that none of the planted secrets are, and what the panel says. */
async function reportChecks(): Promise<void> {
  console.log("\nReport a problem");
  const KEY = "sk-ant-api03-PLANTEDAPPTESTKEY0123456789abcdefghij";
  const account = os.userInfo().username;
  const reportDir = path.join(userData, "report-out");
  const reports = () => (existsSync(reportDir) ? readdirSync(reportDir).filter((f) => f.endsWith(".zip")).sort() : []);
  const saved = (name: string) => readZip(readFileSync(path.join(reportDir, name)));
  const textOf = (z: ReturnType<typeof readZip>) => z.entries.map((e) => `${e.name}\n${e.data.toString("utf8")}`).join("\n");
  const clip = () => send<{ file: string | null; path: string | null; shown: string[] }>("clipFile");

  await startFresh();
  await send("hover", { x: 300, y: 800 });
  await press();
  await askScripted(`what is this ${KEY} C:\\Users\\${account}\\x`, `**A fine answer.** ${KEY}`, 500);
  let l = await look();
  check("a small, quiet report link sits under the answer", (await send<number>("count", { arg: ".rlink" })) === 1 && /Something wrong\?/.test(l.text), l.text.slice(0, 300));
  await send("reply", { arg: "@fail 401" });
  await send("ask", { arg: "this one fails" });
  await sleep(600);
  l = await look();
  check("an answer that ended in an error says so in plain words", /The provider didn't accept your API key\. Check it in Settings\./.test(l.text) && !/\{"type"/.test(l.text), l.text.slice(0, 400));
  check("an answer that ended in an error has the link too", (await send<number>("count", { arg: ".rlink[data-err]" })) === 1, l.text.slice(0, 400));

  await click(".rlink[data-err]");
  l = await look();
  check("the link opens the report view with the note box and a plain account of what is in it", /what went wrong\?/i.test(l.text) && /Save report/.test(l.text) && /Nothing is sent anywhere/.test(l.text) && /never holds your API keys/.test(l.text) && /character's name/.test(l.text), l.text.slice(0, 700));
  await shot("report-view");
  await send("evalJs", { arg: `(() => { const n = document.getElementById("repNote"); n.value = "It said my key was wrong but it is fine. ${KEY}"; return true; })()` });
  await click("#repSave");
  await sleep(1500);
  l = await look();
  const names = reports();
  check("saving writes one zip into the (test) Downloads folder", names.length === 1 && /^poe2c-report-\d{8}-\d{6}\.zip$/.test(names[0]!), names);
  check("the panel says the report is copied and where it is also saved", /Report copied\. Paste it into Discord with Ctrl\+V\./.test(l.text) && new RegExp(`Also saved in Downloads: ${names[0]}`).test(l.text) && /Copy again/.test(l.text) && /Show in folder/.test(l.text), l.text.slice(0, 500));
  await shot("report-saved");
  let c = await clip();
  check("the file itself is on the (simulated) clipboard, and no Explorer window was opened", c.file === names[0] && c.shown.length === 0, c);
  const z = saved(names[0]!);
  const text = textOf(z);
  const entryNames = z.entries.map((e) => e.name);
  check("the zip opens and holds the summary, the logs, the conversations and the costs", z.problems.length === 0 && ["summary.txt", "history.json"].every((n) => entryNames.includes(n)) && entryNames.some((n) => /^logs\/poe2c-\d{4}-\d{2}-\d{2}\.log$/.test(n)), entryNames);
  const summary = z.entries.find((e) => e.name === "summary.txt")!.data.toString();
  check("the summary has the note, the answer it is about, versions, screens and the error", /It said my key was wrong/.test(summary) && /It ended in an error: .*didn't accept your API key/.test(summary) && /Version: /.test(summary) && /Screens/.test(summary) && /Windows: /.test(summary) && /anthropic: yes/.test(summary), summary.slice(0, 1500));
  check("the log says what a remote diagnosis needs: start, displays, the failed answer with its status", /"event":"start"[^\n]*"displays":\[/.test(text) && /"event":"askFailed"[^\n]*"status":401[^\n]*"type":"invalid_request_error"/.test(text), text.match(/"event":"askFailed"[^\n]*/)?.[0]);
  check("no key and no Windows user name is anywhere in it", !text.includes(KEY.slice(10)) && !text.toLowerCase().includes(account.toLowerCase()), { key: text.includes(KEY.slice(10)), user: text.toLowerCase().includes(account.toLowerCase()) });
  check("the settings are in it, with only the host of any custom address", /hotkey: `/.test(summary) && !/@/.test(summary.split("Settings")[1]?.split("Recent errors")[0] ?? ""), summary.split("Settings")[1]?.slice(0, 400));

  console.log("Keeping the report on the clipboard");
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: MAGIC_RING });
  await press();
  c = await clip();
  check("an item copy (the hotkey over an item) doesn't lose the file", c.file === names[0], c);
  await send("clickGame");
  await sleep(300);

  console.log("Copy again, Show in folder, failures");
  await click("#qSettings");
  await click("#toReport");
  await click("#repSave");
  await sleep(1500);
  l = await look();
  check("a second report (from Settings, with no note) is another file", reports().length === 2 && /Report copied/.test(l.text), reports());
  await send("clipFails", { arg: "on" });
  await click("#repAgain");
  await sleep(300);
  l = await look();
  check("Copy again says so when the copy fails", /Couldn't copy/.test(l.text), l.text.slice(0, 300));
  await send("clipFails", { arg: "off" });
  await click("#repAgain");
  await sleep(300);
  check("and works when it can", /Copied\./.test((await look()).text));
  await click("#repShow");
  c = await clip();
  check("Show in folder shows the file in Explorer (recorded, nothing opened)", c.shown.length === 1 && c.shown[0] === reports()[1], c);

  await send("clipFails", { arg: "on" });
  await click("#repBack");
  await click("#qSettings");
  await click("#toReport");
  await click("#repSave");
  await sleep(1500);
  l = await look();
  check("when the copy fails the report is still saved, and Show in folder is the main step", reports().length === 3 && /The report couldn't be copied\./.test(l.text) && /It is saved in Downloads/.test(l.text) && (await send<number>("count", { arg: "#repShow.btn" })) === 1, l.text.slice(0, 400));
  await shot("report-copy-failed");
  await send("clipFails", { arg: "off" });
  await send("breakDownloads", { arg: "on" });
  await click("#repBack");
  await click("#qSettings");
  await click("#toReport");
  await click("#repSave");
  await sleep(1500);
  l = await look();
  check("if Downloads can't be written it uses the next folder and says so", reports().length === 4 && /Also saved in the Desktop:/.test(l.text), l.text.slice(0, 400));
  await send("breakDownloads", { arg: "off" });

  console.log("The report tool");
  const tool = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/report.ts"), path.join(reportDir, names[0]!)], { encoding: "utf8", timeout: 60_000 });
  check("npm run report prints a readable timeline from the file", tool.status === 0 && /=== Summary ===/.test(tool.stdout) && /QUESTION: what is this/.test(tool.stdout) && /FAILED after \d+ ms: .*status=401/.test(tool.stdout), tool.stdout.slice(0, 600) + tool.stderr.slice(0, 300));
  check("and the timeline has no key either", !tool.stdout.includes(KEY.slice(10)));
  await click("#repBack");
  await send("clickGame");
  await sleep(300);
}

async function leftOffChecks(): Promise<void> {
  console.log("\nComing back where you left off");
  const savedHistory = () =>
    JSON.parse(readFileSync(path.join(userData, "history.json"), "utf8")) as {
      threads: Array<{ id: string; items: Array<{ ref: string; name: string; text?: string }>; turns: Array<{ q: string; a: string; segs?: Array<{ t: string } | { item: string }>; items?: Array<{ ref: string; at: number }> }> }>;
    };
  const hasConversation = (l: Look): boolean => /Thread ·/.test(l.text);

  await stop();
  await start();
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
  await pressClose();
  l = await look();
  check("the hotkey over the panel closes it", !l.open && l.active === "game", l);
  await clickIcon();
  l = await look();
  check("the icon brings back the conversation, with its item in the question", l.open && l.active === "panel" && /is this any good/.test(l.text) && /Point number 60/.test(l.text) && /Glinting Iron Ring/.test(l.text), l.text.slice(0, 300));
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
  await clickIcon();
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
  check("and the conversation has all its questions", /Thread (?:\d+ of \d+ )?· 3 questions/.test(l.text), l.text.slice(0, 200));

  console.log("\nIt opens at once, on a new thread");
  await sleep(5300); // the answer has been on screen long enough to count as read: the press opens a new thread, not it
  await send("clickGame");
  await sleep(300);
  await send("copyDelay", { arg: "500" });
  await send("hotkey");
  await sleep(80);
  l = await look();
  check("with the copy still running the box is up on a new thread, not yet typeable", l.open && l.active === "game" && l.rootOpen && !/and again/.test(l.text) && l.boxText === "" && l.ready === "0", l);
  await sleep(700);
  l = await look();
  check("then it takes focus", l.active === "panel" && l.inputFocused && l.ready === "1", l);
  await send("copyDelay", { arg: "0" });
  await send("key", { arg: "ArrowUp" });
  await sleep(500);
  check("and Up in the empty box brings back the thread that was on screen", /and again/.test((await look()).text) && /Glinting Iron Ring/.test((await look()).text), (await look()).text.slice(0, 200));
  for (const [what, selector] of [["Settings", "#qSettings"], ["History", "#qHist"]] as const) {
    await click(selector);
    await send("clickGame");
    await sleep(300);
    check(`closed while on ${what}: it is closed`, settled(await look(), false), await look());
    await clickIcon(false);
    l = await look();
    check(`reopened after ${what}: the question box, conversation intact, ready to type`, l.open && l.inputFocused && /and again/.test(l.text) && /Thread (?:\d+ of \d+ )?· 3 questions/.test(l.text) && /Glinting Iron Ring/.test(l.text), l.text.slice(0, 250));
  }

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
  check("an item copied on this opening stays in the box of the new thread", !hasConversation(l) && /Morbid Saw/.test(l.text) && !/\bone\b.*One\./.test(l.text), l.text.slice(0, 250));
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  l = await look();
  check("an item left in the box is a draft, so the next press reopens it with the item still there", l.tokens.length === 1, l.text.slice(0, 200));
  await newThread();
  check("but an older item doesn't survive Ctrl+N", !/Morbid Saw/.test((await look()).text), (await look()).text.slice(0, 200));
  await askScripted("two", "**Two.**");
  for (const [what, selector] of [["Settings", "#qSettings"], ["History", "#qHist"]] as const) {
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
  check("and the next question starts a conversation of its own", /No item is attached/.test(prompt) && !/slow question/.test(prompt), prompt.slice(0, 200));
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
  const first = await send<string>("prompt");
  check("the first question carries the ring, with its ref in the question", /<item ref="item1" name="Glinting Iron Ring of the Lynx"/.test(first) && /Question: \[item1: Glinting Iron Ring of the Lynx\] is this any good$/.test(first), first.slice(0, 400));
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_SIMPLE });
  await clickIcon();
  await press();
  l = await look();
  check("the hotkey over another item keeps the conversation on screen", l.open && /is this any good/.test(l.text) && /Meh\./.test(l.text) && /Thread (?:\d+ of \d+ )?· 1 question/.test(l.text), l.text.slice(0, 250));
  check("and the new item is a token in the box, where the caret was", l.tokens.length === 1 && l.tokens[0]!.name === "Morbid Saw" && l.boxText?.trim() === "[Morbid Saw]", l.boxText);
  await shot("another-item");
  const keysBefore = (await send<{ keys: number }>("copies")).keys;
  await press();
  l = await look();
  check("the same item again, with the panel focused and the cursor outside it: one copy, still one token, the panel stays open", l.open && l.active === "panel" && l.tokens.length === 1 && (await send<{ keys: number }>("copies")).keys === keysBefore + 1, l);
  await send("ask", { arg: "" });
  await sleep(300);
  l = await look();
  check("Enter with only the token shows its card, which says this corrupted item can't be changed and offers no upgrade", /Morbid Saw/.test(l.text) && /corrupted: normal currency can't change its modifiers/.test(l.text) && !/best upgrade/i.test(l.text), l.text.slice(0, 300));
  l = await askScripted("how about this one", "**Better.**\n\n- More DPS.");
  const told = await send<string>("prompt");
  check("the next question carries the new item's facts and ref, and not the ring's", /<item ref="item2" name="Morbid Saw"/.test(told) && !/Glinting/.test(told) && /Question: \[item2: Morbid Saw\] how about this one$/.test(told), told.slice(0, 300));
  check("the question shows the item where it stands", (await send<number>("evalJs", { arg: `document.querySelectorAll("#thread .q .tok").length` })) >= 2 && /Morbid Saw how about this one/.test(l.text), l.text.slice(0, 300));
  await askScripted("and the crit?", "**Low.**");
  const follow = await send<string>("prompt");
  check("a question with no item is about the latest items, and repeats no facts", !/<item ref/.test(follow) && /latest items of the conversation: item2 \(Morbid Saw\)/.test(follow) && /Question: and the crit/.test(follow), follow.slice(0, 400));
  check("and the box says what a follow-up is about, since the conversation's last question has none", /Follow-ups are about Morbid Saw/.test((await look()).text), (await look()).text.slice(0, 300));
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await clickIcon();
  await press();
  await send("ask", { arg: "how much is this worth" });
  await sleep(500);
  l = await look();
  check("a typed price request is a turn of the conversation, about the item added last", /Doom Crown how much is this worth/.test(l.text) && /this item: 78/.test(l.text) && /is this any good/.test(l.text), l.text.slice(-300));
  await askScripted("is it worth equipping", "**Maybe.**");
  check("and a question after that is about that latest item", /latest items of the conversation: item3/.test(await send<string>("prompt")), await send("prompt"));
  const savedNow = savedHistory().threads.find((t) => t.turns.some((x) => x.q === "[Glinting Iron Ring of the Lynx] is this any good"));
  const turns = savedNow?.turns ?? [];
  check("history saves each question's items by ref, with the thread's items once", turns.map((t) => t.items?.map((i) => i.ref).join(",") ?? "").join("|") === "item1|item2||item3|" && savedNow?.items.map((i) => i.name).join("|") === "Glinting Iron Ring of the Lynx|Morbid Saw|Doom Crown" && savedNow.items.every((i) => !!i.text) && turns[1]?.segs?.some((s) => "item" in s && s.item === "item2") === true, turns.map((t) => [t.q, t.items]));
  await send("clickGame");
  await sleep(300);
  await press();
  await click("#qHist");
  await click(`.hrow[data-id="${savedNow?.id}"]`);
  await send("evalJs", { arg: `document.querySelectorAll(".qa.collapsed .q").forEach((q) => q.click())` });
  await sleep(100);
  l = await look();
  check("and the resumed thread shows them in the questions", (await send<number>("evalJs", { arg: `document.querySelectorAll("#thread .q .tok").length` })) === 3 && /Doom Crown how much is this worth/.test(l.text), l.text.slice(0, 400));
  await shot("history-other-item");
  await send("escape");
  await send("clickGame");
  await sleep(300);
}

/** Which of several is worth the most (decision 0028): every item priced in turn and ranked, in code; with the trade site's limits kept. */
async function rankChecks(): Promise<void> {
  console.log("\nWhich of these is worth the most");
  const omen = (name: string, stack = 1): string => `Item Class: Omen\nRarity: Currency\n${name}\n--------\nStack Size: ${stack}/10\n--------\nSome effect.`;
  const boots = (name: string): string => readFileSync(path.join(root, "scripts/examples/unique-boots.txt"), "utf8").replace("Bramblejack", name);
  const add = async (item: string): Promise<void> => {
    const { bounds: b, workArea: w } = await look();
    const x = b.x + b.width + 60 < w.x + w.width ? b.x + b.width + 60 : Math.max(w.x + 5, b.x - 60);
    await send("hover", { x, y: w.y + 200, arg: item });
    await press();
  };
  const table = () => send<string[][]>("evalJs", { arg: `[...document.querySelectorAll("#thread .qa:last-child .a table tbody tr")].map((tr) => [...tr.cells].map((c) => c.innerText.trim()))` });
  const worth = (cell: string): number => (/under 1/.test(cell) ? 0.5 : Number(/about ([\d.]+) Exalted/.exec(cell)?.[1] ?? NaN));
  const answerText = () => send<string>("evalJs", { arg: `document.querySelector("#thread .qa:last-child .a").innerText` });
  const calls = () => send<{ searches: number; fetches: number; stats: number }>("tradeCalls");
  const setting = async (): Promise<void> => {
    await send("hotkey");
    await sleep(250);
    await click("#qSettings");
    await sleep(300);
    await click("#tradeLookups");
    await sleep(300);
    await send("escape");
    await sleep(300);
  };
  await setting();
  await send("tradeScenario", { arg: "ranked" });
  await send("tradeReset");
  await send("tradeDelay", { arg: "300" });
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await newThread();
  await send("box", { arg: "clear" });
  const things = [omen("Omen of Whittling"), omen("Omen of Light"), boots("Bramblejack"), boots("Wanderlight"), boots("Sunspite"), boots("Hollowstep"), boots("Marrowdance"), RARE_HELM];
  for (const t of things) await add(t);
  check("eight items are in the box", ((await look()).tokens ?? []).length === 8, (await look()).tokens?.length);
  await send("ask", { arg: "highest value?" });
  const seen = new Set<string>();
  for (let i = 0; i < 60; i++) {
    const m = /Checking (\d+) of 8/.exec((await look()).text);
    if (m) seen.add(m[1]!);
    if (/Highest:/.test((await look()).text)) break;
    await sleep(100);
  }
  await sleep(300);
  const l = await look();
  const rows = await table();
  check("a progress line counts the items, one at a time", seen.size >= 3 && [...seen].every((n) => Number(n) >= 1 && Number(n) <= 8), [...seen]);
  check("the answer opens with the one bold line: the highest and its price", /^Highest: /.test(l.text.trim().split("\n")[0]!) || /Highest: [^\n]+, (?:about|at most) /.test(l.text.slice(0, 300)), l.text.slice(0, 300));
  check("the table lists all eight, each with a price and where it comes from", rows.length === 8 && rows.every((r) => /about|under 1/.test(r[2]!) && r[3]!.length > 3), rows);
  const values = rows.map((r) => worth(r[2]!));
  check("highest first", values.every((v, i) => i === 0 || values[i - 1]! >= v), values);
  check("the omens are priced from the exchange and the uniques from the listings", rows.filter((r) => /exchange rate/.test(r[3]!)).length === 2 && rows.filter((r) => /estimate|asking/.test(r[3]!)).length === 6, rows.map((r) => r[3]));
  const made = await calls();
  check("six trade items were priced one by one within 3 searches and 1 fetch each, the omens not at all", made.fetches === 6 && made.searches <= 18 && made.searches >= 6, made);
  check("no single item's headline sits on the answer", !/Worth 1 Exalted at most|List it for about/.test(l.text) && /priced/.test(l.text), l.text.slice(0, 400));
  await shot("rank-eight-items");

  // Saved with the thread.
  await send("escape");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await click("#qHist");
  await click(`.hrow[data-id="${await send<string>("firstRow")}"]`);
  const again = await look();
  check("it is saved in the history, table and all", /Highest: /.test(again.text) && (await table()).length === 8, again.text.slice(0, 200));

  // A follow-up with no items names the thread's items.
  await send("tradeReset");
  await send("ask", { arg: "i'm asking about all of those items what is the highest value" });
  await sleep(1500);
  const rows2 = await table();
  check("a follow-up over the thread's items ranks all eight again, mostly from what was saved", rows2.length === 8 && (await calls()).fetches === 0, { rows: rows2.length, calls: await calls(), text: (await look()).text.slice(-300) });
  await send("ask", { arg: "which is the cheapest of these?" });
  await sleep(1500);
  const low = (await table()).map((r) => worth(r[2]!));
  check("the cheapest of these puts the lowest first", low.length === 8 && low.every((v, i) => i === 0 || low[i - 1]! <= v) && /^Lowest: /m.test(await answerText()), low);

  // Named things, no items.
  await newThread();
  await send("ask", { arg: "which unique is worth the most: windscream, kaom's roots, bonemeld" });
  await sleep(2500);
  const named = await table();
  check("three named uniques are ranked by the middle of what listings ask, each with its own row", named.length === 3 && named.some((r) => /windscream/i.test(r[1]!)) && named.some((r) => /bonemeld/i.test(r[1]!)) && named.every((r) => /asking prices/.test(r[3]!)), named);
  check("and the top one named in the bold line matches the first row", new RegExp(`Highest: ${named[0]![1]!.replace(/[^a-z ]/gi, ".")}`, "i").test(await answerText()), (await answerText()).slice(0, 200));
  await shot("rank-named");

  // Currency only: no trade request at all.
  await send("tradeReset");
  await newThread();
  await send("box", { arg: "clear" });
  for (const t of [omen("Omen of Whittling"), omen("Omen of Light"), `Item Class: Stackable Currency\nRarity: Currency\nDivine Orb\n--------\nStack Size: 2/20`]) await add(t);
  await send("ask", { arg: "which of these is worth the most" });
  await sleep(1300);
  const cur = await table();
  check("currency is ranked from the exchange with no trade request", cur.length === 3 && /Divine/.test(cur[0]![1]!) && cur.every((r) => /exchange rate/.test(r[3]!)) && (await calls()).searches === 0, { cur, calls: await calls() });
  await shot("rank-currency");

  // The cap.
  await newThread();
  await send("box", { arg: "clear" });
  for (let i = 0; i < 14; i++) await add(omen(`Omen of Test ${i}`));
  await send("ask", { arg: "rank these" });
  await sleep(1500);
  const capped = await table();
  check("a batch is cut at 12 and says so", capped.length === 12 && /Only the first 12 are priced; 2 more were left out\./.test(await answerText()), { rows: capped.length, text: (await answerText()).slice(-200) });
  await shot("rank-cap");

  // A mixed question goes to the model with the whole ranking.
  await newThread();
  await send("box", { arg: "clear" });
  for (const t of [omen("Omen of Whittling"), omen("Omen of Light"), boots("Bramblejack")]) await add(t);
  await send("reply", { arg: '@price {"all":true}\nThe omens are worth more than the boots, so sell the Whittling first.' });
  await send("ask", { arg: "which is worth the most and should I sell it" });
  await sleep(1500);
  const mixed = await answerText();
  check("a mixed question gets the model's words under the ranking's bold line and table", /^Highest: /.test(mixed) && (await table()).length === 3 && /sell the Whittling first/.test(mixed), mixed.slice(0, 400));
  await send("tradeDelay", { arg: "0" });
  await send("tradeScenario", { arg: "normal" });
  await send("escape");
  await setting();
  await send("clickGame");
  await sleep(300);
}

/** Several items in one message (decision 0016, amended by #86): tokens in the box, how they edit, send, close and resume. */
async function itemsChecks(): Promise<void> {
  console.log("\nSeveral items in one message");
  let l2: Look;
  const crown = (n: number) => RARE_HELM.replace("Doom Crown", `Crown ${n}`);
  /** The cursor over an item, and the hotkey: the item goes into the box at the caret. */
  const addItem = async (item: string) => {
    // Away from the panel, which a long conversation makes tall: over it the press would close it.
    const { bounds: b, workArea: w } = await look();
    const x = b.x + b.width + 60 < w.x + w.width ? b.x + b.width + 60 : Math.max(w.x + 5, b.x - 60);
    await send("hover", { x, y: w.y + 200, arg: item });
    await press();
  };
  const text = () => send<string>("box", { arg: "text" });
  const sel = () => send<{ start: number; end: number }>("box", { arg: "sel" });
  const names = async () => ((await look()).tokens ?? []).map((t) => t.name);
  await startFresh();
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("box", { arg: "type:is better than for bleed?" });
  await send("box", { arg: "select:3" });
  await addItem(RARE_SWORD_SIMPLE);
  check("an item goes in at the caret, mid-text, with the spaces it needs", (await text()) === "is [Morbid Saw] better than for bleed?" && (await names()).join() === "Morbid Saw", await text());
  check("the caret is after the item, so the player can keep typing", JSON.stringify(await sel()) === JSON.stringify({ start: 5, end: 5 }), await sel());
  check("and the panel has focus back, with the box focused", (await look()).active === "panel" && (await look()).inputFocused, await look());
  await addItem(RARE_HELM);
  check("a second item goes in after the first, where the caret was left", (await text()) === "is [Morbid Saw] [Doom Crown] better than for bleed?" && (await names()).join() === "Morbid Saw,Doom Crown", await text());
  await addItem(RARE_HELM);
  check("the same item twice is one token", (await names()).length === 2, await names());
  await shot("items-two");

  console.log("\nSeveral items: removing, selecting, undo");
  await send("box", { arg: "command:left" });
  await send("box", { arg: "command:backspace" });
  check("Backspace removes the whole token", (await names()).join() === "Morbid Saw" && !/Doom/.test(await text()), await text());
  await send("box", { arg: "select:3" });
  await send("box", { arg: "command:delete" });
  check("Delete removes the token in front of the caret", (await names()).length === 0, await text());
  await send("box", { arg: "command:undo" });
  await send("box", { arg: "command:undo" });
  check("undo brings both tokens back", (await names()).join() === "Morbid Saw,Doom Crown" && (await text()) === "is [Morbid Saw] [Doom Crown] better than for bleed?", await text());
  await send("box", { arg: "command:redo" });
  check("redo takes one away again", (await names()).length === 1, await text());
  await send("box", { arg: "command:undo" });
  await send("box", { arg: "command:undo" });
  await send("box", { arg: "command:undo" });
  check("undo goes on through the insertions to the typed text", (await names()).length === 0 && (await text()) === "is better than for bleed?", await text());
  await send("box", { arg: "command:redo" });
  await send("box", { arg: "command:redo" });
  check("and redo brings them back", (await names()).join() === "Morbid Saw,Doom Crown", await text());
  await send("box", { arg: "select:0" });
  for (let i = 0; i < 3; i++) await send("box", { arg: "command:right" });
  const before = await sel();
  await send("box", { arg: "command:right" });
  check("the arrow keys step over a token in one move", before.start === 3 && JSON.stringify(await sel()) === JSON.stringify({ start: 4, end: 4 }), { before, after: await sel() });
  await send("box", { arg: "command:left" });
  await send("box", { arg: "command:extendRight" });
  const kept = await sel();
  check("a selection can include a token", kept.start === 3 && kept.end === 4 && /sel/.test((await look()).tokens[0]?.cls ?? ""), kept);
  await send("box", { arg: "clickToken:1" });
  const clicked = await sel();
  check("a click on a token selects it, and only it", clicked.end - clicked.start === 1 && /sel/.test((await look()).tokens[1]?.cls ?? ""), clicked);
  await send("box", { arg: "command:backspace" });
  check("and Backspace then removes it", (await names()).join() === "Morbid Saw", await text());
  await send("box", { arg: "clear" });
  await send("box", { arg: "type:is better than for bleed?" });
  await send("box", { arg: "select:3:9" });
  await addItem(RARE_VEST);
  check("an item replaces selected text", (await text()) === "is [Grim Shell] than for bleed?", await text());
  check("pasted text is plain text on one line", (await send("box", { arg: "paste:<b>hi</b>\nthere" })) === true && /<b>hi<\/b> there/.test(await text()) && (await send<number>("count", { arg: "#question b" })) === 0, await text());

  console.log("\nSeveral items: sending");
  await send("box", { arg: "command:undo" });
  await send("box", { arg: "clear" });
  await addItem(RARE_SWORD_SIMPLE);
  await addItem(RARE_SWORD_ADVANCED);
  await send("box", { arg: "type:which of these is better?" });
  await send("reply", { arg: "**Yes: item2 (Morbid Saw) beats item1.**\n\n[[compare:item2,item1]]" });
  await send("key", { arg: "Enter" });
  await sleep(500);
  const sentPrompt = await send<string>("prompt");
  l2 = await look();
  check("the model gets the sentence with each ref in place, and each item's facts, age and ref", /Question: \[item1: Morbid Saw\] \[item2: Morbid Saw\] which of these is better\?$/.test(sentPrompt) && /<item ref="item1"[^>]*captured="[^"]+">/.test(sentPrompt) && /<item ref="item2"/.test(sentPrompt), sentPrompt.slice(0, 500));
  check("the answer names the items, never their refs: the second and the first Morbid Saw", /the second Morbid Saw beats the first Morbid Saw\./.test(l2.text) && !/item\d/.test(l2.text), l2.text.slice(0, 300));
  check("sending uses up the set: the box is empty", l2.tokens.length === 0 && (await text()) === "", l2.boxText);
  check("the question shows its items in place, in the conversation", (await send<number>("evalJs", { arg: `document.querySelectorAll("#thread .q .tok").length` })) === 2, l2.text.slice(0, 200));
  await addItem(RARE_HELM);
  l2 = await look();
  check("the next item starts a new set", l2.tokens.length === 1 && l2.tokens[0]!.name === "Doom Crown", l2.boxText);
  check("the earlier question keeps its own", (await send<number>("evalJs", { arg: `document.querySelectorAll("#thread .q .tok").length` })) === 2);
  await send("box", { arg: "type:and is this one better?" });
  await send("reply", { arg: "**No.**" });
  await send("key", { arg: "Enter" });
  await sleep(500);
  const next = await send<string>("prompt");
  check("a later question brings only its new item, named by the next ref", /<item ref="item3" name="Doom Crown"/.test(next) && !/<item ref="item[12]"/.test(next) && /Question: \[item3: Doom Crown\] and is this one better\?$/.test(next), next.slice(0, 400));
  await askScripted("and the second one?", "**Yes.**");
  const second = await send<string>("prompt");
  check("a question with no item is about the latest items", /latest items of the conversation: item3 \(Doom Crown\)/.test(second) && !/<item ref/.test(second), second.slice(0, 400));

  console.log("\nSeveral items: closing, reopening, the caret");
  await newThread();
  await send("box", { arg: "clear" });
  await send("box", { arg: "type:compare and then" });
  await send("box", { arg: "select:7" });
  await addItem(RARE_SWORD_SIMPLE);
  const beforeClose = { segs: await send<unknown>("box", { arg: "segs" }), sel: await sel() };
  await send("clickGame");
  await sleep(300);
  check("clicking the game closes the panel with the box as it was", settled(await look(), false));
  await clickIcon(false);
  check("reopened: the same content, the same caret, and it is focused", JSON.stringify(await send("box", { arg: "segs" })) === JSON.stringify(beforeClose.segs) && JSON.stringify(await sel()) === JSON.stringify(beforeClose.sel) && (await look()).inputFocused, { beforeClose, now: await sel() });
  await click("#qSettings");
  await send("escape");
  await sleep(300);
  check("and after a visit to Settings", JSON.stringify(await send("box", { arg: "segs" })) === JSON.stringify(beforeClose.segs) && JSON.stringify(await sel()) === JSON.stringify(beforeClose.sel), { beforeClose, now: await sel() });
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("reply", { arg: `**Slow.**\n\n${lines(200)}` });
  await send("box", { arg: "clear" });
  await send("box", { arg: "type:keep my place" });
  await send("box", { arg: "select:4" });
  await send("key", { arg: "Enter" });
  await sleep(100);
  await send("box", { arg: "fill:keep my place" });
  await send("box", { arg: "select:4" });
  await sleep(300);
  check("while an answer is arriving the caret stays where the player put it", JSON.stringify(await sel()) === JSON.stringify({ start: 4, end: 4 }), await sel());
  await addItem(RARE_HELM);
  check("and an item arriving then goes in at that caret", /^keep \[Doom Crown\] my place$/.test(await text()), await text());
  await send("clickGame");
  await sleep(300);

  console.log("\nSeveral items: the hotkey");
  await startFresh();
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("box", { arg: "type:one" });
  let keys = (await send<{ keys: number }>("copies")).keys;
  await send("hover", { x: 300, y: 800 });
  await press();
  check("with the panel focused and nothing under the cursor, one copy is sent and the panel closes", (await send<{ keys: number }>("copies")).keys === keys + 1 && !(await look()).open, await look());
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  keys = (await send<{ keys: number }>("copies")).keys;
  await send("copyDelay", { arg: "300" });
  await send("hotkey");
  await sleep(60);
  await send("hotkey");
  await sleep(700);
  await send("copyDelay", { arg: "0" });
  check("a press while a copy is running is ignored, not queued", (await send<{ keys: number }>("copies")).keys === keys + 1 && (await look()).open, await send("copies"));
  check("the hand-back to the game didn't close the panel (no stray blur)", (await look()).open && (await look()).active === "panel", await look());
  await overPanel();
  keys = (await send<{ keys: number }>("copies")).keys;
  await press();
  check("with the cursor over the panel the press closes it at once, with no copy", !(await look()).open && (await send<{ keys: number }>("copies")).keys === keys, await look());

  console.log("\nSeveral items: a forgotten set, and Ctrl+N");
  await startFresh();
  await send("hover", { x: 300, y: 800 });
  await press();
  await addItem(RARE_SWORD_SIMPLE);
  await send("advance", { arg: "6" });
  await addItem(RARE_HELM);
  check("a set with no text, more than five minutes old, is replaced by the next item", (await names()).join() === "Doom Crown", await text());
  await send("advance", { arg: "1" });
  await addItem(RARE_VEST);
  check("a set under five minutes old is added to", (await names()).join() === "Doom Crown,Grim Shell", await text());
  await send("box", { arg: "type:is it?" });
  await send("advance", { arg: "10" });
  await addItem(RARE_SWORD_ADVANCED);
  check("and a set with text typed is never replaced", (await names()).length === 3, await text());
  await newThread();
  check("Ctrl+N keeps the items copied during this opening, and nothing typed", (await names()).join() === "Doom Crown,Grim Shell,Morbid Saw" && !/is it/.test(await text()), await text());
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await newThread();
  check("but not those from an earlier opening", (await names()).length === 0, await text());

  console.log("\nSeveral items: up to 24, and 24 tokens in the panel");
  await send("box", { arg: "clear" });
  for (let i = 1; i <= 25; i++) {
    await send("hover", { x: 300, y: 300, arg: crown(i) });
    await send("hotkey");
    await sleep(110);
  }
  await sleep(200);
  l2 = await look();
  check("the box holds at most 24 items", l2.tokens.length === 24 && /24 items/.test(l2.text), { n: l2.tokens.length, text: l2.text.slice(0, 200) });
  check("each token fits the panel and keeps its own line height", l2.tokens.every((t) => t.w <= l2.bounds.width - 20 && t.h < 30), l2.tokens.slice(0, 3));
  check("the box stops growing and scrolls", (l2.boxHeight ?? 0) < 130 && l2.bounds.height < l2.workArea.height * 0.8, { box: l2.boxHeight, h: l2.bounds.height });
  await shot("items-many");
  await send("box", { arg: "command:backspace" });
  check("an item can go in again once one is removed", (await names()).length === 23 || (await names()).length === 24, (await names()).length);
  await send("clickGame");
  await sleep(300);

  console.log("\nSeveral items: a recalled question, a resumed thread, a thread from before");
  await startFresh();
  await send("hover", { x: 300, y: 800 });
  await press();
  await addItem(RARE_SWORD_SIMPLE);
  await addItem(RARE_HELM);
  await send("box", { arg: "type:rank these two" });
  await send("reply", { arg: "**The helmet.**" });
  await send("key", { arg: "Enter" });
  await sleep(500);
  await sleep(300);
  await addItem(RARE_SWORD_SIMPLE);
  await addItem(RARE_HELM);
  await send("box", { arg: "type:rank these two" });
  const recalled = await text();
  check("the same question can be put together again, with its items in the same places (Up no longer recalls it)", /^\[Morbid Saw\] \[Doom Crown\] rank these two$/.test(recalled) && (await names()).join() === "Morbid Saw,Doom Crown", recalled);
  await send("reply", { arg: "**Again.**" });
  await send("key", { arg: "Enter" });
  await sleep(500);
  check("and a recalled question can be asked again, with its items", /\[item1: Morbid Saw\] \[item2: Doom Crown\] rank these two$/.test(await send<string>("prompt")), await send("prompt"));
  await sleep(5200);
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await newThread();
  await click("#qHist");
  await click(`.hrow[data-id="${await send<string>("firstRow")}"]`);
  l2 = await look();
  check("a resumed thread shows its questions with their items", (await send<number>("evalJs", { arg: `document.querySelectorAll("#thread .q .tok").length` })) === 4 && /Thread (?:\d+ of \d+ )?· 2 questions/.test(l2.text), l2.text.slice(0, 300));
  await send("reply", { arg: "**The second one is the helmet.**" });
  await send("box", { arg: "type:and the second one?" });
  await send("key", { arg: "Enter" });
  await sleep(500);
  const resumedPrompt = await send<string>("prompt");
  const resumedAll = await send<string[]>("promptAll");
  check("and goes on with the same refs: a question about 'the second one' is about the latest items, item1 and item2, which the earlier message described", /latest items of the conversation: item1 \(Morbid Saw\), item2 \(Doom Crown\)/.test(resumedPrompt) && /<item ref="item1"/.test(resumedAll[0]!) && /<item ref="item2"/.test(resumedAll[0]!), resumedAll.map((x) => x.slice(0, 120)));
  await shot("items-resumed");
  await sleep(5200);
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await newThread();
  await click("#qHist");
  await click('.hrow[data-id="legacy"]');
  l2 = await look();
  check("a thread saved with one item at a time still resumes, showing its item", /legacy question/.test(l2.text) && /About Old Sword/.test(l2.text), l2.text.slice(0, 300));
  await send("reply", { arg: "**Fine.**" });
  await send("box", { arg: "clear" });
  await send("box", { arg: "type:and its crit?" });
  await send("key", { arg: "Enter" });
  await sleep(500);
  const legacyPrompt = await send<string>("prompt");
  check("and the model still gets that item's facts, with a ref", /LEGACY SWORD FACTS/.test((await send<string[]>("promptAll"))[0]!) && /<item ref="item1" name="Old Sword"/.test((await send<string[]>("promptAll"))[0]!) && /latest items of the conversation: item1 \(Old Sword\)/.test(legacyPrompt), legacyPrompt.slice(0, 500));
  await send("clickGame");
  await sleep(300);
}

/**
 * An answer that is still arriving while the player visits Settings, History or the report view, or closes the panel, and comes back:
 * it must always end up drawn in full. `rounds` repeats it with varied delays (the full step in `main` runs a short form).
 */
async function answerAcrossViewsChecks(rounds: number, LINES = 40): Promise<void> {
  await send("replyClear");
  const end = new RegExp(`Point number ${LINES}\\b`);
  console.log(`\nAn answer arriving across other views (${rounds} rounds)`);
  await startFresh();
  await send("hover", { x: 300, y: 800 });
  await press();
  const views = ["settings", "history", "report", "close"] as const;
  const delays = [0, 15, 60, 150, 400];
  const stuck: unknown[] = [];
  for (let i = 0; i < rounds; i++) {
    const view = views[i % views.length]!;
    const d1 = delays[i % delays.length]!;
    const d2 = delays[(i * 3 + 1) % delays.length]!;
    const tag = `rnd${i}x`;
    await send("reply", { arg: `**${tag}.**\n\n${lines(LINES)}` });
    await send("ask", { arg: tag });
    await sleep(d1);
    if (view === "settings") await click("#qSettings");
    else if (view === "history") await click("#qHist");
    else if (view === "report") {
      await click("#qSettings");
      await click("#toReport");
    } else {
      await send("clickGame");
    }
    await sleep(d2);
    if (view === "settings") await click("#back");
    else if (view === "history") await send("escape");
    else if (view === "report") await click("#repBack");
    else {
      await sleep(100);
      await clickIcon(false);
    }
    const l = await until((x) => x.text.includes(tag) && end.test(x.text.slice(x.text.lastIndexOf(tag))), 20_000);
    const ok = l.text.includes(tag) && end.test(l.text.slice(l.text.lastIndexOf(tag)));
    if (!ok) stuck.push({ i, view, d1, d2, text: l.text.slice(-160) });
    // Make sure the panel is open on the box again for the next round.
    if (!(await look()).open) await clickIcon(false);
    if (stuck.length > 3) break;
  }
  check(`every answer is drawn in full after a visit to another view or a close (${rounds} rounds)`, stuck.length === 0, stuck);
  // A question asked while the one before is still arriving: each answer ends up under its own question.
  for (const gap of [0, 80, 250, 700]) {
    await send("reply", { arg: `**First.**\n\n${lines(LINES)}` });
    await send("ask", { arg: `first${gap}x` });
    await sleep(gap);
    await send("reply", { arg: `**Second ${gap}.**\n\n- short` });
    await send("ask", { arg: `second${gap}x` });
    let ok = false;
    for (let waited = 0; waited < 20_000 && !ok; waited += 300) {
      await sleep(300);
      const blocks = await send<string[]>("evalJs", { arg: `[...document.querySelectorAll("#thread .qa .a")].slice(-2).map((a) => a.textContent)` });
      ok = blocks.length === 2 && end.test(blocks[0]!) && new RegExp(`Second ${gap}\\.`).test(blocks[1]!);
    }
    check(`two questions in a row, ${gap} ms apart: each answer is under its own question`, ok, await look().then((l) => l.text.slice(-200)));
  }
  await send("clickGame");
  await sleep(300);
}

/** A model that is slow to start (decision 0027's neighbour, providers/watchdog.ts): after a few seconds the panel says it is still working. */
async function stillWorkingChecks(): Promise<void> {
  console.log("\nA slow model");
  await startFresh();
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("replyDelay", { arg: "9500" });
  await send("reply", { arg: "**Done at last.**" });
  await send("ask", { arg: "a slow question" });
  await sleep(3000);
  let l = await look();
  check("at first it shows the plain dots", !/Still working/.test(l.text) && /a slow question/.test(l.text), l.text.slice(-120));
  await sleep(6000);
  l = await look();
  check("after about eight seconds without text it says Still working", /Still working/.test(l.text), l.text.slice(-120));
  l = await until((x) => /Done at last/.test(x.text), 6000);
  check("and the answer replaces it when it arrives", /Done at last/.test(l.text) && !/Still working/.test(l.text), l.text.slice(-120));
  await send("replyDelay", { arg: "0" });
  await send("clickGame");
  await sleep(300);
}

/** 1, 2, 16 and 24 items (long names from 2 up), the icon at the bottom and at the top, at 100% and 125%. The shots are of the heaviest ones. */
const LAYOUT_SCENARIOS: Parameters<typeof layoutChecks>[0] = [
  { items: 1, long: false, anchor: "bottom", scale: 1 },
  { items: 2, long: true, anchor: "top", scale: 1 },
  { items: 16, long: true, anchor: "bottom", scale: 1, shots: true },
  { items: 24, long: true, anchor: "top", scale: 1 },
  { items: 16, long: true, anchor: "top", scale: 1.25, shots: true },
  { items: 24, long: true, anchor: "bottom", scale: 1.25 },
  { items: 2, long: false, anchor: "bottom", scale: 1.25 },
];

/** Answers of growing length at 100%, 125% and 150%, the icon at the top and at the bottom: below the height cap the conversation never overflows. */
async function sweepChecks(): Promise<void> {
  const ctx: LayoutContext = { send, sleep, check, look, press, click, shot, restart: async () => undefined, startFresh, askScripted: (q, r, w) => askScripted(q, r, w) };
  for (const [scale, anchor] of [[1.25, "bottom"], [1, "top"], [1.5, "bottom"], [1.25, "top"]] as const) {
    await stop();
    extraArgs = scale === 1 ? [] : [`--force-device-scale-factor=${scale}`];
    await start();
    await sweepScenario(ctx, { anchor, count: 30, tag: `${Math.round(scale * 100)}%` });
    if (anchor === "bottom") await capScenario(ctx, { tag: `${Math.round(scale * 100)}%`, cap: 600 });
  }
  // The update line above the conversation takes its own height: the panel grows by it and nothing overflows.
  const before = (await look()).bounds.height;
  await send("evalJs", { arg: `(() => { const u = document.getElementById("update"); u.innerHTML = "Update ready · restart to install it"; u.hidden = false; return true; })()` });
  await sleep(1300);
  const lay = await send<LayoutLook>("layout");
  const after = (await look()).bounds.height;
  const barH = await send<number>("evalJs", { arg: `document.getElementById("update").offsetHeight` });
  check("the update line's height is part of the panel's: it grows by it and the conversation doesn't overflow", after - before >= barH - 2 && (!lay.thread || lay.thread.scrollHeight <= lay.thread.clientHeight), { before, after, barH, thread: lay.thread });
  await stop();
  extraArgs = [];
  await start();
}

/** The layout scenarios (many items in one message), at the scales and anchors that matter. */
async function layoutChecks(scenarios: Array<{ items: number; long: boolean; anchor: "bottom" | "top"; scale: number; shots?: boolean }>): Promise<void> {
  const ctx: LayoutContext = { send, sleep, check, look, press, click, shot, restart: async (a = []) => { await stop(); extraArgs = a; await start(); }, startFresh, askScripted: (q, r, w) => askScripted(q, r, w), };
  let scale = 0;
  for (const sc of scenarios) {
    if (sc.scale !== scale) {
      scale = sc.scale;
      await stop();
      extraArgs = scale === 1 ? [] : [`--force-device-scale-factor=${scale}`];
      await start();
    }
    await layoutScenario(ctx, { items: sc.items, long: sc.long, anchor: sc.anchor, shots: sc.shots, tag: `${Math.round(scale * 100)}` });
  }
}

/**
 * The panel's flow (decisions 0016 and 0026, amended): every hotkey press that opens the panel starts a new thread; Up and Down in an empty box move
 * between saved threads in place; Shift+Enter adds a line; the box's items delete as one; a price check is a view of its own, not part of a thread.
 * Keys here are real key events into the panel's page (never the operating system's keyboard).
 */
async function panelFlowChecks(): Promise<void> {
  console.log("\nThreads: a new one per press, Up and Down between them");
  const realKey = (k: string) => send("realKey", { arg: k });
  const threadsOnDisk = () => (JSON.parse(readFileSync(path.join(userData, "history.json"), "utf8")) as { threads: { id: string; turns: { q: string; a: string; context?: string }[] }[] }).threads;
  const box = <T = unknown>(arg: string) => send<T>("box", { arg });
  const waitRead = () => sleep(5300); // an answer on screen this long counts as read
  const thread = async (): Promise<string> => send<string>("evalJs", { arg: `document.getElementById("thread")?.innerText ?? ""` });
  const closeAndWait = async () => {
    await send("clickGame");
    await sleep(300);
  };
  await send("replyClear");
  await closeAndWait();
  let l: Look;

  // --- a new thread per press ---
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  l = await askScripted("flow question one", "**First answer.**", 500);
  check("a question is answered in the thread the press opened", /flow question one/.test(l.text) && /First answer\./.test(l.text), l.text.slice(0, 200));
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  l = await look();
  check("pressing with the panel open (cursor outside it) adds the item to the same thread", l.open && l.tokens.length === 1 && /flow question one/.test(l.text), l);
  await box("clear"); // an item left in the box is a draft, which the next press would reopen
  await waitRead();
  await closeAndWait();
  const savedBefore = threadsOnDisk().length;
  await send("hover", { x: 300, y: 800 });
  await press();
  l = await look();
  check("the next press opens a new, empty thread, not the old one", l.open && l.active === "panel" && l.inputFocused && !/flow question one/.test(l.text) && !/First answer/.test(l.text) && l.tokens.length === 0 && l.boxText === "", l);
  check("and says the earlier threads are an Up away", /↑ earlier threads/.test(l.text), l.text.slice(0, 300));
  await shot("flow-new-thread");
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  l = await look();
  check("over an item the new thread holds only that item", l.tokens.length === 1 && l.tokens[0]!.name === "Doom Crown" && !/flow question one/.test(l.text), l);
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("clickGame");
  await sleep(300);
  check("an empty new thread is never saved", threadsOnDisk().length === savedBefore, [savedBefore, threadsOnDisk().length]);

  // --- the unseen-answer exception ---
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("replyDelay", { arg: "800" });
  await send("reply", { arg: "**Late answer.**" });
  await send("ask", { arg: "flow late question" });
  await send("clickGame");
  await sleep(1600);
  await send("replyDelay", { arg: "0" });
  await press();
  l = await look();
  check("an answer that finished while the panel was closed and unseen is what the press opens", l.open && /flow late question/.test(l.text) && /Late answer\./.test(l.text), l.text.slice(0, 300));
  await waitRead();
  await closeAndWait();
  await press();
  l = await look();
  check("once it has been seen, the next press is a new thread again", l.open && !/flow late question/.test(l.text) && l.boxText === "", l.text.slice(0, 300));
  await closeAndWait();

  // An answer still on its way counts like an unseen one (#144).
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("replyDelay", { arg: "2500" });
  await send("reply", { arg: "**Slow answer.**" });
  await send("ask", { arg: "pending question" });
  await sleep(300);
  await send("clickGame");
  await sleep(300);
  await press();
  l = await look();
  check("closed while answering, the press reopens the same thread with the question", l.open && /pending question/.test(await thread()) && !/Slow answer/.test(await thread()), (await thread()).slice(0, 200));
  await sleep(2800);
  await send("replyDelay", { arg: "0" });
  check("and the answer arrives in that thread", /Slow answer\./.test(await thread()), (await thread()).slice(0, 200));
  await waitRead();
  await closeAndWait();

  // --- three threads, then Up and Down ---
  await send("hover", { x: 300, y: 800 });
  await press();
  await askScripted("flow alpha", "**Alpha.**", 400);
  await newThread();
  await askScripted("flow beta", "**Beta.**", 400);
  await newThread();
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  l = await askScripted("flow gamma about this", `**Gamma.**\n\n${lines(40)}`, 700);
  check("the last thread has its item in the question and a long answer", l.tokens.length === 0 && /Point number 40/.test(await thread()) && /Doom Crown/.test(await thread()), (await thread()).slice(0, 200));
  await sleep(300);
  await waitRead();
  await closeAndWait();
  await send("hover", { x: 300, y: 800 });
  await press();
  l = await look();
  check("hotkey: a fresh thread", l.open && l.boxText === "" && !/flow gamma/.test(l.text), l.text.slice(0, 200));
  await realKey("ArrowUp");
  await sleep(500);
  l = await look();
  const gamma = await thread();
  check("then Up: right back in the last thread, its answer and its item in place", /flow gamma about this/.test(gamma) && /Gamma\./.test(gamma) && (await send<number>("count", { arg: "#thread .qa .tok" })) === 1, gamma.slice(0, 200));
  check("the box stays where it was: empty and focused", l.inputFocused && l.boxText === "" && l.active === "panel", l);
  check("scrolled to the end of the answer as it was", !!l.thread && l.thread.scrollTop + l.thread.clientHeight >= l.thread.scrollHeight - 4, l.thread);
  check("it says which thread this is", /Thread 1 of \d+ · 1 question/.test(l.text), l.text.slice(0, 400));
  await shot("flow-up-to-last-thread");
  await realKey("ArrowUp");
  await sleep(400);
  check("Up again is the thread before it", /flow beta/.test(await thread()) && /Thread 2 of \d+/.test((await look()).text), (await thread()).slice(0, 200));
  await realKey("ArrowUp");
  await sleep(400);
  check("and the one before that", /flow alpha/.test(await thread()) && /Thread 3 of \d+/.test((await look()).text), (await thread()).slice(0, 200));
  await realKey("ArrowDown");
  await sleep(400);
  check("Down goes back toward the newer ones", /flow beta/.test(await thread()), (await thread()).slice(0, 200));
  await realKey("ArrowDown");
  await realKey("ArrowDown");
  await sleep(500);
  l = await look();
  check("and past the newest to the fresh, empty thread", !/flow gamma|flow beta/.test(l.text) && l.boxText === "" && /↑ earlier threads/.test(l.text), l.text.slice(0, 300));
  await realKey("ArrowDown");
  await sleep(300);
  check("Down on the fresh thread does nothing", (await look()).boxText === "" && !/flow gamma/.test((await look()).text));
  await realKey("ArrowUp");
  await realKey("ArrowUp");
  await sleep(500);
  check("Up twice from there is the second newest", /flow beta/.test(await thread()), (await thread()).slice(0, 100));

  // typing continues the thread that is shown
  await send("reply", { arg: "**Beta again.**" });
  await send("ask", { arg: "flow beta follow-up" });
  await sleep(500);
  const promptAll = await send<string>("promptAll");
  check("a question asked there continues that thread: the model is given its earlier turn", /flow beta/.test(JSON.stringify(promptAll)) && /flow beta follow-up/.test(JSON.stringify(promptAll)), JSON.stringify(promptAll).slice(0, 300));
  const beta = threadsOnDisk().find((t) => t.turns.some((x) => x.q === "flow beta"));
  check("and is saved in it", beta?.turns.map((x) => x.q).join("|") === "flow beta|flow beta follow-up", beta?.turns);
  check("which is now the newest", threadsOnDisk()[0]!.id === beta?.id);

  // --- with something in the box the arrows are the caret's ---
  console.log("\nArrows inside the question, and Shift+Enter");
  await realKey("a");
  await realKey("b");
  await realKey("shift+Enter");
  await realKey("c");
  await realKey("d");
  const lines2 = await box<{ t: string }[]>("segs");
  check("Shift+Enter adds a new line to the question", lines2.map((s) => s.t).join("") === "ab\ncd", lines2);
  await realKey("ArrowUp");
  const up = await box<{ start: number }>("sel");
  check("Up with text in the box moves the caret up a line", up.start <= 2, up);
  check("and doesn't leave the thread", /flow beta follow-up/.test(await thread()));
  await realKey("ArrowDown");
  const down = await box<{ start: number }>("sel");
  check("Down moves it back", down.start >= 3, down);
  check("still the same thread", /flow beta follow-up/.test(await thread()));
  await shot("flow-two-lines");
  await realKey("Enter");
  await sleep(500);
  const shown = await send<string>("evalJs", { arg: `[...document.querySelectorAll("#thread .qa .q")].at(-1)?.innerText ?? ""` });
  check("Enter sends it, line break and all", /ab\ncd/.test(shown), shown);
  check("the model is given the line break", JSON.stringify(await send("promptAll")).includes("ab\\ncd"), JSON.stringify(await send("promptAll")).slice(0, 200));
  await box("fill:");
  await sleep(100);
  for (const k of ["1", "shift+Enter", "2", "shift+Enter", "3", "shift+Enter", "4", "shift+Enter", "5", "shift+Enter", "6", "shift+Enter", "7", "shift+Enter", "8"]) await realKey(k);
  await sleep(500);
  l = await look();
  const oneLine = 32;
  check("the box grows with its lines, up to a cap, then scrolls", !!l.boxHeight && l.boxHeight > oneLine + 20 && l.boxHeight < 140, l.boxHeight);
  check("and the panel stays on screen", l.bounds.y >= l.workArea.y && l.bounds.y + l.bounds.height <= l.workArea.y + l.workArea.height && l.bounds.x + l.bounds.width <= l.workArea.x + l.workArea.width, [l.bounds, l.workArea]);
  const scrolls = await send<boolean>("evalJs", { arg: `(() => { const q = document.getElementById("question"); return q.scrollHeight > q.clientHeight; })()` });
  check("the box scrolls past its cap", scrolls === true);
  await sleep(600);
  check("with no growth loop: the panel is the same size a moment later", (await look()).bounds.height === l.bounds.height, [l.bounds.height, (await look()).bounds.height]);
  await shot("flow-eight-lines");
  await box("fill:");
  await realKey("ctrl+a");
  await realKey("Backspace");

  // --- items and the box ---
  console.log("\nItems in the question: Ctrl+A then Backspace, the caret");
  await newThread();
  await closeAndWait();
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  check("the hotkey put an item in the box", (await look()).tokens.length === 1);
  await realKey("ctrl+a");
  await realKey("Backspace");
  check("Ctrl+A then Backspace clears an item the hotkey added", (await look()).tokens.length === 0 && (await box<unknown[]>("segs")).length === 0, await box("segs"));
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  await realKey("x");
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  l = await look();
  check("two items and text between them", l.tokens.length === 2 && /x/.test(l.boxText ?? ""), l);
  await realKey("ctrl+a");
  await realKey("Delete");
  check("Ctrl+A then Delete clears them all too", (await look()).tokens.length === 0 && (await look()).boxText === "", await look());
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  await realKey("a");
  await realKey("b");
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await realKey("c");
  await realKey("d");
  const before = await box<{ t?: string; item?: string }[]>("segs");
  await box("select:2:6");
  await realKey("Backspace");
  const after = await box<{ t?: string; item?: string }[]>("segs");
  check("a selection across tokens and text deletes the tokens it covers", before.filter((s) => s.item).length === 2 && after.filter((s) => s.item).length === 1 && !/ab/.test(after.map((s) => s.t ?? "").join("")), { before, after });
  // The states the browser can't edit from: the caret somewhere outside the box or inside a token.
  await send("evalJs", { arg: `(() => { const r = document.createRange(); r.setStart(document.body, 0); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()` });
  await realKey("ctrl+a");
  await realKey("Backspace");
  check("with the selection left outside the box, Ctrl+A then Backspace still clears it", (await look()).tokens.length === 0 && (await box<unknown[]>("segs")).length === 0, await box("segs"));
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  await realKey("z");
  await send("evalJs", { arg: `(() => { const n = document.querySelector(".tok .tn").firstChild; const r = document.createRange(); r.setStart(n, 2); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()` });
  await realKey("ctrl+a");
  await realKey("Backspace");
  check("with the caret inside a token, the same", (await look()).tokens.length === 0 && (await box<unknown[]>("segs")).length === 0, await box("segs"));
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await send("evalJs", { arg: `document.activeElement.blur()` });
  await realKey("ctrl+a");
  await realKey("Backspace");
  check("with the focus nowhere, Ctrl+A and Backspace act on the question", (await look()).tokens.length === 0 && (await box<unknown[]>("segs")).length === 0, await box("segs"));
  const placeholder = await send<{ position: string; text: string; inline: boolean }>("evalJs", { arg: `(() => { const q = document.getElementById("question"); const cs = getComputedStyle(q, "::before"); return { position: cs.position, text: cs.content, inline: cs.display === "inline" && cs.position === "static" }; })()` });
  check("the placeholder is drawn over the empty box, not in its line, so the caret starts at the left edge", placeholder.position === "absolute" && /Ask|Search/.test(placeholder.text), placeholder);
  l = await look();
  await box("type:x");
  const oneChar = (await look()).boxHeight;
  check("the empty box is as tall as a box with one line in it: nothing jumps when typing starts", !!l.boxHeight && l.boxHeight === oneChar, [l.boxHeight, oneChar]);
  await box("fill:");
  await shot("flow-empty-box");
  await closeAndWait();
}

/**
 * A price request typed in words ("price check", "pc", "how much is this worth"), with an item in the question or in the thread (decision 0026,
 * amended): a turn of the thread, answered by the engine with no model, saved in history, reportable like any answer. No window or button.
 */
async function priceRequestChecks(): Promise<void> {
  console.log("\nA price request typed in words");
  const threadsOnDisk = () => (JSON.parse(readFileSync(path.join(userData, "history.json"), "utf8")) as { threads: { id: string; turns: { q: string; a: string; components?: Record<string, unknown> }[] }[] }).threads;
  const thread = async (): Promise<string> => send<string>("evalJs", { arg: `document.getElementById("thread")?.innerText ?? ""` });
  const reportDir = path.join(userData, "report-out");
  const reports = () => (existsSync(reportDir) ? readdirSync(reportDir).filter((f) => f.endsWith(".zip")).sort() : []);
  let l: Look;
  await send("replyClear");
  // The engine answers it: the model is not called.
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await newThread();
  await send("ask", { arg: "pc" });
  await sleep(600);
  l = await look();
  check("an item and \"pc\" give the card in the thread, from the engine", /Doom Crown pc/.test(l.text) && /total maximum Life/.test(l.text) && /this item: 78/.test(l.text), l.text.slice(0, 400));
  check("the question is the player's own words, not \"Price check: [item]\"", !/Price check: /.test(l.text), l.text.slice(0, 200));
  await shot("price-request");
  await sleep(300);
  const saved = threadsOnDisk().find((t) => t.turns.some((x) => /pc$/.test(x.q)));
  check("and it is saved in the thread, with its card", !!saved && Object.keys(saved.turns.at(-1)!.components ?? {}).join() === "market:p1", saved?.turns.map((x) => x.q));
  check("there is no price check key, window or control: Ctrl+P does nothing and the Ctrl+hotkey press opens nothing extra", (await send("chord", { arg: "ctrl+p" })) === false && (await send("count", { arg: "#qPrice" })) === 0, await look());
  // A follow-up and a report on the price turn.
  const promptBefore = await send<string>("prompt");
  await send("ask", { arg: "how much is this worth?" });
  await sleep(600);
  check("asked again in other words, a pure price request never calls the model", (await send<string>("prompt")) === promptBefore && /how much is this worth\?/.test(await thread()), (await thread()).slice(-200));
  const reportsBefore = reports().length;
  await click(".qa:last-child .rlink");
  await sleep(200);
  await click("#repSave");
  await sleep(1500);
  check("Something wrong? on the price turn saves a report that finds the turn in history", reports().length === reportsBefore + 1, reports());
  const zip = readZip(readFileSync(path.join(reportDir, reports().at(-1)!)));
  const summary = zip.entries.find((e) => e.name === "summary.txt")?.data.toString() ?? "";
  check("naming its question and its answer", /The answer this is about/.test(summary) && /how much is this worth\?/.test(summary) && /The answer they saw/.test(summary), summary.slice(0, 900));
  await click("#repBack");

  // Questions that only mention worth go to the model.
  await newThread();
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await send("reply", { arg: "**Probably.**" });
  await send("ask", { arg: "is it worth using?" });
  await sleep(600);
  check("\"is it worth using?\" goes to the model", /Probably\./.test((await look()).text) && /is it worth using/.test(await send<string>("prompt")), (await look()).text.slice(-200));
  await send("reply", { arg: "**Depends.**" });
  await send("ask", { arg: "what's this worth to my build" });
  await sleep(600);
  check("so does \"what's this worth to my build\"", /Depends\./.test((await look()).text), (await look()).text.slice(-200));
  // A mixed question: the model has the price_check tool.
  await send("reply", { arg: "@price {}\n**Fine to use.**\n\n[[market:p1]]" });
  await send("ask", { arg: "price check this and tell me if I should use it" });
  await sleep(800);
  l = await look();
  check("a mixed question goes to the model, which still gets a price from its tool", /Fine to use\./.test(l.text) && /this item: 78/.test(l.text), l.text.slice(-300));

  // Several items: each is checked, in order.
  await newThread();
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  await send("ask", { arg: "pc" });
  await sleep(800);
  l = await look();
  const order = [l.text.indexOf("Doom Crown"), l.text.indexOf("Morbid Saw")];
  const cards = (await thread()).match(/rolled \d+ of|this item: \d+/g)?.length ?? 0;
  check("with two items, \"pc\" checks both, each under its name, in order", order[0]! >= 0 && order[1]! > order[0]! && cards >= 2 && /Gallant Helm/.test(l.text), [order, cards]);
  await shot("price-request-two-items");

  // With no item in the question, the thread's latest item.
  await newThread();
  await send("hover", { x: 300, y: 300, arg: UNIQUE_BOOTS });
  await press();
  await send("ask", { arg: "what's it worth" });
  await sleep(600);
  await send("ask", { arg: "price?" });
  await sleep(600);
  await send("evalJs", { arg: `document.querySelectorAll(".qa.collapsed .q").forEach((q) => q.click())` });
  check("with no item in the question it is about the thread's latest item", ((await thread()).match(/Search by name: Bramblejack/g)?.length ?? 0) === 2, (await thread()).slice(-300));
  await send("clickGame");
  await sleep(300);

  // Old history: price check turns as they were saved, and a context turn.
  await send("hover", { x: 300, y: 800 });
  await press();
  await click("#qHist");
  await click('.hrow[data-id="oldprice"]');
  await sleep(300);
  l = await look();
  check("a thread saved with a price check as a turn still opens, card and all", /Price check: Old Sword/.test(l.text) && /\+# to maximum Life/.test(l.text), l.text.slice(0, 300));
  await shot("price-old-history");
  await click("#qHist");
  await click('.hrow[data-id="oldcontext"]');
  await sleep(300);
  l = await look();
  check("and one started from a price check (a turn the model reads differently) opens too", /Price check: Old Helm/.test(l.text) && /fair price/.test(l.text), l.text.slice(0, 300));
  await send("clickGame");
  await sleep(300);
}

/** An unsent draft survives the panel closing, however it closed (decision 0016, amended): the next press reopens that thread with the draft as it was. */
async function draftChecks(): Promise<void> {
  console.log("\nAn unsent draft stays when the panel is dismissed");
  const realKey = (k: string) => send("realKey", { arg: k });
  const box = <T = unknown>(arg: string) => send<T>("box", { arg });
  const thread = async (): Promise<string> => send<string>("evalJs", { arg: `document.getElementById("thread")?.innerText ?? ""` });
  const savedCount = () => (JSON.parse(readFileSync(path.join(userData, "history.json"), "utf8")) as { threads: unknown[] }).threads.length;
  const clearBox = async () => {
    await box("clear");
    await sleep(100);
  };
  let l: Look;
  await send("replyClear");
  await send("clickGame");
  await sleep(300);
  // A thread to come back to, then the box emptied and the panel closed.
  await send("hover", { x: 300, y: 800 });
  await press();
  await clearBox();
  await askScripted("draft thread question", "**Draft thread answer.**", 500);
  await sleep(5300);
  const saved = savedCount();

  const ways: Array<[string, () => Promise<void>]> = [
    ["Esc", async () => void (await send("escape"))],
    ["the hotkey over the panel", async () => pressClose()],
    ["a click back into the game", async () => void (await send("clickGame"))],
    ["a click on the icon", async () => clickIcon(false)],
  ];
  for (const [name, dismiss] of ways) {
    await clearBox();
    await box("type:abcdef");
    await box("select:2");
    await dismiss();
    await sleep(350);
    check(`dismissed by ${name}: the panel is closed`, settled(await look(), false), await look());
    await send("hover", { x: 300, y: 800 });
    await press();
    l = await look();
    check(`reopened after ${name}: the same thread with the draft, caret and all`, l.open && l.inputFocused && l.boxText === "abcdef" && /draft thread question/.test(await thread()) && (await box<{ start: number }>("sel")).start === 2, [l.boxText, (await thread()).slice(0, 80), await box("sel")]);
  }
  check("none of that saved anything: a thread of only a draft isn't history", savedCount() === saved, [saved, savedCount()]);
  await shot("draft-back");

  // Up and Down are the caret's while there is a draft.
  await realKey("ArrowUp");
  await sleep(300);
  check("with a draft, Up moves the caret and the thread stays", /draft thread question/.test(await thread()) && (await look()).boxText === "abcdef", (await thread()).slice(0, 80));

  // An item pressed over on reopening goes into the draft at the caret.
  await box("select:2");
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  const segs = await box<Array<{ t?: string; item?: string }>>("segs");
  check("a press over an item on reopening adds it to the draft at the caret, in the same thread", segs.filter((s) => s.item).length === 1 && /^ab/.test(segs[0]?.t ?? "") && /cdef$/.test(segs.at(-1)?.t ?? "") && /draft thread question/.test(await thread()), segs);

  // An item the hotkey added stays deletable when the draft comes back.
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  l = await look();
  check("the draft with the hotkey's item in it came back", l.tokens.length === 1, l);
  await realKey("ctrl+a");
  await realKey("Backspace");
  check("and Ctrl+A then Backspace clears it, token included", (await look()).tokens.length === 0 && (await box<unknown[]>("segs")).length === 0, await box("segs"));

  // Ctrl+N starts a new thread and the draft doesn't come along.
  await box("type:to be dropped");
  await newThread();
  check("Ctrl+N starts a new thread and drops the draft", !/draft thread question/.test(await thread()) && (await look()).boxText === "", (await look()).text.slice(0, 200));

  // An empty box: a new thread per press, and Up goes back.
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  l = await look();
  check("with the box empty a press is a new thread", l.boxText === "" && !/draft thread question/.test(await thread()), l.text.slice(0, 200));
  await realKey("ArrowUp");
  await sleep(400);
  check("and Up, after the draft was cleared, goes back to the last thread", /draft thread question/.test(await thread()), (await thread()).slice(0, 100));

  // An unseen answer and a draft: the thread, with its answer, and the draft.
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("replyDelay", { arg: "800" });
  await send("reply", { arg: "**Unseen answer.**" });
  await send("ask", { arg: "draft unseen question" });
  await box("type:half a thought");
  await send("clickGame");
  await sleep(1600);
  await send("replyDelay", { arg: "0" });
  await press();
  l = await look();
  check("an answer that finished unseen and a draft: the thread with its answer, and the draft", /draft unseen question/.test(await thread()) && /Unseen answer\./.test(await thread()) && l.boxText === "half a thought", [l.boxText, (await thread()).slice(0, 100)]);
  await sleep(5300);

  await clearBox();
  await send("clickGame");
  await sleep(300);
}

/**
 * The panel's window is as tall as the room allows and is laid out once, when the panel opens (or the room changes): adding lines, sending and a
 * streaming answer change only the visible box inside it, in the page's CSS. So while the panel is open none of them may call setBounds at all, and the edge of
 * the visible box nearest the icon must be exactly where the icon puts it (sampled all the time). At 100%, 125% and 150%.
 */
async function steadyChecks(scale: number): Promise<void> {
  console.log(`\nThe panel is never resized while its content changes (${Math.round(scale * 100)}%)`);
  const realKey = (k: string) => send("realKey", { arg: k });
  await stop();
  extraArgs = scale === 1 ? [] : [`--force-device-scale-factor=${scale}`];
  await start();
  const box0 = async (): Promise<void> => {
    await send("box", { arg: "clear" });
    await sleep(80);
  };
  const step = (v: number) => Math.round(v / 4) * 4;
  for (const [name, frac] of [["upper half", 0.3], ["middle, above", 0.46], ["middle, below", 0.56], ["lower half", 0.8]] as const) {
    await send("clickGame");
    await sleep(300);
    const icon = await send<{ bounds: Electron.Rectangle; workArea: Electron.Rectangle }>("iconLook");
    const c = { x: icon.bounds.x + icon.bounds.width / 2, y: icon.bounds.y + icon.bounds.height / 2 };
    const targetY = icon.workArea.y + Math.round(icon.workArea.height * frac);
    await send("iconDown", c);
    await sleep(150);
    for (let i = 1; i <= 6; i++) {
      await send("iconMove", { x: c.x, y: c.y + ((targetY - c.y) * i) / 6 });
      await sleep(60);
    }
    await send("iconUp", { x: c.x, y: targetY });
    await sleep(300);
    const at = await send<{ bounds: Electron.Rectangle; workArea: Electron.Rectangle; growsUp: boolean }>("iconLook");
    await send("hover", { x: 300, y: 800 });
    await press();
    await box0();
    await sleep(400);
    // The edge of the visible box nearest the icon is the icon's own edge, on a whole step.
    const anchor = at.growsUp ? step(at.bounds.y + at.bounds.height) : step(at.bounds.y);
    const edgeOf = (b: Electron.Rectangle) => (at.growsUp ? b.y + b.height : b.y);
    const opened = (await look()).bounds;
    check(`${name}: the visible panel opens with its icon-side edge on the icon's`, edgeOf(opened) === anchor, { anchor, opened });
    const phases: Array<[string, () => Promise<void>]> = [
      ["Shift+Enter lines", async () => {
        for (let i = 0; i < 6; i++) {
          await realKey("a");
          await realKey("shift+Enter");
          await sleep(120);
        }
      }],
      ["sending and a streamed answer", async () => {
        await box0();
        await send("reply", { arg: `**Streamed.**\n\n${lines(70)}` });
        await send("ask", { arg: "steady question" });
        await sleep(2500);
      }],
      ["a second question and answer", async () => {
        await send("reply", { arg: `**Again.**\n\n${lines(20)}` });
        await send("ask", { arg: "second steady question" });
        await sleep(1500);
      }],
    ];
    for (const [phase, run] of phases) {
      await send("boundsLog", { arg: "clear" });
      const heights = new Set<number>();
      const edges = new Set<number>();
      let sampling = true;
      const sampler = (async () => {
        while (sampling) {
          const b = (await look()).bounds;
          heights.add(b.height);
          edges.add(edgeOf(b));
          await sleep(50);
        }
      })();
      await run();
      sampling = false;
      await sampler;
      const calls = (await send<unknown[]>("boundsLog")).length;
      console.log(`  ${name} (${at.growsUp ? "grows up" : "grows down"}), ${phase}: ${JSON.stringify({ setBounds: calls, visibleHeights: [...heights].length, edge: [...edges] })}`);
      check(`${name}, ${phase}: the window is not resized or moved at all (no setBounds)`, calls === 0, calls);
      check(`${name}, ${phase}: the visible box's icon-side edge never moves (sampled while it changed)`, edges.size === 1 && edges.has(anchor), { anchor, edges: [...edges] });
    }
    await send("escape");
    await sleep(300);
  }
}

/** The window ignores the mouse outside the visible box (so the game has it there) and takes it inside; auto-hide and "the cursor is over the panel" mean the visible box. */
async function panelMouseChecks(): Promise<void> {
  console.log("\nThe mouse: only the visible box takes it");
  const at = () => send<{ window: Electron.Rectangle; visible: Electron.Rectangle; cap: number }>("panelWindow");
  const mouse = () => send<{ ignoring: boolean; capturing: boolean }>("panelMouse");
  await send("clickGame");
  await sleep(300);
  check("closed, the window ignores the mouse", (await mouse()).ignoring === true, await mouse());
  await send("hover", { x: 300, y: 800 });
  await press();
  await newThread(); // a short panel (an unseen long answer would fill the window)
  await send("box", { arg: "clear" });
  await sleep(500);
  const p = await at();
  check("the window is taller than the visible box (it has the room, the box has the content)", p.window.height > p.visible.height + 100 && p.visible.x === p.window.x, p);
  check("and the visible box lies inside it", p.visible.y >= p.window.y && p.visible.y + p.visible.height <= p.window.y + p.window.height, p);
  const rel = (x: number, y: number) => ({ x: Math.round(x - p.window.x), y: Math.round(y - p.window.y) });
  const inside = rel(p.visible.x + p.visible.width / 2, p.visible.y + p.visible.height / 2);
  const growsUp = p.visible.y + p.visible.height === p.window.y + p.window.height;
  const outside = rel(p.visible.x + p.visible.width / 2, growsUp ? p.window.y + 30 : p.window.y + p.window.height - 30);
  await send("mouseMove", inside);
  check("a mouse move over the visible box makes the window take the mouse", (await mouse()).capturing && !(await mouse()).ignoring, await mouse());
  await send("mouseMove", outside);
  check("a mouse move in the window's transparent part gives the mouse back to the game (clicks and the wheel pass through)", !(await mouse()).capturing && (await mouse()).ignoring, await mouse());
  await send("mouseMove", inside);
  check("and over the box again it takes it", (await mouse()).capturing, await mouse());
  await send("clickGame");
  await sleep(400);
  check("closing the panel gives the mouse back at once", (await mouse()).ignoring, await mouse());

  // Auto-hide and the hotkey over the panel use the visible box. The cursor starts over the box; a move into the transparent part, far from the box, closes it.
  await send("hover", { x: p.visible.x + p.visible.width / 2, y: p.visible.y + p.visible.height / 2 });
  await send("copyDelay", { arg: "1200" });
  await send("hotkey");
  await sleep(300);
  const far = growsUp ? p.window.y + 20 : p.window.y + p.window.height - 20;
  check("opening without focus (the copy still running): the panel is up", (await look()).open && (await look()).active === "game", await look());
  await send("hover", { x: p.visible.x + p.visible.width / 2, y: far });
  await sleep(500);
  check("a cursor in the window but far from the visible box closes it (auto-hide goes by the box, not the window)", !(await look()).open, { far, visible: p.visible, window: p.window });
  await sleep(1200);
  await send("copyDelay", { arg: "0" });
  await send("clickGame");
  await sleep(300);
  // The hotkey over the window's transparent part is not "over the panel": it is a press over the game, which copies.
  await send("hover", { x: 300, y: 800 });
  await press();
  await sleep(300);
  const keys = (await send<{ keys: number }>("copies")).keys;
  await send("hover", { x: p.visible.x + p.visible.width / 2, y: far });
  await press();
  check("the hotkey with the cursor in the window but off the visible box is a press over the game (one copy), not a close", (await send<{ keys: number }>("copies")).keys === keys + 1, await send("copies"));
  await send("clickGame");
  await sleep(300);
}

/**
 * Does the page ever draw an older state while the panel's height changes? A frame recorder runs in the page (every animation frame: the box's
 * content and class, the conversation's blocks, the visible panel's rectangle) while lines are added, a question is sent and an answer streams.
 * No frame may show less content than the frame before it, or the box going back to its empty look with text in it, or the conversation losing a block.
 */
async function frameChecks(): Promise<void> {
  console.log("\nNo frame of an older state while the height changes");
  const realKey = (k: string) => send("realKey", { arg: k });
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("box", { arg: "clear" });
  await send("evalJs", { arg: `(() => { window.__frames = []; const tick = () => { const q = document.getElementById("question"); const t = document.getElementById("thread"); const r = document.getElementById("root").getBoundingClientRect();
    window.__frames.push({ t: performance.now(), text: q ? q.textContent.length : -1, blank: q ? q.classList.contains("blank") : null, kids: t ? t.children.length : -1, answer: t ? t.textContent.length : -1, top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) }); window.__raf = requestAnimationFrame(tick); }; tick(); return true; })()` });
  for (let i = 0; i < 6; i++) {
    await realKey("a");
    await realKey("shift+Enter");
    await sleep(100);
  }
  await send("reply", { arg: `**Streamed.**\n\n${lines(40)}` });
  await send("ask", { arg: "frame question" });
  await sleep(2200);
  const frames = await send<Array<{ t: number; text: number; blank: boolean | null; kids: number; answer: number; top: number; bottom: number; h: number }>>("evalJs", { arg: `(() => { cancelAnimationFrame(window.__raf); return window.__frames; })()` });
  // While the box holds text it is never "blank"; the box's text only grows until it is sent; the conversation's text only grows.
  let sent = false;
  let bad: unknown;
  for (let i = 1; i < frames.length && !bad; i++) {
    const a = frames[i - 1]!;
    const b = frames[i]!;
    if (b.kids > a.kids) sent = true;
    if (!sent && b.text < a.text) bad = { i, a, b, why: "the box lost text" };
    else if (b.text > 0 && b.blank) bad = { i, b, why: "the box looked empty with text in it" };
    else if (b.kids < a.kids) bad = { i, a, b, why: "the conversation lost a block" };
    else if (b.answer < a.answer && b.kids === a.kids) bad = { i, a, b, why: "an answer lost text" };
  }
  check(`over ${frames.length} frames the page never draws an older state`, frames.length > 60 && !bad, bad);
  const shifts = frames.filter((f, i) => i > 0 && (f.bottom !== frames[i - 1]!.bottom) && (f.top !== frames[i - 1]!.top && f.h === frames[i - 1]!.h));
  check("and the visible panel never moves as a whole (its height changes, its position doesn't)", shifts.length === 0, shifts.slice(0, 3));
  await send("clickGame");
  await sleep(300);
}

/** Voice input (decision 0034): a tap is as before, a held key records, and the words land in the box. The microphone and the engine are pretend. */
async function voiceChecks(): Promise<void> {
  console.log("\nVoice input");
  const js = <T = unknown>(code: string) => send<T>("evalJs", { arg: code });
  const mic = () => js<{ open: number; opened: number }>("({ open: __mic.open, opened: __mic.opened })");
  const setMic = (patch: string) => js(`Object.assign(__mic, ${patch}), true`);
  const engine = (patch: Record<string, unknown>) => send("voice", { arg: JSON.stringify(patch) });
  const line = () => js<string>(`(() => { const l = document.getElementById("voiceLine"); return l && !l.hidden ? l.textContent : ""; })()`);
  const copies = async () => (await send<{ keys: number }>("copies")).keys;
  const boxText = async () => (await look()).boxText ?? "";
  /** The panel closed, the box empty, the game active, this item (or nothing) under the cursor. */
  const ready = async (item: string | undefined) => {
    await send("replyClear");
    await send("box", { arg: "clear" });
    await sleep(100);
    await send("clickGame");
    await sleep(400);
    await send("hover", { x: 300, y: 800, ...(item ? { arg: item } : {}) });
  };
  const hold = async (ms = 600) => {
    await send("keyDown");
    await sleep(ms);
  };
  const release = async (ms = 500) => {
    await send("keyUp");
    await sleep(ms);
  };
  await engine({ text: "is this worth selling", downloadMs: 0, transcribeMs: 50, fail: "" });

  // A tap is what it always was.
  await ready(RARE_HELM);
  const turns = () => send<number>("count", { arg: "#thread .qa" });
  await send("keyDown");
  await sleep(120);
  await release();
  let l = await look();
  check("a tap by someone who has never used voice never opens the microphone", l.open && l.inputFocused && /^\[Doom Crown\]\s*$/.test(l.boxText ?? "") && (await mic()).opened === 0 && (await line()) === "" && (await send<unknown[]>("voiceCalls")).length === 0, [l.boxText, await mic(), await line()]);

  // A hold: one copy, the indicator, repeats ignored, the words beside the item.
  await ready(RARE_HELM);
  const before = await copies();
  const openedBefore = (await mic()).opened;
  await send("keyDown");
  await sleep(150);
  check("before the first use, nothing records until the key has been held a moment", (await mic()).opened === openedBefore && (await line()) === "", [await mic(), await line()]);
  await sleep(350);
  for (let i = 0; i < 5; i++) await send("keyDown");
  await sleep(150);
  check("held: the microphone is open and the panel says so", (await mic()).open === 1 && /Listening… release the key/.test(await line()) && (await mic()).opened === openedBefore + 1, [await mic(), await line()]);
  check("one copy keypress for the whole hold, repeats and all", (await copies()) === before + 1, [before, await copies()]);
  await shot("voice-listening");
  await release(700);
  l = await look();
  check("released: the words are in the box after the item, the microphone closed", /^\[Doom Crown\] is this worth selling$/.test((l.boxText ?? "").trim()) && (await mic()).open === 0 && (await line()) === "", [l.boxText, await mic(), await line()]);
  check("nothing was sent", (await turns()) === 0, await turns());
  const calls = await send<{ bytes: number; prompt: string }[]>("voiceCalls");
  const final = calls.at(-1)!;
  check("the engine got a WAV with the silence cut and a hint naming the item", final.bytes > 20_000 && final.bytes < 40_000 && /Doom Crown, Gallant Helm\. Okay, here it is\.$/.test(final.prompt) && /Exalted Orb/.test(final.prompt), calls);
  await shot("voice-heard");
  await send("box", { arg: "command:undo" });
  await sleep(150);
  check("Ctrl+Z takes the spoken words out again", /^\[Doom Crown\]$/.test((await boxText()).trim()), await boxText());

  // While the key is held, each pause in the talking shows what has been said so far in the box, greyed, after the item.
  const preview = () => js<{ text: string; style: string; color: string }>(`(() => { const q = document.getElementById("question"); const s = getComputedStyle(q, "::after"); return { text: q.getAttribute("data-preview") ?? "", style: s.fontStyle, color: s.color }; })()`);
  await engine({ text: "does this beat my current helmet", partials: ["does this", "does this beat my"] });
  await setMic("{ talkMs: 800, pauseMs: 700 }");
  await ready(RARE_HELM);
  type Call = { preview: boolean };
  const calls_ = () => send<Call[]>("voiceCalls");
  const start = (await calls_()).length;
  await hold(1900);
  let p = await preview();
  check("held: at the first pause a greyed, italic preview shows after the item, outside the content", p.text === "does this" && p.style === "italic" && /^\[Doom Crown\]$/.test((await boxText()).trim()), [p, await boxText()]);
  await sleep(1400);
  p = await preview();
  check("and it grows at the next pause", p.text === "does this beat my", p);
  await shot("voice-preview");
  await engine({ transcribeMs: 800, partials: ["does this beat my"] });
  await release(200);
  p = await preview();
  check("released: the preview stays, marked as finishing, until the words arrive", p.text === "does this beat my …" && /^\[Doom Crown\]$/.test((await boxText()).trim()), [p, await boxText()]);
  await shot("voice-preview-finishing");
  await sleep(1500);
  check("then the final words are real text and the preview is gone", (await preview()).text === "" && /^\[Doom Crown\] does this beat my current helmet$/.test((await boxText()).trim()), [await preview(), await boxText()]);
  const made = (await calls_()).slice(start);
  check("one preview per pause, then one final at full quality", made.length === 3 && made.slice(0, -1).every((c) => c.preview) && !made.at(-1)!.preview, made);

  // Talking without a pause gets one anyway, after about two seconds; silence afterwards asks for nothing more.
  await engine({ text: "is this worth selling", partials: ["is this"], transcribeMs: 50 });
  await setMic("{ talkMs: undefined, quietAfterMs: 2500 }");
  await ready(undefined);
  const before_ = (await calls_()).length;
  await hold(1500);
  check("talking nonstop: nothing yet after a second and a half", (await calls_()).length === before_);
  await sleep(1300);
  check("but a preview at about two seconds", (await calls_()).length === before_ + 1 && (await preview()).text === "is this", await preview());
  await sleep(1600);
  check("the pause after it adds at most one more, and silence none", (await calls_()).length <= before_ + 2, (await calls_()).length - before_);
  await release(600);
  await setMic("{ quietAfterMs: undefined }");

  // A preview still on its way at the release never lands.
  await engine({ transcribeMs: 1500, partials: ["stale words"] });
  await ready(undefined);
  await hold(2500);
  await release(3500);
  check("a slow preview answering after the release is dropped: the final wins", (await preview()).text === "" && (await boxText()) === "is this worth selling", [await preview(), await boxText()]);
  await engine({ partials: [], transcribeMs: 50 });

  // Words have been written down: from here the microphone opens with the key, so the first word isn't lost.
  await ready(undefined);
  const used = (await mic()).opened;
  await send("keyDown");
  await sleep(150);
  check("after the first use it opens as the key goes down, with nothing shown", (await mic()).open === 1 && (await mic()).opened === used + 1 && (await line()) === "", [await mic(), await line()]);
  const heardBefore = (await send<unknown[]>("voiceCalls")).length;
  await release();
  check("and a tap closes it again with nothing done", (await mic()).open === 0 && (await boxText()) === "" && (await send<unknown[]>("voiceCalls")).length === heardBefore, [await mic(), await boxText()]);
  check("the first use is remembered", (JSON.parse(readFileSync(path.join(userData, "settings.json"), "utf8")) as { voiceUsed?: boolean }).voiceUsed === true);

  // First use of the engine: getting it.
  await ready(undefined);
  await engine({ downloadMs: 3000 });
  await hold(900);
  check("on first use it says it is getting ready, with progress, while listening", /Listening.*Getting voice ready… \d+%/.test(await line()), await line());
  await shot("voice-getting-ready-listening");
  const quietCalls = (await send<unknown[]>("voiceCalls")).length;
  await sleep(2000);
  check("no previews are asked for while the engine is not ready", (await send<unknown[]>("voiceCalls")).length === quietCalls && (await preview()).text === "");
  await release(400);
  check("after the release it still says so", /^Getting voice ready… \d+%$/.test(await line()), await line());
  await shot("voice-getting-ready");
  await sleep(3000);
  check("and the words land once it is ready", (await boxText()).trim() === "is this worth selling" && (await line()) === "", [await boxText(), await line()]);

  // While the engine writes.
  await ready(undefined);
  await engine({ transcribeMs: 1200 });
  await hold();
  await release(300);
  check("while the engine works it says so", (await line()) === "Writing it down…", await line());
  await sleep(1300);
  await engine({ transcribeMs: 50 });

  // Failures: a plain line, and typing still works.
  await ready(undefined);
  await engine({ fail: "download" });
  await hold(800);
  check("a failed download says so plainly and closes the microphone", /Couldn't download the voice files/.test(await line()) && (await mic()).open === 0, [await line(), await mic()]);
  await release();
  await send("box", { arg: "type:typed instead" });
  check("and typing still works", (await boxText()) === "typed instead", await boxText());
  await shot("voice-download-failed");
  await engine({ fail: "transcribe" });
  await ready(undefined);
  await hold();
  await release(700);
  check("a failed engine says so plainly", /Voice input didn't work/.test(await line()), await line());
  await shot("voice-engine-failed");
  await engine({ fail: "" });
  await setMic("{ silent: true }");
  await ready(undefined);
  await hold();
  const sent = (await send<unknown[]>("voiceCalls")).length;
  await release(600);
  check("silence is not sent to the engine", /Didn't catch that/.test(await line()) && (await send<unknown[]>("voiceCalls")).length === sent && (await boxText()) === "", [await line(), await boxText()]);
  await setMic("{ silent: false, broken: true }");
  await ready(undefined);
  await hold();
  check("no microphone is said so", /No microphone/.test(await line()), await line());
  await release();
  await setMic("{ broken: false }");

  // Closing the panel drops the recording.
  await ready(undefined);
  await hold();
  await send("escape");
  await sleep(300);
  check("Esc while recording closes the microphone", (await mic()).open === 0 && settled(await look(), false), await mic());
  await release();
  await send("hover", { x: 300, y: 800 });
  await press();
  check("and nothing of it lands later", (await boxText()) === "", await boxText());

  // The mic button.
  await ready(undefined);
  await press();
  await click("#mic");
  await sleep(300);
  check("the mic button starts recording", (await mic()).open === 1 && /click the mic again/.test(await line()), await line());
  await shot("voice-mic-button");
  await click("#mic");
  await sleep(500);
  check("and a second click ends it", (await mic()).open === 0 && (await boxText()) === "is this worth selling", await boxText());
  await send("box", { arg: "clear" });
  await setMic("{ quietAfterMs: 700 }");
  await click("#mic");
  await sleep(3200);
  check("it also ends when the talking stops", (await mic()).open === 0 && (await boxText()) === "is this worth selling", [await mic(), await boxText()]);
  await setMic("{ quietAfterMs: undefined }");

  // Holding with the panel already focused and the cursor away, over nothing: a tap closes it as before, a hold talks to it.
  await ready(undefined);
  await press();
  await send("hover", { x: 1700, y: 900 });
  await hold(700);
  l = await look();
  check("held over nothing with the panel focused: it stays up and records", l.open && (await mic()).open === 1, [l.open, await mic()]);
  await release(600);
  l = await look();
  check("and the words land", l.open && l.boxText === "is this worth selling", [l.open, l.boxText]);
  await send("box", { arg: "clear" });
  await send("keyDown");
  await sleep(80);
  await release(500);
  check("a tap there still closes it", settled(await look(), false), await look());

  // Over the panel the press closes it, held or not.
  await ready(undefined);
  await press();
  await overPanel();
  const opened = (await mic()).opened;
  await hold();
  check("held over the panel: it closes and the microphone is never opened", settled(await look(), false) && (await mic()).opened === opened && (await mic()).open === 0, await mic());
  await release();
}

/**
 * The first run (decision 0035): with no key the panel holds setup and nothing else, a refused key says why, an accepted one opens the question box.
 * The keys are made up and the check is the test platform's: no network. The accepted key stays in the throwaway profile for every later step.
 */
async function firstRunChecks(): Promise<void> {
  console.log("\nFirst run: no key yet");
  const keyFiles = () => readdirSync(userData).filter((f) => f.endsWith("-key.bin"));
  const setKeyField = (value: string) => send("evalJs", { arg: `(document.getElementById("setupKey").value = ${JSON.stringify(value)}, true)` });
  const setupShown = async () => (await send<number>("count", { arg: "#setupKey" })) === 1 && (await send<number>("count", { arg: "#question" })) === 0;
  env.POE2C_APP_TEST_ACTIVE = "other";
  await start();
  delete env.POE2C_APP_TEST_ACTIVE;
  let l = await until((x) => settled(x, true)); // the fade-in can outlast the start
  check("at launch with another window in front, setup opens by itself, focused", settled(l, true) && l.active === "panel" && (await setupShown()), l);
  await stop();
  await start();
  l = await until((x) => settled(x, true)); // the fade-in can outlast the start
  check("at launch over the game, setup opens by itself and the game keeps focus", settled(l, true) && l.active === "game" && l.clickable && (await setupShown()), l);
  await shot("setup-at-launch");
  await send("hover", { x: 1800, y: 50 });
  await sleep(600);
  check("moving the cursor away doesn't dismiss it", (await look()).open);
  await send("escape");
  await sleep(300);
  check("Esc in the game puts it away", !(await look()).open);
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  l = await look();
  check("the hotkey opens setup, focused, in place of the question box", l.open && l.active === "panel" && (await setupShown()) && /Set up poe2c/.test(l.text) && /Get a key/.test(l.text) && /Check and start/.test(l.text), l.text.slice(0, 500));
  check("no item is copied before there is a model", (await send<{ keys: number }>("copies")).keys === 0);
  const model = () => send<string>("evalJs", { arg: `document.getElementById("setupModel").value` });
  check("Anthropic and today's default model are chosen already", (await model()) === "claude-haiku-5-5", await model());
  await shot("setup");
  await press();
  check("pressing again closes it", !(await look()).open);
  await clickIcon();
  check("the companion icon opens setup too", (await look()).open && (await setupShown()));
  check("the panel shortcuts don't lead away from it", (await send("chord", { arg: "ctrl+n" })) === false && (await setupShown()));

  await click("#setupStart");
  check("an empty key is asked for", /Paste your API key first/.test((await look()).text));
  await setKeyField("sk-ant-bad-made-up-0000");
  await click("#setupStart");
  await sleep(500);
  l = await look();
  check("a refused key says so in plain words and keeps setup up", /That didn't work: The provider didn't accept it/.test(l.text) && (await setupShown()) && keyFiles().length === 0, { text: l.text.slice(0, 600), files: keyFiles() });
  await shot("setup-refused");
  await send("evalJs", { arg: `(() => { const s = document.getElementById("setupProvider"); s.value = "openai"; s.dispatchEvent(new Event("change")); return true; })()` });
  check("choosing OpenAI preselects its cheaper model", (await model()) === "gpt-5-mini", await model());
  await send("evalJs", { arg: `(() => { const s = document.getElementById("setupProvider"); s.value = "anthropic"; s.dispatchEvent(new Event("change")); return true; })()` });

  const key = "sk-ant-made-up-for-the-app-test-1111";
  await setKeyField(key);
  await click("#setupStart");
  await sleep(700);
  l = await look();
  check("an accepted key opens the question box, ready to type in", (await send<number>("count", { arg: "#setupKey" })) === 0 && l.inputFocused && l.ready === "1", l);
  check("it is saved encrypted, and is in no log", keyFiles().join() === "anthropic-key.bin" && !readFileSync(path.join(userData, "anthropic-key.bin")).toString("latin1").includes(key) && !output.includes(key), keyFiles());
  await shot("setup-done");
  await askScripted("is the model there", "**Ready.**");
  check("and a question is answered", /Ready\./.test((await look()).text), (await look()).text.slice(-200));

  await click("#qSettings");
  await click("#removeKey");
  await sleep(300);
  await send("chord", { arg: "ctrl+n" });
  await sleep(300);
  check("with the key removed, a new thread leads to setup, not the box", await setupShown(), (await look()).text.slice(0, 300));
  await click("#close");
  await sleep(200);
  await send("clickGame");
  await sleep(300);
  await press();
  check("and so does the next press of the hotkey", await setupShown(), (await look()).text.slice(0, 300));
  await setKeyField(key);
  await click("#setupStart");
  await sleep(700);
  check("and a key sets it up again", (await send<number>("count", { arg: "#question" })) === 1 && keyFiles().length === 1);
  await send("clickGame");
  await sleep(300);
  // Quit, not killed: the saved key has to be readable by every later start.
  const gone = new Promise((r) => app.once("exit", r));
  await send("quit");
  await gone;
  await start();
  await send("hover", { x: 300, y: 800 });
  await press();
  check("after a restart the key is still there: no setup", (await send<number>("count", { arg: "#question" })) === 1 && (await send<number>("count", { arg: "#setupKey" })) === 0);
  await stop();
}

async function main(): Promise<void> {
  await firstRunChecks();
  if (process.env.APP_TEST_ONLY === "setup") return;
  if (process.env.APP_TEST_ONLY === "voice") {
    await start();
    await voiceChecks();
    return;
  }
  if (process.env.APP_TEST_ONLY === "trade") {
    await start();
    await tradeChecks();
    await rankChecks();
    return;
  }
  if (process.env.APP_TEST_ONLY === "frames") {
    await start();
    await frameChecks();
    return;
  }
  if (process.env.APP_TEST_ONLY === "steady") {
    await start();
    await steadyChecks(1.25);
    await steadyChecks(1.5);
    await steadyChecks(1);
    await panelMouseChecks();
    return;
  }
  if (process.env.APP_TEST_ONLY === "flow") {
    await start();
    await panelFlowChecks();
    await draftChecks();
    await priceRequestChecks();
    const errors = output.split("\n").filter((x) => /uncaughtException|unhandledRejection|ui:error|ui:rejection|hotkeyFailed|rendererGone/.test(x));
    check("no errors in the app log", errors.length === 0, errors);
    return;
  }
  if (process.env.APP_TEST_ONLY === "documents") {
    await start();
    await documentChecks();
    await documentScaleChecks(1.25);
    await documentScaleChecks(1.5);
    const errors = output.split("\n").filter((x) => /uncaughtException|unhandledRejection|ui:error|ui:rejection|hotkeyFailed|rendererGone/.test(x));
    check("no errors in the app log", errors.length === 0, errors);
    return;
  }
  if (process.env.APP_TEST_ONLY === "sweep") {
    const scale = Number(process.env.APP_TEST_SCALE ?? 1.25);
    extraArgs = scale === 1 ? [] : [`--force-device-scale-factor=${scale}`];
    await start();
    const ctx: LayoutContext = { send, sleep, check, look, press, click, shot, restart: async () => undefined, startFresh, askScripted: (q, r, w) => askScripted(q, r, w) };
    await sweepScenario(ctx, { anchor: (process.env.APP_TEST_ANCHOR as "top" | "bottom") ?? "bottom", count: Number(process.env.APP_TEST_COUNT ?? 60), tag: `${Math.round(scale * 100)}%`, shots: true });
    await capScenario(ctx, { tag: `${Math.round(scale * 100)}%`, cap: 600 });
    return;
  }
  if (process.env.APP_TEST_ONLY === "layout") {
    // Debugging aid: a thread copied from a real history.json into this test's throwaway folder (read-only on the original), resumed and measured.
    const real = process.env.APP_TEST_THREAD_FILE;
    if (real) {
      const id = process.env.APP_TEST_THREAD_ID;
      const found = (JSON.parse(readFileSync(real, "utf8")) as { threads: Array<{ id: string }> }).threads.find((t) => t.id === id);
      const own = JSON.parse(readFileSync(path.join(userData, "history.json"), "utf8")) as { threads: unknown[] };
      if (found) writeFileSync(path.join(userData, "history.json"), JSON.stringify({ version: 1, threads: [found, ...own.threads] }));
      await start();
      await send("hover", { x: 1500, y: 900 });
      await press();
      await send("chord", { arg: "ctrl+h" });
      await sleep(400);
      await click(`.hrow[data-id="${id}"]`);
      await sleep(1300);
      const l = await send<unknown>("layout");
      console.log(JSON.stringify(l, null, 1).slice(0, 3500));
      await shot("real-thread-resumed");
      await send("evalJs", { arg: `document.querySelectorAll(".qa.collapsed .q").forEach((q) => q.click())` });
      await sleep(500);
      await shot("real-thread-expanded");
      return;
    }
    await start();
    if (process.env.APP_TEST_MATRIX) {
      await layoutChecks(LAYOUT_SCENARIOS);
      return;
    }
    const n = Number(process.env.APP_TEST_ITEMS ?? 16);
    await layoutChecks([{ items: n, long: process.env.APP_TEST_LONG !== "0", anchor: (process.env.APP_TEST_ANCHOR as "top" | "bottom") ?? "bottom", scale: Number(process.env.APP_TEST_SCALE ?? 1), shots: true }]);
    return;
  }
  if (process.env.APP_TEST_ONLY === "loop") {
    await start();
    await answerAcrossViewsChecks(Number(process.env.APP_TEST_ROUNDS ?? 50), Number(process.env.APP_TEST_LINES ?? 40));
    return;
  }
  await start();
  let l: Look;

  console.log("\nOpening");
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  l = await look();
  check("hotkey over an item opens the question box, focused", l.open && l.active === "panel" && l.inputFocused && l.ready === "1", l);
  check("the item is a token in the box", l.tokens.length === 1 && l.tokens[0]!.name === "Morbid Saw" && l.boxText?.trim() === "[Morbid Saw]", l);
  check("no header bar, no suggested questions", !/poe2c/.test(l.text) && !/Which affix/.test(l.text), l.text);
  check("quick access shows its shortcuts, and no gear screen", /History\s*Ctrl\+H/.test(l.text) && /Settings\s*Ctrl\+,/.test(l.text) && !/Gear and gems/.test(l.text) && !/Ctrl\+G/.test(l.text), l.text);
  check("panel fits on screen and fits its content", l.bounds.x >= l.workArea.x && l.bounds.y >= l.workArea.y && l.bounds.x + l.bounds.width <= l.workArea.x + l.workArea.width && l.bounds.y + l.bounds.height <= l.workArea.y + l.workArea.height && Math.abs(l.contentHeight - l.bounds.height) <= 4, l);
  check("no build prompt, and a Memory button", !/Add your build once/.test(l.text) && /Memory/.test(l.text) && /Memory\s*Ctrl\+M/.test(l.text), l.text);
  await shot("ask-item");
  check("a digit types after the token", (await send("key", { arg: "1" })) === "[Morbid Saw] 1");
  await send("fill", { arg: "" }); // clear what was typed
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  l = await look();
  check("pressing again over an item, with the cursor outside the panel, keeps it open: the game was asked once, nothing new is added", l.open && l.active === "panel" && l.tokens.length === 1, l);
  await pressClose();
  l = await look();
  check("pressing with the cursor over the panel closes it and the game gets focus back", !l.open && l.active === "game", l);
  await sleep(250);
  check("the window goes transparent after the fade", settled(await look(), false), await look());

  await send("hover", { x: 300, y: 800 });
  await press();
  l = await look();
  check("over nothing the hotkey reopens the unsent draft (the item is still a token), focused", l.open && l.active === "panel" && l.inputFocused && l.tokens.length === 1 && /Morbid/.test(l.text), l);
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
  check("it doesn't claim to be ready yet, and has no item yet", l.ready === "0" && !l.inputFocused && l.tokens.length === 0, l);
  await shot("opening-mid-animation");
  await sleep(600);
  l = await look();
  check("when the copy is done it takes focus and shows the item", l.active === "panel" && l.inputFocused && l.tokens.length === 1 && settled(l, true), l);
  await send("copyDelay", { arg: "0" });

  await overPanel();
  await send("hotkey");
  await sleep(40);
  l = await look();
  check("closing: focus is back with the game at once, the window fades out", !l.open && l.active === "game" && !l.rootOpen && l.winOpacity === 1, l);
  await shot("closing-mid-animation");
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await send("hotkey");
  await sleep(500);
  l = await look();
  check("opening again during a close works cleanly", settled(l, true) && l.active === "panel", l);
  await send("copyDelay", { arg: "70" });
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await send("hotkey");
  await sleep(115);
  await overPanel();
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
  check("the late item goes in as a token without taking focus away", l.tokens.length === 1 && l.active === "panel" && l.inputFocused, l);
  await send("clickGame");
  await sleep(300);
  await startFresh();
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await send("hotkey");
  await sleep(80);
  await send("key", { arg: "x" });
  await sleep(350);
  l = await look();
  check("a late item doesn't go in once something is typed", l.tokens.length === 0, l);
  await send("fill", { arg: "" });
  await send("slowGame", { arg: "off" });
  await send("clickGame");
  await sleep(300);

  console.log("\nQuestions and their items");
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  l = await askScripted("is this any good", "**Yes.**\n\n- Fine roll.");
  check("the model is told about the item, with its ref, its age and the question holding its ref", /<item ref="item1" name="Morbid Saw" captured="just now" also="hovered">/.test(await send<string>("prompt")) && /Question: \[item1: Morbid Saw\] is this any good$/.test(await send<string>("prompt")), await send("prompt"));
  check("the answer shows", /Yes\./.test(l.text) && !l.text.includes("**"), l);
  check("the thread says which it is", /Thread (?:\d+ of \d+ )?\u00b7 1 question/.test((await look()).text), (await look()).text.slice(0, 200));
  await send("clickGame");
  await sleep(300);
  await press();
  await newThread(); // the item was copied on this opening, so it stays in the empty box
  await send("box", { arg: "select:0" });
  await send("box", { arg: "command:delete" });
  l = await look();
  check("deleting the token drops the item", l.tokens.length === 0 && !/Morbid/.test(l.text), l);
  await askScripted("does glory matter", "**No.**");
  const prompt = await send<string>("prompt");
  check("and the model is told there is no item", !/<item ref/.test(prompt) && /No item is attached/.test(prompt), prompt);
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
  check("an answer that was read is not opened by the press: a new thread", l.open && !/how does glory work/i.test(l.text) && l.boxText === "", l);
  await send("key", { arg: "ArrowUp" });
  await sleep(400);
  check("and Up brings it back", /how does glory work/i.test((await look()).text) && /requirement/.test((await look()).text), (await look()).text.slice(0, 200));
  await send("clickGame");
  await sleep(300);

  console.log("\nUnsent text");
  await send("hover", { x: 300, y: 800 });
  await press();
  for (const key of ["o", "n"]) await send("key", { arg: key });
  await send("clickGame");
  await sleep(300);
  await clickIcon(false);
  check("text typed but not sent is still there after closing (the icon brings it back)", (await send("key", { arg: "e" })) === "one");
  await click("#qSettings");
  await send("escape");
  await sleep(300);
  await clickIcon(false);
  check("and after a look at Settings", (await send("key", { arg: "!" })) === "one!");
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  l = await look();
  check("it stays when the next press (the panel being open) is over an item: the item goes in at the caret, after the text", l.tokens.length === 1 && (await send("key", { arg: "?" })) === "one! [Morbid Saw] ?", l.boxText);
  await send("hover", { x: 300, y: 800 });
  await askScripted("is it good", "**It is good.**");
  check("sending empties the box", (await send("key", { arg: "w" })) === "w");
  await sleep(5200);
  await send("clickGame");
  await sleep(300);
  await clickIcon(false);
  l = await look();
  check("a follow-up that wasn't sent comes back with its thread and its item in the question", /It is good/.test(l.text) && /Morbid/.test(l.text) && (await send("key", { arg: "y" })) === "wy", l.text);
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
  check("Ctrl+G does nothing any more", l.inputTop !== null && !/Hover each piece/.test(l.text), l.text);
  await send("chord", { arg: "ctrl+," });
  await sleep(200);
  l = await look();
  check("Ctrl+, opens settings", /hotkey/i.test(l.text), l);
  await click("#back");
  l = await look();
  check("and Back returns to the question box", l.inputTop !== null, l);
  await send("clickGame");
  await sleep(300);
  await press();
  check("the quick row buttons work with the mouse", await click("#qHist"));
  await send("escape");
  await sleep(100);
  await send("clickGame");
  await sleep(300);

  console.log("\nHistory resumes a thread in one step");
  await send("hover", { x: 300, y: 800 });
  await press();
  await newThread();
  await askScripted("alpha question", "**Alpha answer.**");
  await newThread();
  await askScripted("beta question", "**Beta answer.**");
  await send("fill", { arg: "half typed" });
  await click("#qHist");
  const rowOf = (word: string) => send<string>("evalJs", { arg: `[...document.querySelectorAll(".hrow")].find((r) => r.textContent.includes("${word}"))?.dataset.id` });
  const alpha = await rowOf("alpha question");
  const beta = await rowOf("beta question");
  check("the list shows the threads, the first row highlighted, no intermediate view to come", !!alpha && !!beta && (await send<string>("evalJs", { arg: `document.querySelector(".hrow.on")?.dataset.id` })) === beta, { alpha, beta });
  await shot("history-list");
  await click(`.hrow[data-id="${alpha}"]`);
  l = await look();
  const boxValue = () => send<string>("box", { arg: "text" });
  check("a click on a row goes straight to the main panel with that thread resumed", /Alpha answer/.test(l.text) && /Thread (?:\d+ of \d+ )?\u00b7 1 question/.test(l.text) && !/Beta answer/.test(l.text) && (await send<number>("count", { arg: ".hrow, #cont, #histFilter" })) === 0, l.text.slice(0, 300));
  check("the cursor is in the box and the unsent text is still there", l.inputFocused && (await boxValue()) === "half typed", { focused: l.inputFocused, value: await boxValue() });
  check("the thread is scrolled to its end", !l.thread || l.thread.scrollTop + l.thread.clientHeight >= l.thread.scrollHeight - 24, l.thread);
  await shot("history-resumed");
  await send("ask", { arg: "and a follow-up" });
  await sleep(400);
  check("and it can be continued from there", /Thread (?:\d+ of \d+ )?\u00b7 2 questions/.test((await look()).text), (await look()).text.slice(0, 200));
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
  await only(GEM_HERALD_OF_BLOOD);
  await newThread(); // the gem was copied on this opening, so it stays; the questions before it go
  l = await look();
  check("a gem is a token, and not a broken item", /Herald of Blood/.test(l.text) && !/not found/i.test(l.text), l.text);
  await send("ask", { arg: "" });
  await sleep(300);
  l = await look();
  check("Enter shows the gem card: level, quality, reservation, sockets", /Skill gem/.test(l.text) && /13 level/.test(l.text) && /\+5% quality/.test(l.text) && /30 Spirit reserved/.test(l.text) && /3 support sockets/.test(l.text), l.text);
  check("with no mods or comparison, and nothing to save", !/Best upgrade/i.test(l.text) && !/Show all/.test(l.text) && !/Add to my skills/.test(l.text) && (await send<number>("count", { arg: "#addGem" })) === 0);
  await shot("gem-card");
  await askScripted("what supports for this", "**Efficiency.**");
  const gemPrompt = await send<string>("prompt");
  check("the model gets the gem's details and description", /Herald of Blood \(skill gem\)/.test(gemPrompt) && /Description: While active, Bleeding/.test(gemPrompt), gemPrompt.slice(0, 600));
  await send("clickGame");
  await sleep(300);
  await only(GEM_SUPPORT_EFFICIENCY_II);
  await send("ask", { arg: "" });
  await sleep(300);
  l = await look();
  check("a support's card has its details and nothing to add it to", /Support gem/.test(l.text) && !/Add to:/.test(l.text), l.text);
  await shot("gem-card-support");
  await send("clickGame");
  await sleep(300);

  console.log("\nEnter with an empty box");
  await only(RARE_SWORD_SIMPLE);
  await send("ask", { arg: "" });
  await sleep(300);
  l = await look();
  check("shows the item card with no upgrade for a corrupted item, and nothing about worn gear", /Morbid Saw/.test(l.text) && /corrupted: normal currency can't change its modifiers/.test(l.text) && !/best upgrade/i.test(l.text) && /DPS/.test(l.text) && !/Wearing this|Worn|Record gear/.test(l.text), l.text);
  check("with no AI involved", !/Yes\./.test(l.text));
  await shot("peek-upgrade");
  await send("clickGame");
  await sleep(300);
  await only(RARE_SWORD_ADVANCED);
  await send("ask", { arg: "" });
  await sleep(300);
  l = await look();
  check("a card with more mods shows the top ones and offers the rest, and an item that can be changed has its best upgrade", /Show all \d+ mods/.test(l.text) && /best upgrade/i.test(l.text), l.text);
  await shot("peek-top-mods");
  await click(".showall");
  l = await look();
  check("Show all expands it", /Show fewer/.test(l.text) && /Unrevealed/.test(l.text), l.text);
  await shot("peek-all-mods");
  await send("clickGame");
  await sleep(300);

  console.log("\nAnswers with components");
  await only(RARE_SWORD_SIMPLE);
  await send("reply", { arg: COMPARE_ANSWER });
  await send("ask", { arg: "is this any good" });
  await sleep(12);
  l = await look();
  check("while streaming no raw marker shows", !l.text.includes("[["), l.text);
  await sleep(500);
  l = await look();
  check("the card is drawn from engine data", /Morbid Saw/.test(l.text) && /DPS/.test(l.text) && /Show all|Rippled|Physical/.test(l.text), l.text);
  check("unknown components and refs are dropped quietly, a comparison with a gear slot among them", !l.text.includes("[[") && !/ring9|chart|This\s+Worn/.test(l.text), l.text);
  check("the verdict is plain text", /Yes: more DPS\./.test(l.text) && !l.text.includes("**"), l.text);
  const told = await send<string>("prompt");
  check("the model got the item's facts, with no comparison and no slot ids", /<item ref="item1"[\s\S]*Morbid Saw/.test(told) && !/<comparison>|Slot ids|recorded as equipped/.test(told), told.slice(0, 300));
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
  check("a medium answer fits fully: the window is as tall as its content and nothing scrolls", l.thread !== null && l.thread.scrollHeight <= l.thread.clientHeight + 2 && Math.abs(l.contentHeight - l.bounds.height) <= 5 && !l.moreHint, l);
  await shot("answer-medium");
  l = await askScripted("tell me everything about glory", `**Long.**\n\n${lines(140)}`, 1200);
  const limit = Math.round(l.workArea.height * 0.8);
  // The limit is the share of the work area or the room between the icon and the screen edge the panel grows toward, whichever is less: past it the panel would have to move.
  check("a very long answer stops at the limit, inside the work area", l.bounds.height <= limit + 2 && l.bounds.height >= limit * 0.5 && l.bounds.y >= l.workArea.y && l.bounds.y + l.bounds.height <= l.workArea.y + l.workArea.height, { h: l.bounds.height, limit, y: l.bounds.y });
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
  await press();
  await askScripted("who am I playing", "**OK.**");
  const whoPrompt = await send<string>("prompt");
  check("the character is the player, not the party member", /Character: Nadoros, level 59 Master at Arms/.test(whoPrompt) && !/Friend/.test(whoPrompt), whoPrompt.slice(0, 500));
  check("and the model is told nothing about gear or skills", !/gear|skills the player|equipped/i.test(whoPrompt.replace(/Question:.*/s, "")), whoPrompt.slice(0, 500));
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
  const thread = saved.threads.find((t) => t.turns.some((x) => x.a.includes("[[item:hovered")));
  const comps = thread?.turns.find((x) => x.a.includes("[[item:hovered"))?.components;
  check("the saved turn carries its component data, small", !!comps && Object.keys(comps).join() === "item:hovered" && JSON.stringify(comps).length < 5000, comps && Object.keys(comps));
  await click(`.hrow[data-id="${thread?.id}"]`);
  l = await look();
  check("an old answer still draws its components after a restart", /Morbid Saw/.test(l.text) && /DPS/.test(l.text) && !l.text.includes("[["), l.text.slice(0, 300));
  await shot("answer-from-history");

  console.log("\nThe release before memory (profile schema 5 with a typed build), then three starts");
  const profileFile = path.join(userData, "profile.json");
  const v5File = path.join(userData, "profile.v5.json");
  const memoryFile = path.join(userData, "memory.json");
  const v5Text = JSON.stringify({
    schemaVersion: 5,
    build: "Armour/evasion Duelist, physical melee",
    character: { name: "Nadoros", className: "Master at Arms", level: 59 },
    parked: { Alice: { character: { name: "Alice", className: "Witch", level: 20 }, build: "Minions" } },
    others: [],
  });
  await stop();
  rmSync(v5File, { force: true });
  rmSync(memoryFile, { force: true });
  writeFileSync(profileFile, v5Text);
  const profileDate = new Date(Math.floor((Date.now() - 5 * 86_400_000) / 1000) * 1000);
  utimesSync(profileFile, profileDate, profileDate);
  // An interrupted first start: a half-written temp file is all there is of memory.
  writeFileSync(`${memoryFile}.tmp`, '{"version": 1, "compan');
  await start();
  await send("hover", { x: 300, y: 800 });
  await press();
  await askScripted("what is my build", "**OK.**");
  const oldPrompt = await send<string>("prompt");
  const memory1 = JSON.parse(readFileSync(memoryFile, "utf8")) as { characters: Record<string, { entries: Record<string, { value: string; learnedAt: number; source: string }> }> };
  check("the typed build moved into memory, dated by the profile file, once", memory1.characters.Nadoros?.entries["build:archetype"]?.value === "Armour/evasion Duelist, physical melee" && Math.abs(memory1.characters.Nadoros.entries["build:archetype"].learnedAt - profileDate.getTime()) < 5 && memory1.characters.Alice?.entries["build:archetype"]?.value === "Minions", memory1);
  check("the old profile is kept as it was, in profile.v5.json", existsSync(v5File) && readFileSync(v5File, "utf8") === v5Text);
  check("the model gets the build from memory with its date, the character, and no 'Build:' line", /Archetype: Armour\/evasion Duelist, physical melee \(told 5 days ago/.test(oldPrompt) && /Character: Nadoros/.test(oldPrompt) && !/\nBuild: /.test(oldPrompt), oldPrompt.slice(0, 600));
  const startLook = await look();
  check("no build input and no 'Add your build' prompt; the Memory button is there with the character's name", !/Add your build once|Save as my build/.test(startLook.text) && /Memory\s*Nadoros/.test(startLook.text), startLook.text);
  await click("#qSettings");
  check("Settings has no build field, and no gear and gems", !/Your build/i.test((await look()).text) && !/Gear and gems/i.test((await look()).text), (await look()).text.slice(0, 300));
  await shot("settings-no-build");
  await send("escape");
  // A level-up line makes the app rewrite the profile (schema 6, no build).
  const lvl = new Date();
  const levelLine = `${lvl.getFullYear()}/${String(lvl.getMonth() + 1).padStart(2, "0")}/${String(lvl.getDate()).padStart(2, "0")} ${String(lvl.getHours()).padStart(2, "0")}:${String(lvl.getMinutes()).padStart(2, "0")}:${String(lvl.getSeconds()).padStart(2, "0")} 1 abc [INFO Client 1] : Nadoros (Master at Arms) is now level 60\n`;
  appendFileSync(env.POE2_CLIENT_LOG!, levelLine);
  await send("hover", { x: 300, y: 800 });
  await press();
  await sleep(400);
  await stop();
  const migrated = JSON.parse(readFileSync(profileFile, "utf8")) as Record<string, unknown> & { parked: Record<string, Record<string, unknown>> };
  check("the profile is rewritten as schema 6 without the build line, keeping the character and the parked one", migrated.schemaVersion === 6 && !("build" in migrated) && !("build" in migrated.parked.Alice!) && migrated.parked.Alice?.character !== undefined, migrated);
  check("profile.v5.json is still the file as it was", readFileSync(v5File, "utf8") === v5Text);
  // Starts two and three: the build is not moved in again, even if a build line comes back.
  const memoryText1 = readFileSync(memoryFile, "utf8");
  writeFileSync(profileFile, JSON.stringify({ ...migrated, schemaVersion: 5, build: "Something else" }));
  await start();
  await stop();
  await start();
  await stop();
  const memory2 = JSON.parse(readFileSync(memoryFile, "utf8")) as typeof memory1;
  check("further starts leave memory alone: the build is not imported twice", memory2.characters.Nadoros?.entries["build:archetype"]?.value === "Armour/evasion Duelist, physical melee" && readFileSync(memoryFile, "utf8") === memoryText1, memory2);
  writeFileSync(profileFile, serialize(createProfile("Nadoros", "Master at Arms", 59)));
  await start();

  console.log("\nMemory");
  const memFile = (): { characters: Record<string, { entries: Record<string, { value: string; source: string; quote?: string }> }>; companion: Record<string, unknown> } => JSON.parse(readFileSync(path.join(userData, "memory.json"), "utf8"));
  const memLine = async (): Promise<string> => send<string>("evalJs", { arg: `[...document.querySelectorAll(".memline")].map((e) => e.textContent).join(" | ")` });
  await startFresh();
  // "This is my current helmet" with an item: the app saves it from the player's words, before the model answers.
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await send("box", { arg: "type:this is my current helmet" });
  await askScripted("", "**Nice helmet.**\n\nI've saved it to memory.");
  await sleep(300);
  let l2: Look;
  const helmet = memFile().characters.Nadoros?.entries["equipment:helmet"];
  check("'this is my current helmet' with an item saves it, shown, with the app's copy of the item and the player's words", !!helmet && helmet.source === "shown" && /Doom Crown/.test(helmet.value) && /this is my current helmet/.test(helmet.quote ?? ""), helmet);
  check("the line under the answer says what the app saved, with Undo", (await memLine()) === "Remembered: helmet \u00b7 Undo", await memLine());
  check("the model was told what was saved", /<memory_saved>\nSaved: helmet\./.test(await send<string>("prompt")), (await send<string>("prompt")).slice(0, 400));
  await shot("memory-line");
  await click("[data-memundo]");
  await sleep(300);
  check("Undo puts it back as it was, and the line says so", !memFile().characters.Nadoros?.entries["equipment:helmet"] && (await memLine()) === "Undone", await memLine());

  // A question about the hovered drop never saves; a claim of saving that isn't backed is taken out.
  await newThread();
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await send("box", { arg: "type:is this good?" });
  await askScripted("", "**Good.**\n\nI've saved it to memory.\n\nStrong life.");
  l2 = await look();
  check("'is this good?' saves nothing", !memFile().characters.Nadoros?.entries["equipment:helmet"]);
  check("a claim to have saved, with nothing saved, is taken out of the answer and the line says so", !/saved it/.test(l2.text) && /Strong life/.test(l2.text) && /Nothing was saved/.test(await memLine()), l2.text);

  // The model's remember call: a build fact told while asking.
  await newThread();
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("box", { arg: "type:I'm a bleed Duelist, how does bleeding work?" });
  const rem = JSON.stringify({ entries: [{ section: "build", key: "playstyle", value: "bleed", quote: "I'm a bleed Duelist" }] });
  await askScripted("", `@remember ${rem}\n**Bleed ignores armour.**`);
  await sleep(300);
  check("a fact told in passing is saved by the model's call, with the player's quote", memFile().characters.Nadoros?.entries["build:playstyle"]?.value === "bleed" && /bleed Duelist/.test(memFile().characters.Nadoros!.entries["build:playstyle"]!.quote ?? ""), memFile().characters.Nadoros?.entries);
  check("its line reads from what was saved", (await memLine()) === "Remembered: 1 build detail \u00b7 Undo", await memLine());
  // A quote that isn't the player's is refused.
  await send("box", { arg: "type:what is armour?" });
  const bad = JSON.stringify({ entries: [{ section: "build", key: "mainSkill", value: "Spark", quote: "the wiki says I play Spark" }] });
  await askScripted("", `@remember ${bad}\n**Mitigation.**\n\nGot it, I'll remember that.`);
  check("a quote that isn't the player's own words saves nothing", !memFile().characters.Nadoros?.entries["build:mainSkill"] && !/I'll remember/.test((await look()).text), (await look()).text);

  // Forgetting on request, and the line staying in history without a working Undo.
  await newThread();
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await send("box", { arg: "type:this is my helmet" });
  await askScripted("", "**Noted.**");
  await send("box", { arg: "type:forget my helmet" });
  await askScripted("", `@forget ${JSON.stringify({ scope: "character", section: "equipment", slot: "helmet", quote: "forget my helmet" })}\n**Done.**`);
  check("'forget my helmet' forgets it, and the line says Forgot with Undo", !memFile().characters.Nadoros?.entries["equipment:helmet"] && /^Forgot: helmet \u00b7 Undo$/.test(await memLine().then((t) => t.split(" | ").pop()!)), await memLine());
  await send("chord", { arg: "ctrl+h" });
  await sleep(300);
  await click(".hrow");
  await sleep(300);
  check("a resumed thread keeps the lines, and no Undo works any more", /Remembered: helmet/.test(await memLine()) && (await send<number>("count", { arg: "[data-memundo]" })) === 0, await memLine());

  console.log("\nThe Memory screen");
  await newThread();
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await send("box", { arg: "type:this is my helmet" });
  await askScripted("", "**Noted.**");
  await send("chord", { arg: "ctrl+m" });
  await sleep(300);
  l2 = await look();
  check("Ctrl+M opens it: who is played, the sections with entries and their ages", /Memory/.test(l2.text) && /Playing: Nadoros/.test(l2.text) && /Equipment/i.test(l2.text) && /Helmet/.test(l2.text) && /Doom Crown/.test(l2.text) && /shown just now/.test(l2.text) && /Build/i.test(l2.text) && /Archetype/.test(l2.text), l2.text);
  await shot("memory-screen");
  await send("chord", { arg: "ArrowDown" });
  check("arrow keys move between its controls", (await send<string | null>("evalJs", { arg: `document.activeElement.dataset.k ?? null` })) !== null);
  await click('[data-tab="companion"]');
  check("the companion tab explains how to fill it, in a sentence", /Say how you play/.test((await look()).text), (await look()).text);
  await click('[data-tab="character"]');
  await click('[data-forget="entry"][data-id="equipment:helmet"]');
  await sleep(200);
  check("Forget on an entry removes just that entry", !memFile().characters.Nadoros?.entries["equipment:helmet"] && !!memFile().characters.Nadoros?.entries["build:archetype"], Object.keys(memFile().characters.Nadoros?.entries ?? {}));
  await click('[data-forget="section"][data-section="build"]');
  await sleep(200);
  check("Forget section removes the section", !Object.keys(memFile().characters.Nadoros?.entries ?? {}).some((k) => k.startsWith("build:")), Object.keys(memFile().characters.Nadoros?.entries ?? {}));
  await click('[data-wipe="all"]');
  check("a wipe asks once, inline, and nothing is gone yet", /Forget all memory\?/.test((await look()).text) && !!memFile().characters.Alice, (await look()).text);
  await shot("memory-confirm");
  await send("escape");
  check("Esc cancels the question and stays on the screen", !/Forget all memory\?/.test((await look()).text) && /Playing/.test((await look()).text));
  await click('[data-wipe="all"]');
  await click("#mwipeyes");
  await sleep(300);
  l2 = await look();
  check("confirmed, everything is gone, and the empty screen says how to fill it", Object.values(memFile().characters).every((c) => Object.keys(c.entries).length === 0) && !memFile().characters.Alice && /Hover your gear, press the hotkey on each piece, and send 'this is my gear'/.test(l2.text), l2.text);
  await shot("memory-empty");
  // Choosing who is played: a new name, which holds, and saves go to it.
  await click("#mchange");
  await send("evalJs", { arg: `(() => { const i = document.getElementById("mnew"); i.value = "Zed"; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); return true; })()` });
  await sleep(300);
  check("choosing a name: 'Playing: Zed'", /Playing: Zed/.test((await look()).text), (await look()).text);
  await send("escape");
  await sleep(200);
  check("the Memory button shows the character's name, quietly", /Memory\s*Zed/.test((await look()).text), (await look()).text);
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await send("box", { arg: "type:this is my helmet" });
  await askScripted("", "**Noted.**");
  await sleep(300);
  check("what is said is saved to the chosen character", !!memFile().characters.Zed?.entries["equipment:helmet"] && !memFile().characters.Nadoros?.entries["equipment:helmet"], Object.keys(memFile().characters));
  // A recent remembered helmet is the baseline of a Market card when none is attached.
  await newThread();
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("box", { arg: "type:I need a new helmet" });
  await askScripted("", `@market ${JSON.stringify({ slot: "helmet", stats: ["maximum life", "fire resistance"] })}\n**Look for these.**\n\n[[market:m1]]`, 600);
  check("the Market card compares with the remembered helmet and says how old it is", /your helmet, shown/.test((await look()).text), (await look()).text.slice(0, 500));
  await shot("market-remembered-baseline");
  // The remembered helmet has a ref a compare card can use, named by its label.
  await newThread();
  await send("hover", { x: 300, y: 300, arg: RARE_VEST });
  await press();
  await send("box", { arg: "type:is this better than my helmet?" });
  await askScripted("", "**Different.**\n\n[[compare:item1,memory:helmet]]", 600);
  check("a compare card can use the remembered helmet by its ref, shown as 'your helmet, shown ...'", /your helmet, shown/.test((await look()).text) && !/memory:helmet/.test((await look()).text), (await look()).text.slice(0, 500));
  // "this is my gear, what should I upgrade first?": the claim is its own clause, so both pieces are saved.
  await newThread();
  await send("hover", { x: 300, y: 300, arg: UNIQUE_BOOTS });
  await press();
  await send("hover", { x: 300, y: 300, arg: MAGIC_RING });
  await press();
  await send("box", { arg: "type:this is my gear, what should I upgrade first?" });
  check("with a name on the Memory button showing, the quick row is one line", (await quickOneLine()) && /Memory\s*Zed/.test((await look()).text), await quickTitles());
  await shot("quick-row-one-line");
  await askScripted("", "**Boots first.**");
  await sleep(300);
  check("a claim followed by a question still saves the items", !!memFile().characters.Zed?.entries["equipment:boots"] && !!memFile().characters.Zed?.entries["equipment:ring1"] && /Remembered: boots, ring 1|Remembered: ring 1, boots/i.test(await memLine()), [Object.keys(memFile().characters.Zed?.entries ?? {}), await memLine()]);
  // A level-up of a character that is the player's ends the manual choice.
  await send("advance", { arg: "4320" });
  await newThread();
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("box", { arg: "type:I need a new helmet" });
  await askScripted("", `@market ${JSON.stringify({ slot: "helmet", stats: ["maximum life"] })}\n**Look for these.**\n\n[[market:m1]]`, 600);
  check("three days later the helmet is no baseline any more", !/your helmet, shown/.test((await look()).text), (await look()).text.slice(0, 300));
  // The screen is the app's own: opening it asks the model nothing.
  await send("chord", { arg: "ctrl+m" });
  await sleep(300);
  check("the Memory screen opens on the playing character", /Playing: Zed/.test((await look()).text), (await look()).text);
  await send("escape");

  console.log("\nA memory file from a newer version");
  await stop();
  const newer = JSON.stringify({ version: 99, companion: {}, characters: {}, unassigned: {}, future: true });
  writeFileSync(path.join(userData, "memory.json"), newer);
  await start();
  await send("hover", { x: 300, y: 300, arg: RARE_HELM });
  await press();
  await send("box", { arg: "type:this is my helmet" });
  await askScripted("", "**Noted.**");
  await send("chord", { arg: "ctrl+m" });
  await sleep(300);
  check("it is left exactly as it is, nothing is saved, and the screen says memory is off", readFileSync(path.join(userData, "memory.json"), "utf8") === newer && /Memory is off/.test((await look()).text) && (await memLine()) === "", (await look()).text.slice(0, 300));
  await shot("memory-off");
  await stop();
  rmSync(path.join(userData, "memory.json"), { force: true });
  await start();

  console.log("\nItem filter");
  // The game's settings folder is a throwaway copy of a fixture (decision 0033). The app reads it and never changes it.
  const gameDir = mkdtempSync(path.join(os.tmpdir(), "poe2c-test-game-"));
  writeFixtureFolder(gameDir, FIXTURE_FOLDERS.online!);
  const folderState = (): string => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [`${path.join(dir, e.name)}:${readFileSync(path.join(dir, e.name), "utf8").length}`]));
    return walk(gameDir).sort().join("|");
  };
  const folderBefore = folderState();
  await send("gameFolder", { arg: gameDir });
  await newThread();
  await send("hover", { x: 300, y: 300, arg: NORMAL_IRON_RING });
  await press();
  await send("box", { arg: "type:why did my filter hide this?" });
  await askScripted("", `@filter ${JSON.stringify({ item: "item1", area_level: 70 })}\n**Your filter hides it.**\n\n- The **Hiding Rules** block hides normal rings from area level 65.`, 600);
  const hidden = (await send<string | null>("filterFacts")) ?? "";
  check("the filter tool says which block hides the ring", /HIDES it/.test(hidden) && /Hiding Rules/.test(hidden) && /lowjewellery/.test(hidden), hidden.slice(0, 400));
  check("the answer card shows the verdict", /Your filter hides it/.test((await look()).text), (await look()).text.slice(0, 300));
  await shot("item-filter-hidden");
  // No area level known: it says so rather than guessing.
  await newThread();
  await send("hover", { x: 300, y: 300, arg: NORMAL_IRON_RING });
  await press();
  await send("box", { arg: "type:will my filter show this?" });
  await askScripted("", `@filter ${JSON.stringify({ item: "item1" })}\n**It depends on the area level.**\n\n- Hidden from area level 65, shown below.`, 600);
  const open = (await send<string | null>("filterFacts")) ?? "";
  check("without an area level the tool can't tell, and says what it depends on", /CAN'T TELL/.test(open) && /AreaLevel >= 65/.test(open), open.slice(0, 400));
  // Which filter, with no item.
  await newThread();
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("box", { arg: "type:which filter am I on?" });
  await askScripted("", `@filter ${JSON.stringify({})}\n**Fixture-2semistr-PoE2, Semi-Strict.**\n\n- Version 9.9.1.test.`, 600);
  const which = (await send<string | null>("filterFacts")) ?? "";
  check("the filter tool names the filter, its strictness and its update", /Fixture-2semistr-PoE2/.test(which) && /Semi-Strict/.test(which) && /2026-12-01/.test(which) && /loaded it successfully/.test(which), which);
  await shot("item-filter-active");
  // A currency item the filter shows.
  await newThread();
  await send("hover", { x: 300, y: 300, arg: DIVINE_ORB });
  await press();
  await send("box", { arg: "type:is this shown?" });
  await askScripted("", `@filter ${JSON.stringify({ item: "item1" })}\n**Shown.**`, 600);
  check("a Divine Orb is shown by the currency block", /SHOWS it/.test(((await send<string | null>("filterFacts")) ?? "")), await send("filterFacts"));
  // No folder at all, as on a PC where the game never ran.
  await send("gameFolder", { arg: "" });
  await newThread();
  await send("hover", { x: 300, y: 800 });
  await press();
  await send("box", { arg: "type:which filter am I on?" });
  await askScripted("", `@filter ${JSON.stringify({})}\n**I can't find your filter.**`, 600);
  check("with no settings folder the tool says so", /no-folder/.test(((await send<string | null>("filterFacts")) ?? "")), await send("filterFacts"));
  check("the game's folder is exactly as it was: the app only reads it", folderState() === folderBefore, folderState());
  rmSync(gameDir, { recursive: true, force: true });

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
  await rankChecks();
  await reportChecks();
  await leftOffChecks();
  await itemsChecks();
  await answerAcrossViewsChecks(8);
  await stillWorkingChecks();
  await panelFlowChecks();
  await draftChecks();
  await priceRequestChecks();
  await documentChecks();
  await documentScaleChecks(1.25);
  await documentScaleChecks(1.5);
  await voiceChecks();

  // Back to the state the icon checks expect: a fresh app with the panel open on the gear view.
  await stop();
  await start();
  await press();
  await click("#qSettings");

  await iconChecks({ send, sleep, check, look, press, click, out, restart: async (args: string[] = []) => { await stop(); extraArgs = args; await start(); } });
  // After the icon's checks: these drag the icon to the top and the bottom of the screen, which is where it then stays.
  await steadyChecks(1.25);
  await steadyChecks(1.5);
  await steadyChecks(1);
  await panelMouseChecks();
  await layoutChecks(LAYOUT_SCENARIOS);
  await sweepChecks();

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

interface SideLook { open: boolean; doc: string; side: "left" | "right"; intended: Rect4; opacity: number; size: [number, number]; at: [number, number] }
interface Rect4 { x: number; y: number; width: number; height: number }

/** Documents (decision 0031): a chip in the thread, the table in a panel of its own beside the main panel. */
async function documentChecks(): Promise<void> {
  console.log("\nDocuments");
  const saved = () => (JSON.parse(readFileSync(path.join(userData, "history.json"), "utf8")) as { threads: { id: string; docs?: { id: string; title: string; rows: { id: string; cells: unknown[] }[] }[]; turns: { q: string; a: string; components?: Record<string, unknown> }[] }[] }).threads;
  const js = <T = unknown>(code: string) => send<T>("evalJs", { arg: code });
  const sjs = <T = unknown>(code: string) => send<T>("sideEval", { arg: code });
  const count = (sel: string) => send<number>("count", { arg: sel });
  const scount = (sel: string) => sjs<number>(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const sclick = (sel: string) => send<boolean>("sideClick", { arg: sel }).then(async (r) => (await sleep(250), r));
  const sideLook = async () => (await send<{ side: SideLook }>("look")).side;
  const ticked = () => sjs<number>(`document.querySelectorAll('.doc input[type=checkbox]:checked').length`);
  const rows = () => scount(".doc tbody tr:not(.grp)");
  const chip = () => js<string>(`document.querySelector('.docchip')?.textContent ?? ''`);
  const panelOf = async () => (await look()).bounds;
  /** The side window is docked beside the panel: touching its edge (the gap), the same top, and on the side it says. */
  const docked = (s: SideLook, p: Rect4): boolean => (s.side === "right" ? Math.abs(s.at[0] - (p.x + p.width)) <= 14 : Math.abs(s.at[0] + s.size[0] - p.x) <= 14 || s.at[0] + s.size[0] <= p.x) && Math.abs(s.at[1] - p.y) <= 2;
  const KNIGHT = `@doc {"action":"create","title":"Normal body armour","fill":{"source":"bases","item_class":"Body Armour","first":["Strength","Strength/Dexterity"]}}\n**Every normal body armour base, Strength first.**\n\nTick the ones you have looked at.`;
  let l: Look;

  await send("replyClear");
  await send("sideArea", {});
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await newThread();

  // --- the thread shows a chip, the table is beside the panel ---
  l = await askScripted("what are all the individual different normal body armour bases? I need a nice looking piece of knight armour", KNIGHT, 1100);
  let side = await sideLook();
  check("the thread shows a chip, not the table: title, progress and Open", (await count(".docchip")) === 1 && (await count(".doc-table")) === 0 && /Normal body armour0 of 152 doneOpen/.test(await chip()) && !l.text.includes("[["), { chip: await chip(), text: l.text.slice(0, 200) });
  check("the document opened beside the panel by itself, when the answer made it", side.open && side.opacity === 1 && side.doc === "d1", side);
  check("docked on a side of the panel, with its top edge, at its intended size", docked(side, l.bounds) && side.size[0] === side.intended.width && Math.abs(side.size[1] - side.intended.height) <= 2, { side, panel: l.bounds });
  check("the player's focus stayed where it was: the main panel", l.active === "panel", l.active);
  const total = await rows();
  check("it holds every base the data has, not a cut list", total > 140, total);
  const shape = await sjs<{ sideways: boolean; groups: string[]; headers: string[]; first: string[] }>(`(() => { const sc = document.querySelector('.doc-scroll'); return { sideways: sc.scrollWidth > sc.clientWidth + 1, groups: [...document.querySelectorAll('.doc tr.grp td')].map((x) => x.textContent), headers: [...document.querySelectorAll('.doc thead th')].filter((h) => getComputedStyle(h).display !== 'none').map((h) => h.textContent), first: [...document.querySelectorAll('.doc tbody tr:not(.grp)')].slice(0, 2).map((x) => x.children[1].textContent) }; })()`);
  check("the list fits the panel without scrolling sideways, with every column but the group's", !shape.sideways && ["Done", "Name", "Lv", "Arm", "Eva", "ES"].every((h) => shape.headers.includes(h)), shape);
  check("rows are under group headers, Strength first, by level", shape.groups.length >= 6 && /^Strength \d+$/.test(shape.groups[0]!) && /^Strength\/Dexterity \d+$/.test(shape.groups[1]!) && shape.first.join() === "Rusted Cuirass,Fur Plate", shape);
  check("it has a checkbox and a Copy button on every row", (await scount(".doc tbody input[type=checkbox]")) === total && (await scount(".doc tbody .mcopy")) === total);
  const sticky = await sjs<{ pos: string; clientHeight: number; scrollHeight: number; head: number; copyIn: boolean }>(`(() => { const sc = document.querySelector('.doc-scroll'); const th = sc.querySelector('th'); const b = document.querySelector('.doc tbody .mcopy').getBoundingClientRect(); sc.scrollTop = 1500; return { pos: getComputedStyle(th).position, clientHeight: sc.clientHeight, scrollHeight: sc.scrollHeight, head: Math.round(th.getBoundingClientRect().top - sc.getBoundingClientRect().top), copyIn: b.right <= sc.getBoundingClientRect().right + 1 }; })()`);
  check("a long list scrolls inside the panel with its header kept in view, and Copy in reach", sticky.pos === "sticky" && sticky.scrollHeight > sticky.clientHeight * 2 && Math.abs(sticky.head) <= 1 && sticky.copyIn, sticky);
  await sjs(`document.querySelector('.doc-scroll').scrollTop = 0`);
  check("its height is the panel's cap or less", side.size[1] <= l.workArea.height * 0.8 + 2, { side, workArea: l.workArea });
  await sleep(300);
  await send("sideScreenshot", { arg: path.join(out, `${String(++shots).padStart(2, "0")}-document-side-panel.png`) });
  await shot("document-chip-in-thread");

  // --- Copy and ticks work in the side panel ---
  check("nothing was copied by showing it", (await send<string | undefined>("copiedText")) === undefined);
  await sclick(".doc tbody tr:nth-child(3) .mcopy");
  check("Copy puts that row's base name on the clipboard", (await send<string>("copiedText")) === "Fur Plate", await send("copiedText"));
  const promptBefore = await send<string>("prompt");
  await sclick(".doc tbody tr:nth-child(2) input[type=checkbox]");
  await sclick(".doc tbody tr:nth-child(5) input[type=checkbox]");
  await sleep(300);
  check("two ticks show in the panel and in the thread's chip, which says 2 of the rows done", (await ticked()) === 2 && /2 of \d+ done/.test(await chip()), { t: await ticked(), chip: await chip() });
  const onDisk = saved().find((t) => t.docs?.some((d) => d.title === "Normal body armour"));
  check("they are saved in the thread's file at once, the model not asked", !!onDisk && onDisk.docs![0]!.rows.filter((r) => r.cells[0] === true).length === 2 && (await send<string>("prompt")) === promptBefore);
  l = await look();
  check("clicking into the side panel gave it the focus, and the panel stayed open", l.active === "side" && settled(l, true), l);

  // --- the filter: focus goes to the side panel and comes back ---
  await send("sideEval", { arg: `document.querySelector('.doc-filter').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))` });
  await sleep(200);
  check("a click into the filter gives the side panel keyboard focus", (await look()).active === "side");
  await sjs(`(() => { const f = document.querySelector('.doc-filter'); f.value = 'full plate'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const shown = await sjs<{ rows: number; heads: number }>(`({ rows: [...document.querySelectorAll('.doc tbody tr:not(.grp)')].filter((r) => !r.hidden).length, heads: [...document.querySelectorAll('.doc tr.grp')].filter((r) => !r.hidden).length })`);
  check("typing narrows the list, and hides group headers with nothing under them", shown.rows >= 1 && shown.rows < 5 && shown.heads >= 1 && shown.heads <= shown.rows, shown);
  await sjs(`document.querySelector('.doc-filter').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(250);
  l = await look();
  check("Esc in the filter clears it and hands focus back to the main panel's question box", l.active === "panel" && l.inputFocused && (await sjs<number>(`[...document.querySelectorAll('.doc tbody tr:not(.grp)')].filter((r) => r.hidden).length`)) === 0 && settled(l, true), l);

  // --- the cursor moving between the two windows ---
  await send("hover", { x: 1200, y: 900 });
  await send("watchPanel");
  await send("unfocus");
  side = await sideLook();
  const p = await panelOf();
  await send("hover", { x: p.x + 200, y: p.y + 100 });
  await sleep(350);
  await send("hover", { x: side.intended.x + side.intended.width - 20, y: side.intended.y + 100 });
  await sleep(500);
  l = await look();
  check("with the panel unfocused, the cursor going from it to the far end of the side panel doesn't close anything: one area", settled(l, true) && (await sideLook()).open, { cursor: "side", l });
  await send("hover", { x: side.intended.x + (side.side === "right" ? 1700 : -1700), y: 900 });
  await sleep(600);
  check("and the cursor going far from both closes both", settled(await look(), false) && !(await sideLook()).open, await look());
  await sleep(250);
  check("the side panel is invisible and click-through once closed", (await sideLook()).opacity === 0);

  // --- it comes back only if it was open when the panel hid ---
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await clickIcon(false);
  await sleep(400);
  l = await look();
  check("opened again on the same thread, the side panel is back, as it was open when the panel hid", l.open && /Normal body armour/.test(l.text) && (await sideLook()).open && (await sideLook()).doc === "d1", { open: l.open, side: await sideLook() });
  await sjs(`document.getElementById('close').click()`);
  await sleep(300);
  check("× closes it, and the panel stays", !(await sideLook()).open && (await look()).open);
  await send("clickGame");
  await sleep(300);
  await clickIcon(false);
  await sleep(400);
  check("closed by ×, it stays closed when the panel opens again", (await look()).open && !(await sideLook()).open, await sideLook());
  await click(".docchip");
  await sleep(300);
  l = await look();
  check("a click on the chip opens it, with the panel keeping focus", (await sideLook()).open && l.active === "panel", { s: await sideLook(), a: l.active });
  await send("escape");
  await sleep(400);
  check("Esc closes the panel and the side panel with it", settled(await look(), false) && !(await sideLook()).open);

  // --- a follow-up updates the same document and shows it ---
  await clickIcon(false);
  await sleep(400);
  await askScripted("remove the ones I ticked", `@doc {"action":"update","doc":"d1","remove_checked":true}\n**Removed the two you ticked.**\n\n[[doc:d1]]`, 800);
  check("an update changes the same document and opens it: two rows fewer", (await sideLook()).open && (await rows()) === total - 2 && (await count(".docchip")) === 2 && /Normal body armour/.test(await chip()), { rows: await rows(), chips: await count(".docchip") });
  const state = await send<string>("prompt");
  check("the follow-up carried the ticked state to the model", /^<documents>\nd1 "Normal body armour" \(list, \d+ rows, 2 ticked/.test(state) && /r1 \[x\] Rusted Cuirass/.test(state) && /r4 \[x\] Raider Plate/.test(state), state.slice(0, 400));

  // --- two documents: tabs ---
  await askScripted("also do helmets, same thing", `@doc {"action":"create","title":"Normal helmets","fill":{"source":"bases","item_class":"Helmet","first":["Strength","Strength/Dexterity"]}}\n**Every normal helmet base, Strength first.**`, 1000);
  const two = await sjs<{ tabs: string[]; on: string; first: string; sideways: boolean; title: string }>(`({ tabs: [...document.querySelectorAll('.tab')].map((t) => t.textContent), on: document.querySelector('.tab.on')?.textContent ?? '', first: document.querySelector('tr.grp td')?.textContent ?? '', sideways: document.querySelector('.doc-scroll').scrollWidth > document.querySelector('.doc-scroll').clientWidth + 1, title: document.querySelector('.doc-title').textContent })`);
  check("a second document gets tabs, shows the new one, grouped the same way, and the first is kept", two.tabs.join() === "Normal body armour,Normal helmets" && two.on === "Normal helmets" && /^Strength \d+$/.test(two.first) && !two.sideways && (await count(".docchip")) === 3, two);
  await shot("document-two-documents");
  await send("sideScreenshot", { arg: path.join(out, `${String(++shots).padStart(2, "0")}-document-side-tabs.png`) });
  await click(".qa:nth-child(2) .docchip");
  await sleep(300);
  check("the chip you click selects its document", (await sjs<string>(`document.querySelector('.tab.on').textContent`)) === "Normal body armour", await sjs(`document.querySelector('.tab.on').textContent`));
  await sclick(".tab:nth-child(2)");
  check("a tab switches the document", (await sjs<string>(`document.querySelector('.doc-title').textContent`)) === "Normal helmets");
  await click("#threadDocs");
  await sleep(250);
  check("the thread bar's documents button opens them", (await sideLook()).open && /2 documents/.test((await look()).text));

  // --- another thread: the side panel follows ---
  await newThread();
  check("a new thread has no documents: the side panel closes", !(await sideLook()).open);
  await askScripted("an ordinary question", "**Ordinary.**", 400);
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await click("#qHist");
  check("History marks the threads that have documents, with an icon and the title or a count", (await count(".hrow .hdoc")) === 1 && (await count(".hrow .hdoc svg")) === 1, (await look()).text.slice(0, 300));
  await shot("document-history-indicator");
  await click("#histDocs");
  check("and can show only those", (await count(".hrow")) === 1);
  await click(".hrow");
  await sleep(500);
  check("picking the thread brings its chips back; the side panel isn't opened by it", (await count(".docchip")) === 3 && !(await sideLook()).open);
  await click(".docchip");
  await sleep(300);
  check("a chip opens it from History's thread", (await sideLook()).open && (await rows()) > 0);

  // --- restart, Up and Down ---
  await sclick(".doc tbody tr:nth-child(2) input[type=checkbox]");
  await sleep(300);
  await stop();
  await start();
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await click("#qHist");
  await click("#histDocs");
  await click(".hrow");
  await sleep(500);
  check("after a restart the thread's chips show the saved progress", (await count(".docchip")) === 3, await chip());
  await click(".docchip");
  await sleep(300);
  check("after a restart a document opens and can be ticked, and it is saved", (await sideLook()).open && (await ticked()) >= 1, await sideLook());
  const t0 = await ticked();
  await sclick(".doc tbody tr:nth-child(4) input[type=checkbox]");
  await sleep(300);
  check("the tick is kept", (await ticked()) === t0 + 1);
  await newThread();
  await send("realKey", { arg: "ArrowUp" });
  await sleep(500);
  await send("realKey", { arg: "ArrowUp" });
  await sleep(500);
  check("stepping back with Up shows the thread with documents, its side panel closed", (await count(".docchip")) === 3 && !(await sideLook()).open, { chips: await count(".docchip") });
  await click(".docchip");
  await sleep(300);
  await send("realKey", { arg: "ArrowDown" });
  await sleep(500);
  check("stepping to a thread with no documents closes the side panel", !(await sideLook()).open, await sideLook());

  // --- a flip near the screen's edge, and an old history file ---
  await send("realKey", { arg: "ArrowUp" });
  await sleep(500);
  await click(".docchip");
  await sleep(300);
  side = await sideLook();
  const panelNow = await panelOf();
  const edge = { x: -1000, y: 0, width: 1000 + panelNow.x + panelNow.width + 220, height: 1000 };
  await send("sideArea", { arg: JSON.stringify(edge) });
  await sleep(300);
  const flipped = await sideLook();
  check("with no room on its side of the panel it flips to the other side, beyond the icon", flipped.side !== side.side && flipped.intended.x + flipped.intended.width <= edge.x + edge.width && flipped.intended.x >= edge.x, { before: side, after: flipped, edge });
  await shot("document-flipped-side");
  await send("sideScreenshot", { arg: path.join(out, `${String(++shots).padStart(2, "0")}-document-side-flipped.png`) });
  await send("sideArea", {});
  await sleep(300);
  check("and goes back when there is room", (await sideLook()).side === side.side);
  const old = saved().find((t) => !t.docs);
  check("a thread saved before documents has none, and shows no chip", !!old);

  // --- a sheet ---
  await newThread();
  await askScripted(
    "put it in a sheet with a total",
    `@doc {"action":"create","title":"Shopping","kind":"sheet","columns":["Item",{"name":"Qty","type":"number"},{"name":"Price","type":"number"},{"name":"Cost","formula":"=Qty*Price","footer":"=SUM(Cost)"},{"name":"Oops","formula":"=Qty/0"}],"rows":[{"Item":"Exalted Orb","Qty":4,"Price":3},{"Item":"Chaos Orb","Qty":2,"Price":12},{"Item":"Transmutation Shard","Qty":10,"Price":1}]}\n**A sheet with the total.**\n\n[[doc:d1]]`,
    900,
  );
  check("a sheet's chip counts rows, and its panel shows row numbers, column letters, computed cells and the footer", /Shopping3 rowsOpen/.test(await chip()) && (await sjs<string>(`document.body.innerText`)).includes("46") && (await scount(".doc .rn")) >= 4 && (await scount(".doc th small")) >= 4, await chip());
  check("an error stays in its cell", (await sjs<string>(`document.querySelector('.doc td.err')?.textContent ?? ''`)) === "#DIV/0!" && (await scount(".doc td.err")) === 3);
  check("a sheet has no checkbox column and no Copy buttons", (await scount(".doc input[type=checkbox]")) === 0 && (await scount(".doc .mcopy")) === 0);
  await send("sideScreenshot", { arg: path.join(out, `${String(++shots).padStart(2, "0")}-document-side-sheet.png`) });
  await send("replyClear");
}

/** The side panel at a display scale: sized and placed in the panel's own way, the intended size held, and the list still fitting. */
async function documentScaleChecks(scale: number): Promise<void> {
  console.log(`\nDocuments at ${Math.round(scale * 100)}%`);
  await stop();
  extraArgs = [`--force-device-scale-factor=${scale}`];
  await start();
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 300, y: 800 });
  await press();
  await newThread();
  const l = await askScripted("all the helmets", `@doc {"action":"create","title":"Normal helmets","fill":{"source":"bases","item_class":"Helmet","first":["Strength"]}}\n**Every normal helmet base.**`, 1100);
  const side = (await send<{ side: SideLook }>("look")).side;
  const sideways = await send<boolean>("sideEval", { arg: `(() => { const sc = document.querySelector('.doc-scroll'); return sc.scrollWidth > sc.clientWidth + 1; })()` });
  check(`at ${Math.round(scale * 100)}% it is docked beside the panel at its intended size`, side.open && Math.abs(side.size[0] - side.intended.width) <= 2 && Math.abs(side.size[1] - side.intended.height) <= 2 && side.intended.width <= 440 && l.bounds.y - side.at[1] <= 2 && side.at[1] - l.bounds.y <= 2, { side, panel: l.bounds });
  check(`and the list fits without scrolling sideways`, !sideways, side);
  await send("sideScreenshot", { arg: path.join(out, `${String(++shots).padStart(2, "0")}-document-side-${Math.round(scale * 100)}.png`) });
  await stop();
  extraArgs = [];
  await start();
}

let crash: unknown;
await main().catch((err: unknown) => (crash = err));
writeFileSync(path.join(out, "output.log"), output);
app!.kill();
if (crash) console.error(crash);
console.log(`\n${total - failed}/${total} passed. Screenshots and log: ${out}`);
process.exit(crash || failed ? 1 : 0);
