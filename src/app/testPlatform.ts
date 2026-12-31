import { app, screen, type BrowserWindow } from "electron";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { jsLiteral } from "./jsLiteral";
import { makeReportClipboard } from "./report/reportClipboard";
import type { Platform } from "./platform";
import { pressTracker, type PressTracker } from "./press";
import { DownloadError } from "./voice/message";
import type { Transcriber, VoiceProgress } from "./voice/transcriber";

/**
 * The simulated desktop for the app test (scripts/app-test), used only with POE2C_APP_TEST set.
 * The test runner sends commands over the process's IPC channel. Nothing here reads or sends real input,
 * touches the clipboard, or shows or focuses a window.
 */

let cursor = { x: 300, y: 300 };
/** The simulated clock runs ahead of the real one by this much: a test passes minutes without waiting. */
let clockOffset = 0;
let hovered: string | undefined;
/** The game answers the copy only after the app stopped waiting for it. */
let slowGame = false;
/** Which window the simulated player is typing into. */
// A test can start the app with something other than the game in front.
let active: "game" | "panel" | "side" | "other" = process.env.POE2C_APP_TEST_ACTIVE === "other" ? "other" : "game";
let gameWindowKnown = false;
/** Extra time the simulated game takes to answer the copy keypress. */
let copyDelay = 0;
/** How many copy keypresses were sent, and how many reached a window that is not the game (and so copied nothing). */
let copyKeys = 0;
let copyMisses = 0;
// A scripted stand-in for the model, so the app test covers the whole ask path without a real key or a network call.
const replies: string[] = [];
let lastPrompt = "";
/** How long the scripted model waits before it answers: a slow model, for the panel's "Still working...". */
let replyDelay = 0;
let lastPromptAll: string[] = [];
let panel: BrowserWindow | undefined;
/** The document panel's window, once main has made it. */
let sideWin: BrowserWindow | undefined;
export const registerSideWindow = (w: BrowserWindow): void => void (sideWin = w);
// The simulated clipboard's file: nothing real is touched. `seq` changes with every copy, as the real clipboard's change number does.
let clipFile: string | undefined;
let clipSeq = 0;
let clipFails = false;
const shown: string[] = [];
let brokenFolder = false;
const simClipboard = makeReportClipboard({
  copyFile: async (f) => {
    if (clipFails) return false;
    clipFile = f;
    clipSeq++;
    return true;
  },
  sequence: () => clipSeq,
});
let input: { shouldFire: () => boolean; keys: PressTracker; onEscape: () => void } | undefined;

