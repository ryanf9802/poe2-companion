// App test: runs the real app and panel in a hidden window with a simulated desktop (src/app/testPlatform.ts) and
// a throwaway profile. It never touches the mouse, keyboard, clipboard, focus or a running game, so it's safe to
// run while playing. Run: npm run test:app. Screenshots and the app's output land in app-test-out/.
//
// What it can't cover: whether PoE2 itself answers the copy keypress, real window focus, and fullscreen behaviour.
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { iconChecks } from "./iconChecks";
import { MAGIC_RING, RARE_SWORD_ADVANCED, RARE_VEST, UNIQUE_BOOTS } from "../../src/engine/item/fixtures";

const root = path.resolve(import.meta.dirname, "../..");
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
for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete env[key];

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

interface Look { open: boolean; recording: boolean; active: string; text: string; contentHeight: number; bounds: Electron.Rectangle; workArea: Electron.Rectangle }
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
const shot = (name: string) => send("screenshot", { arg: path.join(out, `${String(++shots).padStart(2, "0")}-${name}.png`) });

let failed = 0;
let total = 0;
function check(name: string, ok: boolean, seen?: unknown): void {
  total++;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || seen === undefined ? "" : `\n      saw: ${JSON.stringify(seen).slice(0, 400)}`}`);
}

async function main(): Promise<void> {
  await start();
  let l: Look;

  console.log("\nItem panel");
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  l = await look();
  check("hotkey over an item opens it, game keeps focus", l.open && l.active === "game" && /Morbid Saw/i.test(l.text), l);
  check("panel fits on screen and fits its content", l.bounds.x >= l.workArea.x && l.bounds.y >= l.workArea.y && l.bounds.x + l.bounds.width <= l.workArea.x + l.workArea.width && l.bounds.y + l.bounds.height <= l.workArea.y + l.workArea.height && Math.abs(l.contentHeight - l.bounds.height) <= 4, l);
  await shot("item");
  await sleep(500);
  check("it stays while the cursor rests", (await look()).open);
  await press();
  check("second press focuses the panel", (await look()).active === "panel");
  await press();
  l = await look();
  check("third press closes it and the game gets focus back", !l.open && l.active === "game", l);
  await press();
  await send("hover", { x: 1700, y: 900 });
  await sleep(300);
  check("moving far away closes the unfocused panel", !(await look()).open);

  await send("slowGame", { arg: "on" });
  await send("hover", { x: 300, y: 300, arg: RARE_SWORD_ADVANCED });
  await press();
  await sleep(100);
  l = await look();
  check("an item the game was slow to copy still shows", l.open && l.active === "game" && /Morbid Saw/.test(l.text), l);
  await send("slowGame", { arg: "off" });
  await press();
  await press();

  console.log("\nReaching the panel");
  await send("hover", { x: 1700, y: 400, arg: RARE_SWORD_ADVANCED });
  await press();
  const { bounds } = await look();
  const target = { x: bounds.x + bounds.width / 2, y: bounds.y + 40 };
  for (let i = 1; i <= 8; i++) {
    await send("hover", { x: 1700 + ((target.x - 1700) * i) / 8, y: 400 + ((target.y - 400) * i) / 8 });
    await sleep(140);
  }
  check("it stays open while the cursor travels to it", (await look()).open);
  check("its controls can be used once there", await click("#hist"));
  await send("clickGame");
  await sleep(100);

  console.log("\nUnread answers");
  await press();
  await send("ask", { arg: "how does glory work" });
  await send("clickGame");
  await sleep(300);
  check("closing the panel while asking is fine", !(await look()).open);
  await press();
  l = await look();
  check("the next press brings the answer back", l.open && /how does glory work/i.test(l.text) && /Glory/.test(l.text.replace(/how does glory work/gi, "")), l);
  await sleep(5200);
  await send("clickGame");
  await sleep(100);

  console.log("\nQuestion box");
  await press();
  l = await look();
  check("press over nothing opens the focused panel", l.open && l.active === "panel", l);
  check("with no item it is just the question box", !/no item/i.test(l.text) && !/hover an item/i.test(l.text), l);
  check("an answer that was read doesn't come back", !/glory/i.test(l.text), l);
  await shot("empty");
  check("a digit types as the first character", (await send("key", { arg: "1" })) === "1");
  await send("clickGame");
  await sleep(100);
  check("clicking the game closes it", !(await look()).open);

  console.log("\nGear recording");
  await press();
  check("the gear list opens from the question box", await click("#openGear"));
  l = await look();
  check("and says nothing is saved yet", /Your gear/i.test(l.text) && /0 of 17/.test(l.text), l);
  await click("#recordGear");
  l = await look();
  check("checklist shows at once, game has focus", l.open && l.recording && l.active === "game" && /Recording gear/i.test(l.text), l);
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
  check("the summary closes by itself", !(await look()).open);

  await send("hover", { x: 300, y: 300, arg: MAGIC_RING });
  await press();
  await click("#recordGear");
  check("recording can start from an item", (await look()).recording, await look());
  await click("#doneRec");
  await sleep(100);
  l = await look();
  check("Done ends recording", !l.recording && l.active === "game", l);
  await send("hover", { x: 300, y: 300, arg: UNIQUE_BOOTS });
  await press();
  l = await look();
  check("a press right after Done shows the item normally", l.open && !l.recording && !/Gear recorded/i.test(l.text), l);
  await sleep(4300);
  check("and it stays open", (await look()).open);
  await press();

  console.log("\nAnswers");
  await click("#hist");
  await click(".hrow");
  l = await look();
  check("a past answer renders as structured text", /Efficiency II/.test(l.text) && !l.text.includes("**") && !l.text.includes("|---"), l);
  await shot("answer");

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
  await click("#openGear");
  l = await look();
  check("recorded gear is still there", /Morbid Saw/.test(l.text) && /Grim Shell/.test(l.text), l);
  check("the character is the player, not the party member", /Nadoros, level 59 Master at Arms/.test(l.text), l);
  await shot("gear-after-restart");
  await stop();
  await start();
  await press();
  await click("#openGear");
  check("and after another restart", /Morbid Saw/.test((await look()).text));

  await iconChecks({ send, sleep, check, look, press, click, out, restart: async () => { await stop(); await start(); } });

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
