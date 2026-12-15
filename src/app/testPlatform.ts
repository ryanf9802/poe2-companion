import { screen, type BrowserWindow } from "electron";
import { writeFileSync } from "node:fs";
import type { ScreenLine } from "../engine/gem/screenName";
import type { Platform } from "./platform";
import type { ScreenRead, Shot } from "./screenReader";

/**
 * The simulated desktop for the app test (scripts/app-test), used only with POE2C_APP_TEST set.
 * The test runner sends commands over the process's IPC channel. Nothing here reads or sends real input,
 * touches the clipboard, or shows or focuses a window.
 */

let cursor = { x: 300, y: 300 };
let hovered: string | undefined;
/** The game answers the copy only after the app stopped waiting for it. */
let slowGame = false;
/** Which window the simulated player is typing into. */
let active: "game" | "panel" | "other" = "game";
let gameWindowKnown = false;
/** Extra time the simulated game takes to answer the copy keypress. */
let copyDelay = 0;
/** How many copy keypresses were sent, and how many reached a window that is not the game (and so copied nothing). */
let copyKeys = 0;
let copyMisses = 0;
/** How many times the screen reader was started and stopped: it runs only while the gear screen shows. */
let readerStarts = 0;
let readerStops = 0;
// A scripted stand-in for the model, so the app test covers the whole ask path without a key or a network call.
// It can only be switched on by a test command, and test commands only exist when POE2C_APP_TEST is set.
let scriptedAi = false;
const replies: string[] = [];
let lastPrompt = "";
let panel: BrowserWindow | undefined;
let input: { shouldFire: () => boolean; onHotkey: () => void; onEscape: () => void } | undefined;

/** What the simulated recogniser reads: one set for a whole-screen read, and one for a second, enlarged look. */
let screenLines: ScreenLine[] = [];
let zoomLines: ScreenLine[] | undefined;
let readerOn = true;
const reads: Array<{ zoomed: boolean }> = [];
/** How long one read takes: a slow one shows that presses made meanwhile aren't lost. */
let readDelay = 0;
const DISPLAY = { x: 0, y: 0, w: 1920, h: 1080 };

export const testAiOn = (): boolean => scriptedAi;

/** Stand-in for the model call: streams the next scripted reply (or "**OK.**") and remembers what it was told. */
export async function scriptedAnswer(messages: ReadonlyArray<{ role: string; text?: string }>, onText: (delta: string) => void): Promise<string> {
  lastPrompt = messages[messages.length - 1]?.text ?? "";
  const next = replies.shift() ?? "**OK.**";
  // A reply may start with `@market {"slot":"helmet",...}` on its own line: the call the model would make to market_filters.
  const call = /^@(market|price) (\{.*\})\r?\n/.exec(next);
  marketCall = call ? { ...(JSON.parse(call[2]!) as Record<string, unknown>), ...(call[1] === "price" ? { __price: true } : {}) } : undefined;
  const text = call ? next.slice(call[0].length) : next;
  for (let i = 0; i < text.length; i += 80) {
    onText(text.slice(i, i + 80));
    await new Promise((r) => setTimeout(r, 6));
  }
  return text;
}

let marketCall: Record<string, unknown> | undefined;
/** The market_filters call the last scripted reply asked for, once. */
export function takeMarketCall(): Record<string, unknown> | undefined {
  const call = marketCall;
  marketCall = undefined;
  return call;
}

/** Windows reports the panel losing focus a moment after the fact, not during the call that caused it. */
function activate(next: typeof active): void {
  const blurred = active === "panel" && next !== "panel";
  active = next;
  if (blurred) setTimeout(() => panel?.emit("blur"), 10);
}

/** Commands other modules add to the test control channel (the companion icon's, for one). */
const extraCommands = new Map<string, (c: Command) => unknown>();
export const registerTestCommand = (name: string, run: (c: Command) => unknown): void => void extraCommands.set(name, run);
export const setSimulatedCursor = (x: number, y: number): void => void (cursor = { x, y });