// The stand-in for the speech engine: no download, no process, no audio read. A test sets what it "hears" and how it behaves.
const voice = {
  text: "what is this worth",
  /** What it hears for previews, one per request, the last repeating. Empty: `text` then too. */
  partials: [] as string[],
  heard: 0,
  /** Ms the pretend first-use download takes (0: the engine is ready). */
  downloadMs: 0,
  /** Ms a transcription takes. */
  transcribeMs: 50,
  /** `download`: getting ready fails; `transcribe`: the engine fails. */
  fail: "" as "" | "download" | "transcribe",
  calls: [] as { bytes: number; prompt: string; preview: boolean }[],
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function testTranscriber(): Transcriber {
  return {
    async prepare(onProgress: (p: VoiceProgress) => void) {
      if (voice.fail === "download") throw new DownloadError(new Error("Download failed: HTTP 503"));
      const ms = voice.downloadMs;
      for (let step = 0; ms && step < 10 && voice.downloadMs; step++) {
        onProgress({ stage: "downloading", fraction: step / 10 });
        await wait(ms / 10);
      }
      voice.downloadMs = 0;
    },
    async transcribe(wav, prompt, options) {
      const preview = !!options?.preview;
      voice.calls.push({ bytes: wav.length, prompt, preview });
      const partial = preview && voice.partials.length ? voice.partials[Math.min(voice.heard++, voice.partials.length - 1)] : undefined;
      await wait(voice.transcribeMs);
      if (voice.fail === "transcribe") throw new Error("the engine refused the audio (HTTP 500)");
      return partial ?? voice.text;
    },
    stop: () => undefined,
  };
}

// The game's settings folder in the app test: a throwaway folder the test fills in, never the player's own.
let gameFolder: string | undefined;
export const testGameFolder = (): string | undefined => gameFolder;
let filterFacts: string | undefined;
let filterCall: Record<string, unknown> | undefined;
/** The item_filter call the last scripted reply asked for, once. */
export function takeFilterCall(): Record<string, unknown> | undefined {
  const call = filterCall;
  filterCall = undefined;
  return call;
}
export const setFilterFacts = (facts: string | undefined): void => void (filterFacts = facts);

/** Stand-in for the model call: streams the next scripted reply (or "**OK.**") and remembers what it was told. */
export async function scriptedAnswer(messages: ReadonlyArray<{ role: string; text?: string }>, onText: (delta: string) => void): Promise<string> {
  lastPrompt = messages[messages.length - 1]?.text ?? "";
  lastPromptAll = messages.map((m) => m.text ?? "");
  const next = replies.shift() ?? "**OK.**";
  // `@fail 401` makes the model call fail the way a provider's HTTP error does.
  const fail = /^@fail (\d+)/.exec(next);
  if (fail) throw Object.assign(new Error(`${fail[1]} the provider refused the request`), { status: Number(fail[1]), name: "APIError", type: "invalid_request_error" });
  // A reply may start with `@market {"slot":"helmet",...}` on its own line: the call the model would make to market_filters.
  const filter = /^@filter (\{.*\})\r?\n/.exec(next);
  filterCall = filter ? (JSON.parse(filter[1]!) as Record<string, unknown>) : undefined;
  // `@doc {...}` is the call the model would make to the document tool.
  const doc = /^@doc (\{.*\})\r?\n/.exec(next);
  docCall = doc ? (JSON.parse(doc[1]!) as Record<string, unknown>) : undefined;
  const call = filter || doc ? null : /^@(market|price) (\{.*\})\r?\n/.exec(next);
  marketCall = call ? { ...(JSON.parse(call[2]!) as Record<string, unknown>), ...(call[1] === "price" ? { __price: true } : {}) } : undefined;
  // `@remember {...}` or `@forget {...}`: the memory tool call the model would make, with the same input.
  const mem = call ? undefined : /^@(remember|forget) (\{.*\})\r?\n/.exec(next);
  memoryCall = mem ? { name: mem[1]!, input: JSON.parse(mem[2]!) as Record<string, unknown> } : undefined;
  const text = doc ? next.slice(doc[0].length) : filter ? next.slice(filter[0].length) : call ? next.slice(call[0].length) : mem ? next.slice(mem[0].length) : next;
  if (replyDelay) await new Promise((r) => setTimeout(r, replyDelay));
  for (let i = 0; i < text.length; i += 80) {
    onText(text.slice(i, i + 80));
    await new Promise((r) => setTimeout(r, 6));
  }
  return text;
}

let docCall: Record<string, unknown> | undefined;
/** The document call the last scripted reply asked for, once. */
export function takeDocCall(): Record<string, unknown> | undefined {
  const call = docCall;
  docCall = undefined;
  return call;
}

let marketCall: Record<string, unknown> | undefined;
let memoryCall: { name: string; input: Record<string, unknown> } | undefined;
/** The remember or forget call the last scripted reply asked for, once. */
export function takeMemoryCall(): { name: string; input: Record<string, unknown> } | undefined {
  const call = memoryCall;
  memoryCall = undefined;
  return call;
}
/** The market_filters call the last scripted reply asked for, once. */
export function takeMarketCall(): Record<string, unknown> | undefined {
  const call = marketCall;
  marketCall = undefined;
  return call;
}

/** Windows reports the panel losing focus a moment after the fact, not during the call that caused it. */
function activate(next: typeof active): void {
  const blurred = active === "panel" && next !== "panel";
  const sideBlurred = active === "side" && next !== "side";
  active = next;
  if (blurred) setTimeout(() => panel?.emit("blur"), 10);
  if (sideBlurred) setTimeout(() => sideWin?.emit("blur"), 10);
}

/** Commands other modules add to the test control channel (the companion icon's, for one). */
const extraCommands = new Map<string, (c: Command) => unknown>();
export const registerTestCommand = (name: string, run: (c: Command) => unknown): void => void extraCommands.set(name, run);
export const setSimulatedCursor = (x: number, y: number): void => void (cursor = { x, y });

async function simulatedCopy(onLate?: (text: string) => void): Promise<string | undefined> {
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
}

export const testPlatform: Platform = {
  simulated: true,
  // Any made-up key is accepted, but one containing "bad" is refused the way a provider refuses one.
  checkKey: async (_provider, key) => {
    await wait(50);
    if (key.includes("bad")) throw Object.assign(new Error("401 invalid x-api-key"), { status: 401, name: "AuthenticationError", type: "authentication_error" });
  },
  cursor: () => ({ ...cursor }),
  now: () => Date.now() + clockOffset,
  gameIsForeground: () => active === "game",
  gameIsRunning: () => active === "game",
  rememberGameWindow: () => {
    if (active === "game") gameWindowKnown = true;
  },
  focusGame: () => {
    if (gameWindowKnown) activate("game");
  },
  focusPanel: () => activate("panel"),
  panelFocused: () => active === "panel",
  focusSide: () => activate("side"),
  sideFocused: () => active === "side",
  present: () => undefined,
  gameWindow: () => (gameWindowKnown ? { title: "Path of Exile 2", width: 1920, height: 1080, mode: "borderless or fullscreen" } : undefined),
  // Reports go to a folder inside the test's own profile, never to the real Downloads or Desktop.
  reportFolders: () => {
    const base = path.join(process.env.POE2C_USER_DATA ?? ".", "report-out");
    return [...(brokenFolder ? [{ label: "Downloads", dir: path.join(process.env.POE2C_USER_DATA ?? ".", "settings.json", "nope") }] : []), { label: brokenFolder ? "the Desktop" : "Downloads", dir: base }];
  },
  copyFileToClipboard: (file) => simClipboard.copy(file),
  showFile: (file) => void shown.push(file),
  copyItem: async (onLate) => {
    // The real item copy saves and restores the clipboard's text, which loses a file; the app puts it back (see reportClipboard.ts).
    const held = simClipboard.holds();
    if (held) {
      clipSeq++;
      clipFile = undefined;
    }
    try {
      return await simulatedCopy(onLate);
    } finally {
      await simClipboard.restore(held);
    }
  },
  startInput: (shouldFire, hotkey, onEscape) => {
    input = { shouldFire, keys: pressTracker(hotkey), onEscape };
  },
  stopInput: () => {
    input = undefined;
  },
  transcriber: testTranscriber,
};

/** The visible panel's rectangle (the box inside the panel window), when the app says where it is: what a test means by the panel's bounds. */
let visibleRect: (() => { x: number; y: number; width: number; height: number }) | undefined;
export const setVisibleRectProvider = (fn: typeof visibleRect): void => void (visibleRect = fn);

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
      case "clipFile": // the file on the simulated clipboard, and the files shown in the (simulated) Explorer
        return { file: clipFile ? path.basename(clipFile) : null, path: clipFile ?? null, shown: shown.map((f) => path.basename(f)) };
      case "clipFails": // the next copies to the clipboard fail
        clipFails = c.arg === "on";
        return true;
      case "breakDownloads": // saving to the first folder fails, so the next one is used
        brokenFolder = c.arg === "on";
        return true;
      case "copies": // copy keypresses sent so far, and those that went to a window other than the game
        return { keys: copyKeys, misses: copyMisses };
      case "quit": // a normal exit: Chromium writes what it holds (the key that unlocks saved API keys, for one), which a kill loses
        setTimeout(() => app.quit(), 50);
        return true;
      case "advance": // move the clock on by this many minutes
        clockOffset += Number(c.arg ?? 0) * 60_000;
        return clockOffset;
      case "copyDelay":
        copyDelay = Number(c.arg ?? 0);
        return true;
      case "gameFolder": // the game's settings folder for the filter tool: a throwaway folder the test made ("" for none)
        gameFolder = c.arg || undefined;
        return true;
      case "filterFacts": // what the item_filter tool returned to the last scripted question
        return filterFacts ?? null;
      case "reply": // the next answer the scripted model gives
        replies.push(c.arg ?? "");
        return true;
      case "replyClear": // drop scripted answers no question has used
        replies.length = 0;
        return true;
      case "prompt":
        return lastPrompt;
      case "replyDelay": // the scripted model takes this many ms to start answering
        replyDelay = Number(c.arg ?? 0);
        return true;
      case "promptAll": // every message of the last prompt, earlier turns included
        return lastPromptAll;
      case "chord": // a shortcut typed into the focused panel, e.g. "ctrl+h"
        return js(`(() => { const parts = ${jsLiteral(c.arg)}.split("+"); const key = parts.pop();
          const ev = new KeyboardEvent("keydown", { key, ctrlKey: parts.includes("ctrl"), shiftKey: parts.includes("shift"), bubbles: true, cancelable: true });
          (document.activeElement ?? document).dispatchEvent(ev); return ev.defaultPrevented; })()`);
      case "realKey": {
        // A real key event through Chromium's own input path, into the panel's page only (never the operating system's keyboard): "ctrl+a", "shift+Enter", "Backspace", "ArrowUp", or a character.
        const parts = (c.arg ?? "").split("+");
        const key = parts.pop() || "+";
        const modifiers = parts.map((m) => (m === "ctrl" ? "control" : m)) as ("shift" | "control" | "alt")[];
        // Electron's names for the arrow keys.
        const keyCode = key.length === 1 ? key.toUpperCase() : ({ ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right" } as Record<string, string>)[key] ?? key;
        win.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
        if (key.length === 1 && !modifiers.includes("control") && !modifiers.includes("alt")) win.webContents.sendInputEvent({ type: "char", keyCode: key, modifiers });
        win.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
        await new Promise((r) => setTimeout(r, 60));
        return true;
      }
      case "mouseMove": // a mouse move at a point of the panel page, as the operating system forwards it (even while the window ignores the mouse)
        win.webContents.sendInputEvent({ type: "mouseMove", x: c.x ?? 0, y: c.y ?? 0 });
        await new Promise((r) => setTimeout(r, 80));
        return true;
      case "evalJs": // a page expression, for checks the other commands don't cover
        return js(c.arg ?? "null");
      case "scroll": // scroll the conversation to its top or bottom
        return js(`(() => { const t = document.getElementById("thread"); if (!t) return false; t.scrollTop = ${jsLiteral(c.arg)} === "top" ? 0 : t.scrollHeight; return true; })()`);
      case "slowGame":
        slowGame = c.arg === "on";
        return true;
      case "hotkey": // a tap
        input?.keys.down(input.shouldFire);
        input?.keys.up();
        return true;
      case "keyDown": // the hotkey goes down and stays down; sent again, it is the key repeating
        input?.keys.down(input.shouldFire);
        return true;
      case "keyUp":
        input?.keys.up();
        return true;
      case "voice": // how the pretend speech engine behaves: a JSON patch of { text, partials, downloadMs, transcribeMs, fail }
        Object.assign(voice, JSON.parse(c.arg ?? "{}"), { heard: 0 });
        return true;
      case "voiceCalls":
        return voice.calls;
      case "escape": // reaches the panel page only when the panel has focus; the key hook always sees it
        if (active === "panel") await js(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`);
        input?.onEscape();
        return true;
      case "key": // a key typed into the focused control; types the character unless the page handled it. Returns the box's text.
        return js(`(() => { const el = document.activeElement; const key = ${jsLiteral(c.arg)};
          const box = window.__box;
          const free = el.dispatchEvent(new KeyboardEvent("keydown", { key, code: key.charCodeAt(0) === 96 ? "Backquote" : "", bubbles: true, cancelable: true }));
          if (free && key.length === 1 && el.id === "question") box.type(key);
          else if (free && key.length === 1 && "value" in el) { el.value += key; el.dispatchEvent(new Event("input", { bubbles: true })); }
          return el.id === "question" ? box.text() : (el.value ?? null); })()`);
      case "box": // read or edit the question box through the browser's own commands: { cmd, arg } = "text", "segs", "sel", "items", "select:3:5", "command:undo", "type:abc", "paste:abc", "clickToken:0", "fill:abc"
        return js(`(() => { const [name, ...rest] = ${jsLiteral(c.arg)}.split(":"); const box = window.__box; const arg = rest.join(":");
          if (name === "select") { const [a, b] = rest.map(Number); return box.select(a, b ?? a); }
          if (name === "command") return box.command(arg);
          if (name === "type") return box.type(arg);
          if (name === "paste") return box.paste(arg);
          if (name === "fill") return box.fill(arg);
          if (name === "clear") return box.clear();
          if (name === "clickToken") return box.clickToken(Number(arg));
          return box[name](); })()`);
      case "fill": // replace what is in the question box, as by selecting it and typing (or deleting) over it
        return js(`(() => { if (!document.getElementById("question")) return false; window.__box.fill(${jsLiteral(c.arg ?? "")}); return true; })()`);
      case "ask": // type a question (nothing: keep what is in the box) and press Enter
        return js(`(() => { const el = document.getElementById("question"); if (!el) return false; if (${jsLiteral(c.arg ?? "")}) window.__box.fill(${jsLiteral(c.arg)});
          el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); return true; })()`);
      case "click": // clicking the panel gives it focus, as on the desktop
        if (!(await js(`!!document.querySelector(${jsLiteral(c.arg)})`))) return false;
        activate("panel");
        return js(`(document.querySelector(${jsLiteral(c.arg)}).click(), true)`);
      case "unfocus": // the player's focus leaves the panel with no blur event yet (Windows reports it a moment later)
        active = "game";
        return true;
      case "sideEval": // a page expression in the document panel's page
        return sideWin ? (sideWin.webContents.executeJavaScript(c.arg ?? "null") as Promise<unknown>) : false;
      case "sideClick": // a click in the document panel: clicking a window gives it focus, as on the desktop
        if (!sideWin || !(await sideWin.webContents.executeJavaScript(`!!document.querySelector(${jsLiteral(c.arg)})`))) return false;
        activate("side");
        return sideWin.webContents.executeJavaScript(`(document.querySelector(${jsLiteral(c.arg)}).click(), true)`);
      case "sideScreenshot":
        if (!sideWin) return false;
        writeFileSync(c.arg!, (await sideWin.webContents.capturePage()).toPNG());
        return true;
      case "clickGame":
        activate("game");
        return true;
      case "clickOther": // some other app becomes the active window
        activate("other");
        return true;
      case "count": // how many elements match a selector
        return js(`document.querySelectorAll(${jsLiteral(c.arg)}).length`);
      case "firstRow": // the id of the first thread in the history list
        return js(`document.querySelector(".hrow")?.dataset.id`);
      case "copiedText": // what the panel last put on the (simulated) clipboard
        return state().copied;
      case "look":
        return {
          ...state(),
          active,
          text: await js(`document.body.innerText.replace(/\\s+/g, " ").trim()`),
          // The visible panel's height and the box's place in it (the window is taller than the panel and the panel sits at one edge of it).
          contentHeight: await js("Math.ceil(document.getElementById('root').getBoundingClientRect().height)"),
          ...((await js(`(() => { const r = document.getElementById("root"); const t = document.getElementById("thread"); const q = document.getElementById("question");
            const qb = q && q.getBoundingClientRect(); const rt = r.getBoundingClientRect().top; const h = document.getElementById("moreHint"); const cs = getComputedStyle(r);
            return { rootOpen: r.classList.contains("open"), rootOpacity: Number(cs.opacity), rootTransform: cs.transform,
              thread: t ? { scrollHeight: t.scrollHeight, clientHeight: t.clientHeight, scrollTop: t.scrollTop } : null,
              inputTop: qb ? qb.top - rt : null, inputBottom: qb ? qb.bottom - rt : null, inputFocused: document.activeElement === q, boxHeight: qb ? qb.height : null, boxText: window.__box ? window.__box.text() : null, tokens: q ? [...q.querySelectorAll(".tok")].map((t) => ({ name: t.textContent, cls: t.className, w: t.getBoundingClientRect().width, h: t.getBoundingClientRect().height })) : [], moreHint: !!h && !h.hidden, ready: r.dataset.ready,
              sourceLinks: [...document.querySelectorAll(".sources button")].map((b) => b.textContent), sourceText: [...document.querySelectorAll(".sources")].map((s) => s.textContent).join(" | ") }; })()`)) as object),
          bounds: visibleRect?.() ?? win.getBounds(),
          windowBounds: win.getBounds(),
          workArea: screen.getDisplayMatching(win.getBounds()).workArea,
        };
      case "layout": // where everything is, for the checks that nothing runs off the panel
        return js(`(() => {
          const root = document.getElementById("root"); const rr = root.getBoundingClientRect();
          const rect = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, right: b.right, bottom: b.bottom, w: b.width, h: b.height }; };
          const name = (el) => (el.id ? "#" + el.id : "") + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\\s+/).join(".") : "") || el.tagName;
          const over = [];
          for (const el of root.querySelectorAll("*")) {
            if (el.closest(".tok") || el.closest(".qa.collapsed .q")) continue;
            const b = el.getBoundingClientRect();
            if (!b.width && !b.height) continue;
            if (b.right > rr.right + 1 || b.left < rr.left - 1) over.push({ el: name(el), left: Math.round(b.left), right: Math.round(b.right), text: (el.textContent || "").slice(0, 40) });
          }
          const scrolls = [];
          for (const el of [document.body, root, ...root.querySelectorAll("*")]) {
            if (el.closest(".tok") || el.tagName === "BUTTON" || getComputedStyle(el).textOverflow === "ellipsis") continue;
            if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) scrolls.push({ el: name(el), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
          }
          const thread = document.getElementById("thread");
          const qas = [...document.querySelectorAll("#thread .qa")];
          const last = qas.at(-1);
          const lastA = last && last.querySelector(".a");
          let lastReach = null;
          if (thread && lastA) { const keep = thread.scrollTop; thread.scrollTop = thread.scrollHeight; const t = thread.getBoundingClientRect(); const a = lastA.getBoundingClientRect(); lastReach = { top: a.top, bottom: a.bottom, threadTop: t.top, threadBottom: t.bottom, ok: a.bottom <= t.bottom + 1 && thread.scrollTop + thread.clientHeight >= thread.scrollHeight - 2 }; thread.scrollTop = keep; }
          return { root: rect(root), body: { sw: document.body.scrollWidth, cw: document.body.clientWidth, sh: document.body.scrollHeight, ch: document.body.clientHeight }, anchor: document.body.dataset.anchor || "top", over, scrolls,
            askbar: rect(document.querySelector(".askbar")), box: rect(document.getElementById("question")), quick: [...document.querySelectorAll(".quick .qbtn")].filter((b) => !b.hidden).map(rect),
            about: rect(document.getElementById("about")), thread: thread ? { ...rect(thread), scrollHeight: thread.scrollHeight, clientHeight: thread.clientHeight } : null, lastReach, tokens: document.querySelectorAll("#question .tok").length, win: { w: innerWidth, h: innerHeight } };
        })()`);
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
