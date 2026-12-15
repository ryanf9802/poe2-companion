// End-to-end test: drives the real app (real hotkey hook, copy keypress, focus handling and panel) against a
// stand-in game window, with a throwaway profile. Moves the real cursor and sends real key presses, so don't
// touch the mouse or keyboard while it runs (about a minute). Run: npm run e2e
// Results: pass/fail per step on stdout; screenshots and both logs in e2e-out/.
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import koffi from "koffi";
import { uIOhook, UiohookKey } from "uiohook-napi";
import { MAGIC_RING, RARE_SWORD_SIMPLE, RARE_VEST, UNIQUE_BOOTS } from "../../src/engine/item/fixtures";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, "e2e-out");
const electron = createRequire(import.meta.url)("electron") as string;

const user32 = koffi.load("user32.dll");
const SetCursorPos = user32.func("bool __stdcall SetCursorPos(int X, int Y)");
const mouse_event = user32.func("void __stdcall mouse_event(uint32 dwFlags, uint32 dx, uint32 dy, uint32 dwData, uintptr dwExtraInfo)");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Ev = Record<string, unknown> & { event: string };
const appEvents: Ev[] = [];
const gameEvents: Ev[] = [];
const logLines: string[] = [];

function collect(proc: ChildProcess, prefix: string, into: Ev[]): void {
  let buf = "";
  proc.stdout!.setEncoding("utf8");
  proc.stdout!.on("data", (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      logLines.push(line);
      if (line.startsWith(prefix)) {
        try {
          into.push(JSON.parse(line.slice(prefix.length)) as Ev);
        } catch {
          /* not JSON */
        }
      }
    }
  });
  proc.stderr!.on("data", (d: Buffer) => logLines.push(`[stderr] ${d.toString().trim()}`));
}

async function waitFor<T extends Ev>(list: Ev[], pred: (e: Ev) => boolean, from: number, timeout = 4000): Promise<T | undefined> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const hit = list.slice(from).find(pred);
    if (hit) return hit as T;
    await sleep(50);
  }
  return undefined;
}

function move(p: { x: number; y: number }): void {
  SetCursorPos(p.x, p.y);
}
async function click(p: { x: number; y: number }): Promise<void> {
  move(p);
  await sleep(80);
  mouse_event(0x0002, 0, 0, 0, 0);
  await sleep(40);
  mouse_event(0x0004, 0, 0, 0, 0);
  await sleep(150);
}
async function tap(key: number): Promise<void> {
  uIOhook.keyToggle(key, "down");
  await sleep(40);
  uIOhook.keyToggle(key, "up");
}
let shot = 0;
function screenshot(name: string): void {
  const file = path.join(out, `${String(++shot).padStart(2, "0")}-${name}.png`);
  const ps = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${file}'); $g.Dispose(); $i.Dispose()`;
  execFileSync("powershell.exe", ["-NoProfile", "-Command", ps]);
}