export const testPlatform: Platform = {
  simulated: true,
  cursor: () => ({ ...cursor }),
  gameIsForeground: () => active === "game",
  rememberGameWindow: () => {
    if (active === "game") gameWindowKnown = true;
  },
  focusGame: () => {
    if (gameWindowKnown) activate("game");
  },
  focusPanel: () => activate("panel"),
  panelFocused: () => active === "panel",
  present: () => undefined,
  copyItem: async (onLate) => {
    copyKeys++;
    // The keypress goes to the active window; only the game answers it.
    const target = active;
    if (target !== "game") copyMisses++;
    await new Promise((r) => setTimeout(r, 30 + copyDelay));
    if (target !== "game") return undefined;
    if (slowGame && hovered) {
      const text = hovered;
      setTimeout(() => onLate?.(text), 150);
      return undefined;
    }
    return hovered;
  },
  screenReader: {
    start: async () => {
      readerStarts++;
      return readerOn;
    },
    stop: () => {
      readerStops++;
    },
    grab: async (at) => ({ cursor: at, display: DISPLAY, lines: screenLines, zoom: zoomLines }) as unknown as Shot,
    read: async (shot, region, zoom = 1): Promise<ScreenRead | undefined> => {
      reads.push({ zoomed: zoom > 1 });
      await new Promise((r) => setTimeout(r, readDelay));
      if (!readerOn) return undefined;
      const s = shot as unknown as { lines: ScreenLine[]; zoom?: ScreenLine[] };
      const lines = zoom > 1 ? (s.zoom ?? s.lines) : s.lines;
      return { lines: region ? lines.filter((l) => l.x < region.x + region.w && l.x + l.w > region.x && l.y < region.y + region.h && l.y + l.h > region.y) : lines, display: DISPLAY };
    },
  },
  startInput: (shouldFire, onHotkey, onEscape) => {
    input = { shouldFire, onHotkey, onEscape };
  },
  stopInput: () => {
    input = undefined;
  },
};

export type Command = { id: number; cmd: string; arg?: string; x?: number; y?: number };

export function startTestControl(win: BrowserWindow, state: () => Record<string, unknown>): void {
  panel = win;
  const js = (code: string) => win.webContents.executeJavaScript(code) as Promise<unknown>;
  const run = async (c: Command): Promise<unknown> => {
    switch (c.cmd) {
      case "hover": // put the cursor somewhere, over this item text or over nothing
        cursor = { x: c.x ?? cursor.x, y: c.y ?? cursor.y };
        hovered = c.arg;
        return true;
      case "screen": // what the recogniser will read: JSON {lines: [{text,x,y,w,h}], zoom?: [...]} (an array alone is the lines)
        {
          const v = JSON.parse(c.arg ?? "[]") as ScreenLine[] | { lines: ScreenLine[]; zoom?: ScreenLine[]; off?: boolean };
          screenLines = Array.isArray(v) ? v : v.lines;
          zoomLines = Array.isArray(v) ? undefined : v.zoom;
          readerOn = Array.isArray(v) ? true : !v.off;
          reads.length = 0;
        }
        return true;
      case "readDelay":
        readDelay = Number(c.arg ?? 0);
        return true;
      case "copies": // copy keypresses sent so far, and those that went to a window other than the game
        return { keys: copyKeys, misses: copyMisses };
      case "reader": // how often the screen reader was started and stopped
        return { starts: readerStarts, stops: readerStops };
      case "reads": // how many times the screen was read, and how many of those were the enlarged second look
        return { count: reads.length, zoomed: reads.filter((r) => r.zoomed).length };
      case "copyDelay":
        copyDelay = Number(c.arg ?? 0);
        return true;
      case "ai": // use the scripted model
        scriptedAi = c.arg !== "off";
        return true;
      case "reply": // the next answer the scripted model gives
        replies.push(c.arg ?? "");
        return true;
      case "prompt":
        return lastPrompt;
      case "chord": // a shortcut typed into the focused panel, e.g. "ctrl+h"
        return js(`(() => { const parts = ${JSON.stringify(c.arg)}.split("+"); const key = parts.pop();
          const ev = new KeyboardEvent("keydown", { key, ctrlKey: parts.includes("ctrl"), shiftKey: parts.includes("shift"), bubbles: true, cancelable: true });
          (document.activeElement ?? document).dispatchEvent(ev); return ev.defaultPrevented; })()`);
      case "evalJs": // a page expression, for checks the other commands don't cover
        return js(c.arg ?? "null");
      case "scroll": // scroll the conversation to its top or bottom
        return js(`(() => { const t = document.getElementById("thread"); if (!t) return false; t.scrollTop = ${JSON.stringify(c.arg)} === "top" ? 0 : t.scrollHeight; return true; })()`);
      case "slowGame":
        slowGame = c.arg === "on";
        return true;
      case "hotkey":
        if (input?.shouldFire()) input.onHotkey();
        return true;
      case "escape": // reaches the panel page only when the panel has focus; the key hook always sees it
        if (active === "panel") await js(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`);
        input?.onEscape();
        return true;
      case "key": // a key typed into the focused control; types the character unless the page handled it
        return js(`(() => { const el = document.activeElement; const key = ${JSON.stringify(c.arg)};
          if (el.dispatchEvent(new KeyboardEvent("keydown", { key, code: key.charCodeAt(0) === 96 ? "Backquote" : "", bubbles: true, cancelable: true })) && "value" in el) {
            el.value += key; el.dispatchEvent(new Event("input", { bubbles: true })); }
          return el.value ?? null; })()`);
      case "fill": // replace what is in the question box, as by selecting it and typing (or deleting) over it
        return js(`(() => { const el = document.getElementById("question"); if (!el) return false; el.value = ${JSON.stringify(c.arg ?? "")};
          el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
      case "ask": // type a question and press Enter
        return js(`(() => { const el = document.getElementById("question"); if (!el) return false; el.value = ${JSON.stringify(c.arg)};
          el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); return true; })()`);
      case "click": // clicking the panel gives it focus, as on the desktop
        if (!(await js(`!!document.querySelector(${JSON.stringify(c.arg)})`))) return false;
        activate("panel");
        return js(`(document.querySelector(${JSON.stringify(c.arg)}).click(), true)`);
      case "clickGame":
        activate("game");
        return true;
      case "clickOther": // some other app becomes the active window
        activate("other");
        return true;
      case "count": // how many elements match a selector
        return js(`document.querySelectorAll(${JSON.stringify(c.arg)}).length`);
      case "firstRow": // the id of the first thread in the history list
        return js(`document.querySelector(".hrow")?.dataset.id`);
      case "copiedText": // what the panel last put on the (simulated) clipboard
        return state().copied;
      case "look":
        return {
          ...state(),
          active,
          text: await js(`document.body.innerText.replace(/\\s+/g, " ").trim()`),
          contentHeight: await js("document.body.scrollHeight"),
          ...((await js(`(() => { const r = document.getElementById("root"); const t = document.getElementById("thread"); const q = document.getElementById("question");
            const qb = q && q.getBoundingClientRect(); const h = document.getElementById("moreHint"); const cs = getComputedStyle(r);
            return { rootOpen: r.classList.contains("open"), rootOpacity: Number(cs.opacity), rootTransform: cs.transform,
              thread: t ? { scrollHeight: t.scrollHeight, clientHeight: t.clientHeight, scrollTop: t.scrollTop } : null,
              inputTop: qb ? qb.top : null, inputBottom: qb ? qb.bottom : null, inputFocused: document.activeElement === q, moreHint: !!h && !h.hidden, ready: r.dataset.ready,
              sourceLinks: [...document.querySelectorAll(".sources button")].map((b) => b.textContent), sourceText: [...document.querySelectorAll(".sources")].map((s) => s.textContent).join(" | ") }; })()`)) as object),
          bounds: win.getBounds(),
          workArea: screen.getDisplayMatching(win.getBounds()).workArea,
        };
      case "screenshot":
        writeFileSync(c.arg!, (await win.webContents.capturePage()).toPNG());
        return true;
      default: {
        const extra = extraCommands.get(c.cmd);
        if (!extra) throw new Error(`Unknown command ${c.cmd}`);
        return extra(c);
      }
    }
  };
  process.on("message", (c: Command) => {
    run(c).then(
      (result) => process.send?.({ id: c.id, result }),
      (err: unknown) => process.send?.({ id: c.id, error: String(err) }),
    );
  });
  // Never outlive the test.
  process.on("disconnect", () => process.exit(0));
}