const results: { step: string; ok: boolean; detail?: string }[] = [];
function check(step: string, ok: boolean, detail?: string): void {
  results.push({ step, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${detail ? `  (${detail})` : ""}`);
}
const lastState = (from: number) => appEvents.slice(from).filter((e) => e.event === "state").at(-1);
const send = (proc: ChildProcess, line: string) => proc.stdin!.write(`${line}\n`);

/** The test sends real clicks and keys: never while the real game is running, or they land in the game. */
function realGameRunning(): boolean {
  const list = execFileSync("tasklist", ["/FO", "CSV", "/NH"], { encoding: "utf8" });
  return /"PathOfExile[^"]*\.exe"/i.test(list);
}

async function main(): Promise<void> {
  if (realGameRunning()) {
    console.error("Path of Exile is running. Close it first: this test sends real clicks and key presses.");
    process.exit(3);
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const itemsFile = path.join(out, "items.json");
  writeFileSync(
    itemsFile,
    JSON.stringify([
      { label: "Sword", text: RARE_SWORD_SIMPLE },
      { label: "Vest", text: RARE_VEST },
      { label: "Ring", text: MAGIC_RING },
      { label: "Boots", text: UNIQUE_BOOTS },
    ]),
  );

  const game = spawn(electron, [path.join(root, "scripts/e2e/fake-game.mjs"), itemsFile], { stdio: ["pipe", "pipe", "pipe"] });
  collect(game, "[game] ", gameEvents);
  const ready = await waitFor<Ev & { slots: { x: number; y: number }[]; empty: { x: number; y: number } }>(gameEvents, (e) => e.event === "ready", 0, 15000);
  if (!ready) throw new Error("Fake game didn't start");
  const { slots, empty } = ready;

  const app = spawn(electron, [root], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, POE2C_E2E: "1", POE2C_USER_DATA: path.join(out, "userdata") },
  });
  collect(app, "[log] ", appEvents);
  if (!(await waitFor(appEvents, (e) => e.event === "gameData", 0, 30000))) throw new Error("App didn't load game data");
  // Don't send anything until the stand-in window really is in front (it focuses itself on start).
  if (!(await waitFor(gameEvents, (e) => e.event === "focus" && e.focused === true, 0, 5000))) {
    throw new Error("The stand-in game window didn't get focus; nothing was sent.");
  }
  uIOhook.start();

  // 1. Hover an item, press the hotkey: the item shows without taking focus, no tooltip pin.
  let mark = appEvents.length;
  let gmark = gameEvents.length;
  move(slots[0]!);
  await sleep(200);
  await tap(UiohookKey.Backquote);
  const cap = await waitFor(appEvents, (e) => e.event === "capture", mark);
  check("capture over an item copies it", !!cap?.item, `item=${String(cap?.item)}`);
  check("item panel shown without focus", lastState(mark)?.kind === "item" && !!appEvents.slice(mark).find((e) => e.event === "showPanel" && e.focus === false));
  check("game received Ctrl+C", !!gameEvents.slice(gmark).find((e) => e.event === "copy"));
  check("tooltip not pinned (no Alt)", !gameEvents.slice(gmark).find((e) => e.event === "pinned"));
  await sleep(600);
  check("panel stays open while the cursor rests", !appEvents.slice(mark).find((e) => e.event === "hidePanel"));
  screenshot("item-shown");

  // 2. Same item again: the panel takes focus. Hotkey again: closes and gives focus back to the game.
  mark = appEvents.length;
  await tap(UiohookKey.Backquote);
  check("second press focuses the panel", !!(await waitFor(appEvents, (e) => e.event === "showPanel" && e.focus === true, mark)));
  mark = appEvents.length;
  gmark = gameEvents.length;
  await sleep(300);
  await tap(UiohookKey.Backquote);
  check("press on focused panel closes it", !!(await waitFor(appEvents, (e) => e.event === "hidePanel", mark)));
  check("focus returns to the game", !!(await waitFor(gameEvents, (e) => e.event === "focus" && e.focused === true, gmark, 2000)));

  // 3. Over nothing: panel opens focused with "No item".
  mark = appEvents.length;
  move(empty);
  await sleep(200);
  await tap(UiohookKey.Backquote);
  await waitFor(appEvents, (e) => e.event === "showPanel", mark);
  check("press over nothing opens the focused panel", lastState(mark)?.kind === "empty");
  screenshot("empty-panel");

  // 4. Record gear: start from the settings view's button, as a player does.
  mark = appEvents.length;
  send(app, "click gear");
  await sleep(300);
  send(app, "click recordGear");
  await waitFor(appEvents, (e) => e.event === "recordStart", mark);
  await sleep(400);
  send(app, "dump");
  const dump1 = await waitFor(appEvents, (e) => e.event === "test:dump", mark);
  check("recording checklist visible right away", dump1?.open === true && String(dump1?.text).includes("Recording gear"), String(dump1?.text).slice(0, 80));
  screenshot("recording-start");

  for (const [i, label] of [[0, "sword"], [1, "vest"], [2, "ring"]] as const) {
    mark = appEvents.length;
    move(slots[i]!);
    await sleep(250);
    await tap(UiohookKey.Backquote);
    const st = await waitFor(appEvents, (e) => e.event === "state" && e.kind === "recording", mark);
    const rec = st?.recording as { filled?: number; message?: string } | undefined;
    check(`recording saves the ${label}`, rec?.filled === i + 1, JSON.stringify(rec));
  }
  mark = appEvents.length;
  move(empty);
  await sleep(800);
  check("checklist stays while moving between slots", !appEvents.slice(mark).find((e) => e.event === "hidePanel" || e.event === "autoHide"));
  screenshot("recording-3-saved");

  mark = appEvents.length;
  await click(empty); // game in front, as after moving between slots
  await tap(UiohookKey.Escape);
  const end = await waitFor(appEvents, (e) => e.event === "state" && e.kind === "recording" && (e.recording as { active?: boolean })?.active === false, mark);
  check("Esc in the game ends recording", !!end, JSON.stringify(end?.recording));
  screenshot("recording-done");

  // 5. After recording: a normal capture works and the panel stays.
  mark = appEvents.length;
  move(slots[3]!);
  await sleep(250);
  await tap(UiohookKey.Backquote);
  const cap2 = await waitFor(appEvents, (e) => e.event === "capture", mark);
  check("capture works after recording", !!cap2?.item, `item=${String(cap2?.item)}`);
  await sleep(700);
  send(app, "dump");
  const dump2 = await waitFor(appEvents, (e) => e.event === "test:dump", mark);
  check("item panel open and stays after recording", dump2?.open === true && String(dump2?.text).includes("Boots") !== undefined, String(dump2?.text).slice(0, 80));
  screenshot("after-recording");

  uIOhook.stop();
  app.kill();
  game.kill();
  writeFileSync(path.join(out, "output.log"), logLines.join("\n"));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed. Screenshots and logs: ${out}`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  writeFileSync(path.join(out, "output.log"), logLines.join("\n"));
  process.exit(2);
});
