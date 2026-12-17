import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, screen, shell, Tray } from "electron";
import { onSecondStart } from "./singleInstance"; // first: a second copy exits before it starts anything
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { analyzeItem, type ItemReport } from "../engine/analyze";
import { buildFactsFor } from "../answer/buildAdvice";
import { characterText, itemTerms, makeRefLookup, pickItem, type RefItem } from "../answer/context";
import type { PromptItem } from "../answer/prompt";
import { nameRefs, refStreamer } from "../answer/refNames";
import { finishAnswer } from "../answer/pipeline";
import { placeHint, placeLine } from "../engine/place";
import { listModels } from "../answer/models";
import { summarizeRecent, formatCostLine } from "../answer/cost";
import { readCosts } from "../answer/costLog";
import { itemCard, type ComponentData } from "../engine/components";
import { GameDataIndex } from "../engine/data/gamedata";
import { followUpHints } from "../answer/followUp";
import { reviewFor, type ReviewItem } from "../answer/review";
import { forgemarkFacts } from "../answer/forgemark";
import { gameContextFor, gameTables, loadGameTables, refreshGameTables, whenTablesLoaded } from "./gameTables";
import { downloadGameData, latestUpstreamVersion } from "../engine/data/download";
import type { GameData } from "../engine/data/types";
import { gemProblemLog, looksLikeGem, parseGem } from "../engine/gem/parse";
import { parseItem } from "../engine/item/parse";
import { isProvider } from "../answer/models";
import { compactReport, summarizeReport } from "../engine/summary";
import { WIKI_ATTRIBUTION } from "../engine/wiki/context";
import { WIKI_BASE } from "../engine/wiki/types";
import { attachedUrls, linkAllowed } from "./links";
import { ask, aiConfigured, buildMessages, costFile, currentModel } from "./ai";
import { aiIsOff } from "./aiGate";
import { clearApiKey, loadStoredKeys, setApiKey } from "./keys";
import { compatPromptNote, compatReport, dataLagsGame, detectedGameVersion, refreshGameVersion, setDataRefreshing, setDataVersion } from "./compat";
import { AutoHide, distanceTo } from "./autoHide";
import { addedLast, bringIn, contextTurns, itemsOf, noItems, type HistoryTurn, type ThreadItem, type ThreadItems, type TurnItem } from "./history";
import { getPriceCheck, loadPriceChecks, recordPriceCheck } from "./priceStore";
import { isItem, mapItems, modelText, normalize, plainText, type ItemInfo, type Seg } from "./question";
import { getThread, listThreads, loadHistory, newThreadId, recordTurn } from "./historyStore";
import { hotkeysNow, pauseHotkey, setHotkey, setPriceHotkey } from "./hotkey";
import { priceAccelerator } from "./priceKey";
import { createPriceWindow, type PriceWindow } from "./priceWindow";
import type { PriceEvent } from "./pricePreload";
import { currentPlace } from "./place";
import { factsForGem, getBuild, getProfile, loadProfile, peekGem, refreshFromLog, saveBuild } from "./profile";
import { paths } from "./paths";
import { realPlatform } from "./platform";
import { registerTestCommand, scriptedAnswer, startTestControl, takeMarketCall, testAiOn, testPlatform } from "./testPlatform";
import { runMarketTool, runPriceCheck } from "../answer/tools";
import { gemPriceAnswer, isPriceQuestion, priceAnswer, priceContext, priceHeadline, withoutValueJudgements } from "../engine/market";
import { describeRate } from "../engine/exchange";
import { priceCurrency, withEstimate } from "../engine/trade/answer";
import { estimateInResult, type PriceOutcome } from "../engine/trade/service";
import { initTrade, priceService, tradeEstimate } from "./trade";
import type { MarketCardData } from "../engine/market";
import { lastRunVersion, seedData } from "./seed";
import { getSettings, loadSettings, saveSettings, type Settings } from "./settings";
import { installNow, noteStart, noticeSeen, startAutoUpdate, updateMenu, updateView } from "./updater";
import { saveSession, takeSession, type SavedSession } from "./resumeSession";
import { checkPanelDrift, panelSize, placePanelWindow, requestPanelHeight } from "./panelSize";
import { noteAnswer, panelGrowsUp, panelLeft, panelSpot, panelTop, startCompanionIcon } from "./companionIcon";
import { loadWikiIndex, lookupBackends, wikiContextFor, wikiReady, wikiSearchEngine } from "./wiki";
import { getPatchNotes, loadNotes, startNotesUpdates } from "./patchNotes";
import { isChangeQuestion, patchCorrections, patchNotesContext } from "../answer/patchNotes";
import { testMode } from "./testMode";
import { installCrashLogging, log, logDir } from "./log";
import { errorInfo } from "./report/errorInfo";
import { friendlyAiError } from "./aiErrors";
import { registerReport, reportFromTray, watchPanel } from "./report/flow";

installCrashLogging();

const platform = testMode() ? testPlatform : realPlatform;


let win: BrowserWindow | undefined;
/** The price check window (priceWindow.ts): beside the cursor, apart from the panel. */
let priceWin: PriceWindow | undefined;
let tray: Tray | undefined;
let index: GameDataIndex | undefined;
/**
 * Every item copied since the app started, by id (decision 0016, amended by #86). The page's question box holds ids; the same copied text is the same item,
 * so copying an item again gives the same id with a new capture time. An item is only read (analysed) when something needs it.
 */
interface Captured {
  id: string;
  text: string;
  name: string;
  rarity: string;
  /** Epoch ms on the platform's clock: when it was last copied. */
  at: number;
}
const captured = new Map<string, Captured>();
const idByText = new Map<string, string>();
/** Items copied (or copied again) during this opening of the panel. Ctrl+N keeps those that are still in the box. */
let freshIds = new Set<string>();
/** The player typed in the box since the last hotkey press. A late item doesn't attach then. */
let typedSincePress = false;
/** The items the current thread holds, with the refs the model knows them by, and the latest question's. */
let threadItems: ThreadItems = noItems();
/** The conversation new questions continue; undefined until the first question of a thread. */
let currentThreadId: string | undefined;
/** The sources shown under the answer on screen. A web link opens only if it is one of these or one in a saved answer. */
let currentSources: { title: string; url: string }[] = [];
let askId = 0;
let autoHide: AutoHide | undefined;
/**
 * A Market card (decision 0025) is on screen: the player is about to click and type in the game's Market, so the panel
 * stays up when the game takes focus and the cursor leaves it. Esc, the close button and the hotkey still close it.
 */
let marketPin = false;
/** The last question's answer: still coming, or finished but not on screen long enough to read. Only the companion icon shows it (thinking, answer ready). */
let answerState: "none" | "waiting" | "unread" = "none";
const READ_MS = 5000;
let readTimer: NodeJS.Timeout | undefined;
let watchTimer: NodeJS.Timeout | undefined;
let registeredHotkey = "";
/** The panel fades out over this long, then the window goes fully transparent (it stays shown). */
const CLOSE_MS = 100;
let closeTimer: NodeJS.Timeout | undefined;
/** Where the panel opened from (y counts from the edge that stays put), and which edge that is. */
let panelOrigin = { x: 0, y: 0 };
let panelAnchor: "top" | "bottom" = "top";
let busy = false;
let panelVisible = false;
let panelClickable = false;
const appDir = paths.appDir;
const dataFile = path.join(paths.dataDir, "game-data.json");
const capturesDir = paths.capturesDir;

/** Item class and name for the log (never the full text). */
function itemLabel(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const lines = text.split(/\r?\n/);
  const cls = lines.find((l) => l.startsWith("Item Class:"))?.slice(11).trim();
  const rarityAt = lines.findIndex((l) => l.startsWith("Rarity:"));
  const name = rarityAt >= 0 ? lines[rarityAt + 1]?.trim() : undefined;
  return [cls, name].filter(Boolean).join(": ");
}

async function loadGameData(): Promise<GameDataIndex> {
  let data: GameData | undefined;
  try {
    data = JSON.parse(await readFile(dataFile, "utf8")) as GameData;
  } catch {
    console.log("No game data yet, downloading...");
  }
  if (!data) {
    data = await downloadGameData();
    await mkdir(path.dirname(dataFile), { recursive: true });
    await writeFile(dataFile, JSON.stringify(data));
  }
  console.log(`Game data ${data.gameVersion}: ${data.mods.length} mods, ${data.bases.length} bases`);
  log("gameData", { version: data.gameVersion, mods: data.mods.length, bases: data.bases.length });
  setDataVersion(data.gameVersion);
  return new GameDataIndex(data);
}

let dataRefreshing = false;
/** Refresh in the background when upstream has a newer export (decision 0003). Runs at startup and when the game version changes. */
async function refreshGameData(): Promise<void> {
  if (dataRefreshing || !index) return;
  dataRefreshing = true;
  setDataRefreshing(true);
  try {
    const latest = await latestUpstreamVersion();
    if ((latest && latest !== index.data.gameVersion)) {
      log("gameDataUpdate", { from: index.data.gameVersion, to: latest });
      const fresh = await downloadGameData();
      await writeFile(dataFile, JSON.stringify(fresh));
      index = new GameDataIndex(fresh);
      setDataVersion(fresh.gameVersion);
    }
  } catch (err) {
    log("gameDataUpdateFailed", err instanceof Error ? err : { error: String(err) });
  } finally {
    dataRefreshing = false;
    setDataRefreshing(false);
  }
}

/** Re-read the game version from the log; when it changed and our data lags it, refresh the data. */
async function checkGameVersion(): Promise<void> {
  const before = detectedGameVersion();
  const after = await refreshGameVersion();
  if (after !== before) {
    log("gameVersion", { before, after });
    updateTray();
    if (dataLagsGame() && !platform.simulated) {
      void refreshGameData();
      void refreshGameTables();
    }
  }
}

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    ...panelSize(),
    show: false,
    frame: false,
    resizable: false, // the app sets the size itself; see panelSize.ts
    transparent: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(appDir, "out", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      offscreen: platform.simulated,
    },
  });
  w.setAlwaysOnTop(true, "screen-saver");
  void w.loadFile(path.join(appDir, "out", "index.html"));
  // If the window's real size ever differs from the intended one, say so once and set it again once (never in a loop).
  w.on("resize", () => {
    const [width, height] = w.getSize() as [number, number];
    const drift = checkPanelDrift({ width, height });
    if (drift === "ok") return;
    const want = panelSize();
    if (drift === "correct") {
      log("panelSizeDrift", { want, got: { width, height }, scale: screen.getDisplayMatching(w.getBounds()).scaleFactor });
      const b = w.getBounds();
      placePanelWindow(w, b.x, b.y);
    }
  });
  // Blur only happens after the panel had focus (it opens without focus): clicking back into the game closes it.
  // Not while a Market card is up: focus goes back to the game but the panel stays up.
  w.on("blur", () => {
    const ours = handingBack;
    handingBack = false;
    if (!ours && !marketPin) hidePanel(false);
  });
  // The window stays on screen for the app's whole life, invisible and click-through while closed.
  // Showing and hiding a window over a borderless DX12 game makes Windows switch the game's
  // presentation mode, which looks like flipping in and out of exclusive fullscreen.
  w.once("ready-to-show", () => {
    w.setOpacity(0);
    w.setIgnoreMouseEvents(true);
    platform.present(w);
  });
  return w;
}

/** Is the panel open (opaque and clickable)? The window itself is always shown. */
function panelOpen(): boolean {
  return panelVisible;
}

/** Put the panel beside the companion icon, and tell the page which point and edge it opens from. */
function placePanel(): void {
  const { width, height } = panelSize();
  const spot = panelSpot(width, height);
  placePanelWindow(win!, spot.x, spot.y);
  setPanelOrigin(spot.origin, height);
}

/** `origin` is the panel's point nearest the icon. The page gets it from the edge that stays put, so it holds as the panel grows. */
function setPanelOrigin(origin: { x: number; y: number }, height: number): void {
  panelAnchor = panelGrowsUp() ? "bottom" : "top";
  panelOrigin = { x: origin.x, y: panelAnchor === "bottom" ? height - origin.y : origin.y };
}

/**
 * Open the panel. Without focus by default, so the game keeps focus, sound and its tooltip.
 * Placed beside the companion icon (see companionIcon.ts), however it was opened.
 * The window is always shown; the page fades and scales it in from `panelOrigin`.
 */
function showPanel(focus: boolean, clickable = true): void {
  if (!win) return;
  handingBack = false;
  const wasOpen = panelVisible;
  log("showPanel", { focus, wasOpen });
  if (closeTimer) clearTimeout(closeTimer);
  closeTimer = undefined;
  if (!wasOpen) {
    placePanel();
    freshIds = new Set();
  }
  autoHide = new AutoHide(platform.cursor());
  panelVisible = true;
  startReading();
  // While an item is being copied the panel may sit right over it: it must not take the hover away from the game.
  win.setIgnoreMouseEvents(!clickable);
  panelClickable = clickable;
  win.setOpacity(1);
  if (!win.isVisible()) platform.present(win);
  if (!wasOpen) win.webContents.send("reveal", panelOrigin, panelAnchor);
  if (focus) {
    stopCursorWatch();
    platform.rememberGameWindow();
    platform.focusPanel(win);
    win.webContents.send("focusInput");
  } else {
    startCursorWatch();
  }
}

/**
 * Close the panel. Clicks and focus go back to the game at once; the page fades out, and only then the window
 * turns transparent. Opening again during the fade cancels that.
 */
function hidePanel(returnFocus = true): void {
  if (!win) return;
  if (!panelVisible) return;
  log("hidePanel", { returnFocus, hadFocus: platform.panelFocused(win) });
  panelVisible = false;
  marketPin = false;
  noticeSeen();
  if (readTimer) clearTimeout(readTimer);
  stopCursorWatch();
  const hadFocus = platform.panelFocused(win);
  win.setIgnoreMouseEvents(true);
  win.webContents.send("conceal");
  closeTimer = setTimeout(() => {
    closeTimer = undefined;
    if (!panelVisible) win?.setOpacity(0);
  }, CLOSE_MS + 40);
  if (hadFocus && returnFocus) platform.focusGame();
}

function startCursorWatch(): void {
  stopCursorWatch();
  watchTimer = setInterval(() => {
    if (!win || !panelVisible || platform.panelFocused(win) || !autoHide || marketPin) return;
    const cursor = platform.cursor();
    const panel = win.getBounds();
    if (autoHide.moved(cursor, panel)) {
      log("autoHide", { cursor, panel });
      hidePanel();
    }
  }, 120);
}

function stopCursorWatch(): void {
  if (watchTimer) clearInterval(watchTimer);
  watchTimer = undefined;
}

/** AI answers are available: a key, or in the app test the scripted model, and the player hasn't turned AI off. */
function aiOn(): boolean {
  return !aiIsOff() && (aiConfigured() || (platform.simulated && testAiOn()));
}

function sendState(state: { kind: string } & Record<string, unknown>): void {
  log("state", { kind: state.kind, ...(typeof state.message === "string" ? { message: state.message } : {}) });
  win?.webContents.send("state", { ...state, aiReady: aiOn(), models: listModels(), wikiReady: wikiReady(), settings: getSettings(), build: getBuild(), compatNotice: compatReport().notice, update: updateView() });
}

async function saveCapture(text: string): Promise<void> {
  try {
    await mkdir(capturesDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await writeFile(path.join(capturesDir, `${stamp}.txt`), text);
  } catch (err) {
    log("saveCaptureFailed", err instanceof Error ? err : { error: String(err) });
  }
}

/** An answer counts as read once it has been on screen for a few seconds. */
function startReading(): void {
  if (readTimer) clearTimeout(readTimer);
  if (answerState !== "unread" || !panelOpen()) return;
  readTimer = setTimeout(() => {
    if (answerState === "unread") answerState = "none";
  }, READ_MS);
}

/** Leave the current question behind: a late answer to it is saved to its thread's history, but never reaches the panel. */
function dropAnswer(): void {
  askId++;
  answerState = "none";
  marketPin = false;
}

/** Does the conversation on screen end in an answer with a Market card? Then the panel stays up while the player uses the Market. */
function syncMarketPin(): void {
  const turn = getThread(currentThreadId)?.turns.at(-1);
  marketPin = answerState !== "waiting" && !!turn?.components && Object.values(turn.components).some((c) => c.type === "market");
}

/** What an item is once read: its analysis (or gem), the facts the model gets in full and in one line, and how the box shows it. */
interface ReadItem {
  gem: boolean;
  report?: ItemReport;
  facts: string;
  compact: string;
  name: string;
  rarity: string;
}

/** A copied item as the box and the model see it. Throws when it can't be read. */
function readItem(text: string): ReadItem {
  if (looksLikeGem(text)) {
    const gem = parseGem(text);
    if (gem.kind === "unknown" || !gem.name) log("gemUnreadable", gemProblemLog(gem));
    const facts = factsForGem(text);
    return { gem: true, facts, compact: factsForGem(text, true).split("\n").map((l) => l.slice(0, 160)).join("; "), name: gem.name || "Gem", rarity: "Gem" };
  }
  if (!index) throw new Error("Game data is still loading. Try again in a moment.");
  const report = analyzeItem(parseItem(text), index);
  return { gem: false, report, facts: summarizeReport(report), compact: compactReport(report), name: report.item.name ?? report.item.baseType, rarity: report.item.rarity };
}

/** Items read so far, by copied text. */
const readCache = new Map<string, ReadItem | null>();
function readCached(text: string): ReadItem | undefined {
  if (!readCache.has(text)) {
    try {
      readCache.set(text, readItem(text));
    } catch {
      return undefined;
    }
  }
  return readCache.get(text) ?? undefined;
}

const infoOf = (c: Captured): ItemInfo => ({ id: c.id, name: c.name, rarity: c.rarity, at: c.at });

/** An item the registry knows by its text: the same text is the same item. `at` is when it was copied. */
function register(text: string, name: string, rarity: string, at: number): Captured {
  const known = captured.get(idByText.get(text) ?? "");
  if (known) return known;
  const c: Captured = { id: randomUUID().slice(0, 8), text, name, rarity, at };
  captured.set(c.id, c);
  idByText.set(text, c.id);
  return c;
}

/**
 * The item under the cursor goes into the question box as a token, whatever is on screen: the conversation stays. The same item again is the same token
 * (the page doesn't add it twice) with a new capture time. An item that can't be read adds nothing, and the box says why.
 */
function captureItem(text: string): void {
  const now = platform.now();
  void saveCapture(text);
  try {
    let c = captured.get(idByText.get(text) ?? "");
    if (!c) {
      const item = readItem(text);
      readCache.set(text, item);
      c = register(text, item.name, item.rarity, now);
    }
    c.at = now;
    freshIds.add(c.id);
    log("captureItem", { item: c.name, rarity: c.rarity });
    win?.webContents.send("item", infoOf(c));
  } catch (err) {
    log("captureItemFailed", err instanceof Error ? err : { error: String(err) });
    win?.webContents.send("item", undefined, err instanceof Error ? err.message : String(err));
  }
}

/**
 * Show the question box with whatever the player left in it: the conversation, the unsent question with its items, the caret and scroll (the page keeps them).
 * Without focus by default, so the game can still receive the copy keypress.
 */
function openAsk(focus = false, fresh = false): void {
  if (fresh) startFreshThread();
  sendState({ kind: "ask", ...(fresh ? { fresh: true } : {}) });
  syncMarketPin();
  showPanel(focus, focus);
}

/**
 * The conversation on screen ends and the next question starts a thread of its own (saved only once something is asked). An answer still on its way is
 * saved to its own thread and never reaches the panel again.
 */
function startFreshThread(): void {
  dropAnswer();
  currentThreadId = undefined;
  threadItems = noItems();
  pendingSeed = undefined;
}

/** "Ask about this" on a price check: the new thread's first turn, kept in memory and saved with the first question (an unasked one is never history). */
/** The question box holds an unsent draft (the page says when it changes). Session only: it isn't kept across a restart. */
let boxHasDraft = false;
ipcMain.on("boxDraft", (_e, has: unknown) => {
  boxHasDraft = has === true;
});

let pendingSeed: { threadId: string; turn: HistoryTurn } | undefined;

/** The box takes focus: from here on, typing goes into it. */
function focusAsk(): void {
  showPanel(true);
  // Windows sometimes refuses to hand focus over; a remote diagnosis would otherwise never know. Not when the game has focus on purpose:
  // another press since (pressing the hotkey over item after item hands focus to the game for each copy), a copy in progress, or a hand-back.
  const press = pressId;
  setTimeout(() => {
    if (press !== pressId || busy || handingBack) return;
    if (panelOpen() && win && !platform.panelFocused(win)) log("focusPanelFailed", { gameActive: platform.gameIsForeground() });
  }, 400);
}

let pressId = 0;
/** We are giving focus back to the game ourselves with the panel staying up, so the blur that follows isn't the player leaving. */
let handingBack = false;
/** After focus goes to the game, the hotkey press waits this long before the copy keypress, so the game is the window that receives it. */
const FOCUS_SETTLE_MS = 40;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/**
 * The game answered the copy after we'd stopped waiting (a slow frame). The item still goes into the box, unless the player has started typing since
 * the press: the token would land in the middle of what they are writing. (Before #86 the same rule kept a late item from replacing the attached one;
 * now nothing is replaced, but a token appearing under a typing caret is still a surprise, so the rule stays.)
 */
function onLateItem(text: string, press: number): void {
  const use = press === pressId && !typedSincePress && panelOpen();
  log("lateCapture", { item: itemLabel(text) ?? null, used: use });
  if (use) captureItem(text);
}

/** Is the cursor over the panel? Then the hotkey closes it at once, as it always did. */
const cursorOverPanel = (): boolean => !!win && distanceTo(win.getBounds(), platform.cursor()) === 0;

/**
 * The app's one hotkey (decision 0016, amended by #86):
 * - closed: the question box opens at once, where the player left it (without focus, the game still has to receive the copy), then takes focus
 *   when the copy is done. Over an item the box gets it as a token at the caret; the conversation stays.
 * - the panel has focus and the cursor is over it: close it.
 * - the panel has focus and the cursor is elsewhere: focus goes to the game, the press waits `FOCUS_SETTLE_MS`, copies once, and the box takes
 *   focus again with its caret as it was. An item is added; nothing under the cursor closes the panel. The blur of handing focus over isn't the player leaving.
 * - over a Market card: the panel is up already; over nothing the press closes it, over an item it adds the item.
 * A press during a copy is ignored, never queued. One copy keypress per press (decision 0005).
 */
async function onHotkey(): Promise<void> {
  const ctx = { panelOpen: panelOpen(), focused: platform.panelFocused(win), busy };
  if (!win || busy) {
    log("hotkeyIgnored", ctx);
    return;
  }
  log("hotkey", ctx);
  platform.rememberGameWindow();
  logGameWindow();
  const focused = panelOpen() && platform.panelFocused(win);
  if (focused && cursorOverPanel()) {
    hidePanel();
    return;
  }
  // Every press that opens the panel starts a new thread (Up then brings the last one back), unless an answer finished while it was closed and hasn't been seen.
  // Two exceptions: an answer that finished while the panel was closed and hasn't been seen, and an unsent draft (text or items): then the panel
  // reopens on the same thread with the draft as it was. With both, the thread with its unseen answer and its draft.
  const fresh = !panelOpen() && answerState !== "unread" && !boxHasDraft;
  if (!panelOpen()) log("openFresh", { fresh, unseenAnswer: answerState === "unread", draft: boxHasDraft });
  busy = true;
  try {
    const started = Date.now();
    const press = ++pressId;
    typedSincePress = false;
    if (focused) {
      // The game has to be the active window when the copy keypress is sent.
      handingBack = true;
      platform.focusGame();
      await sleep(FOCUS_SETTLE_MS);
    }
    // With a Market card up the panel is up already: it stays as it is until the copy says whether to close it.
    const pinned = marketPin && panelOpen();
    if (!pinned && !focused) openAsk(false, fresh);
    const text = await platform.copyItem((late) => void onLateItem(late, press));
    log("capture", { item: itemLabel(text) ?? null, ms: Date.now() - started, pinned, refocus: focused });
    if (!text) log("captureEmpty", { ms: Date.now() - started, gameActive: platform.gameIsForeground() });
    if (!text && (pinned || focused)) {
      hidePanel(false);
      return;
    }
    if (pinned) openAsk();
    // Not worth waiting for: they only matter to the next question and the version notice.
    if (text) {
      void Promise.all([refreshFromLog(), checkGameVersion()]);
      captureItem(text);
    }
    focusAsk();
  } catch (err) {
    log("hotkeyFailed", err instanceof Error ? err : { error: String(err) });
  } finally {
    busy = false;
  }
}

/** A click on the companion icon: close the panel, or open it where the player left off. Never copies an item. */
function toggleFromIcon(): void {
  if (!win || busy) return;
  log("iconClick", { open: panelOpen(), answer: answerState });
  if (panelOpen()) {
    hidePanel();
    return;
  }
  platform.rememberGameWindow();
  openAsk(true);
}

async function openSettings(): Promise<void> {
  if (!win) return;
  sendState({ kind: "settings" });
  showPanel(true);
}

/** The game window's title, size and mode, logged when first seen and whenever they change. */
let lastGameWindow = "";
function logGameWindow(): void {
  const info = platform.gameWindow();
  const key = JSON.stringify(info ?? null);
  if (!info || key === lastGameWindow) return;
  lastGameWindow = key;
  log("gameWindow", info);
}

/** The report view in the panel (from the tray). */
function openReport(): void {
  if (!win) return;
  sendState({ kind: "report" });
  showPanel(true);
}

function applyHotkey(text: string): { ok: boolean; message?: string } {
  if (!text) return { ok: false, message: "A hotkey is required." };
  if (!setHotkey(text)) return { ok: false, message: `${text} isn't a supported key.` };
  registeredHotkey = text;
  // The price check key follows the hotkey (priceKey.ts).
  setPriceHotkey(priceAccelerator(text));
  updateTray();
  return { ok: true };
}
function updateTray(): void {
  if (!tray) return;
  const game = detectedGameVersion();
  tray.setToolTip(`poe2c: hover an item and press ${registeredHotkey}${game ? `\nGame ${game}` : ""}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: game ? `Game ${game}` : "Game version not detected", enabled: false },
      ...updateMenu(),
      { label: "Settings", click: () => void openSettings() },
      { label: "Report a problem", click: () => reportFromTray(platform, win, openReport) },
      { label: "Open logs folder", click: () => void shell.openPath(logDir()) },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]),
  );
}
function createTray(): void {
  tray = new Tray(nativeImage.createFromPath(path.join(appDir, "assets", "icon.png")));
  updateTray();
}

ipcMain.on("hide", () => hidePanel());
/** App test only: the height cap main applies, whatever the display says (the page must scroll when main caps lower than it expected). */
let testAreaHeight: number | undefined;
ipcMain.on("resize", (_e, height: number) => {
  if (!win) return;
  const area = screen.getDisplayMatching(win.getBounds()).workArea;
  const h = requestPanelHeight(height, testAreaHeight ?? area.height);
  if (h === undefined) return;
  placePanelWindow(win, panelLeft(), Math.max(area.y, panelTop(h)));
});
if (platform.simulated) registerTestCommand("hotkeys", () => hotkeysNow());
if (platform.simulated) registerTestCommand("panelCap", (c) => ((testAreaHeight = c.arg ? Number(c.arg) / 0.8 : undefined), true));
ipcMain.on("typing", () => {
  typedSincePress = true;
});

// ---------- updates (#94): see updater.ts ----------

ipcMain.on("installUpdate", () => void installNow("button"));
/** The conversation to bring back after an update's restart, found at start; the page takes it once. */
let restoredSession: SavedSession | undefined;
ipcMain.handle("session:restore", () => {
  const s = restoredSession;
  restoredSession = undefined;
  return s ?? null;
});
/** The text in the question box, asked of the page (main doesn't see typing). Empty if the page doesn't answer in time. */
function askDraft(): Promise<string> {
  return new Promise((resolve) => {
    if (!win) return resolve("");
    const done = (text: string): void => {
      clearTimeout(timer);
      ipcMain.removeListener("draft", onDraft);
      resolve(text);
    };
    const onDraft = (_e: unknown, text: unknown): void => done(typeof text === "string" ? text : "");
    const timer = setTimeout(() => done(""), 1500);
    ipcMain.once("draft", onDraft);
    win.webContents.send("draft");
  });
}
/** Right before the installer runs: keep the open conversation and the unsent text. */
async function saveBeforeUpdate(): Promise<void> {
  const text = await askDraft();
  log("sessionSave", { thread: currentThreadId ?? null, chars: text.length });
  await saveSession(app.getPath("userData"), { ...(currentThreadId ? { threadId: currentThreadId } : {}), text });
}

// ---------- the items of a question ----------

/** The page's content, as far as main trusts it: text, and items it has captured. */
function cleanSegs(raw: unknown): Seg[] {
  if (!Array.isArray(raw)) return [];
  const segs: Seg[] = [];
  for (const s of raw) {
    if (s && typeof s === "object" && typeof (s as { t?: unknown }).t === "string") segs.push({ t: (s as { t: string }).t.slice(0, 4000) });
    else if (s && typeof s === "object" && typeof (s as { item?: unknown }).item === "string" && captured.has((s as { item: string }).item)) segs.push({ item: (s as { item: string }).item });
  }
  return normalize(segs);
}

/** The conversation's items as components and tools see them: with their analysis, and a gem as a gem. */
function refItems(): RefItem[] {
  return threadItems.items.map((i): RefItem => {
    const read = i.text ? readCached(i.text) : undefined;
    const at = threadItems.latest.find((l) => l.ref === i.ref)?.at;
    return {
      ref: i.ref,
      name: i.name,
      ...(read?.report ? { report: read.report } : {}),
      ...(read?.gem && i.text ? { gem: { gem: parseGem(i.text), gameVersion: index?.data.gameVersion ?? "" } } : {}),
      ...(at !== undefined ? { at } : {}),
    };
  });
}

/** An item of a thread as the model is told about it: its facts from the text read now, or the facts an older file kept. */
function promptItemOf(item: ThreadItem, at: number): PromptItem {
  const read = item.text ? readCached(item.text) : undefined;
  const facts = read?.facts ?? item.facts ?? `Item: ${item.name} (its text wasn't kept)`;
  return { ref: item.ref, name: item.name, at, facts, compact: read?.compact ?? facts.split("\n").slice(0, 2).join("; ") };
}

/** What a question holds once it is asked: its items, now in the thread with their refs, and the question in the shapes each reader needs. */
interface Asked {
  /** Items as refs, for history. */
  segs: Seg[];
  /** The question as the lists show it ("is [Bramble Needle] better"). */
  q: string;
  /** The question as the model reads it ("is [item1: Bramble Needle] better"). */
  modelQuestion: string;
  /** The items it holds, in order, with when each was copied. */
  held: TurnItem[];
  /** The plain text the player typed, without items. */
  typed: string;
  /** What the model is told about its own items, and (when it has none) about the conversation's latest. */
  own: PromptItem[];
  latest: PromptItem[];
}

/**
 * Take the question's items into the current thread, once, when it is asked: the item an answer on its way is about is fixed here, so an item copied
 * while it arrives changes neither the answer nor what is saved.
 */
function askedWith(segs: Seg[]): Asked {
  const ids = segs.flatMap((s) => (isItem(s) ? [s.item] : [])).filter((id, i, all) => all.indexOf(id) === i);
  const items = ids.map((id) => captured.get(id)!);
  const brought = bringIn(threadItems, items.map((c) => ({ name: c.name, rarity: c.rarity, text: c.text, at: c.at })));
  threadItems = brought.state;
  const refOf = (id: string): { ref: string; name: string } => ({ ref: brought.refs[ids.indexOf(id)]!, name: captured.get(id)!.name });
  const held = items.map((c, i) => ({ ref: brought.refs[i]!, at: c.at }));
  const thread = threadItems.items;
  const promptOf = (t: TurnItem): PromptItem => promptItemOf(thread.find((i) => i.ref === t.ref)!, t.at);
  return {
    segs: mapItems(segs, (id) => refOf(id).ref, (id) => `[${captured.get(id)?.name ?? "item"}]`),
    q: plainText(segs, (id) => captured.get(id)?.name ?? "item"),
    modelQuestion: modelText(segs, refOf),
    held,
    typed: segs.flatMap((s) => (isItem(s) ? [] : [s.t])).join("").replace(/\s+/g, " ").trim(),
    own: held.map(promptOf),
    latest: held.length ? [] : threadItems.latest.map(promptOf),
  };
}

/**
 * The item an action that takes one acts on: of the items in the box, the one added last (copied most recently); with none in the box, the one
 * added last in the latest question that had items. Undefined when there is none, or when it can't be read.
 */
function targetOf(ids: unknown): Captured | undefined {
  const inBox = (Array.isArray(ids) ? ids : []).filter((id): id is string => typeof id === "string").flatMap((id) => captured.get(id) ?? []);
  if (inBox.length) return inBox.reduce((best, c) => (c.at >= best.at ? c : best));
  const ref = addedLast(threadItems.latest);
  const item = threadItems.items.find((i) => i.ref === ref);
  return item?.text ? register(item.text, item.name, item.rarity, threadItems.latest.find((l) => l.ref === ref)?.at ?? platform.now()) : undefined;
}

ipcMain.handle("peek", (_e, ids: unknown) => {
  const c = targetOf(ids);
  const read = c && readCached(c.text);
  if (!c || !read) return null;
  if (read.gem) {
    log("peek", { gem: c.name });
    return { blocks: [], gameVersion: index?.data.gameVersion ?? "", gem: peekGem(c.text) };
  }
  if (!read.report || !index) return null;
  log("peek", { blocks: 1 });
  return { blocks: [itemCard(read.report, { withBest: true })], gameVersion: read.report.gameVersion };
});

ipcMain.on("focus", () => {
  stopCursorWatch();
  platform.rememberGameWindow();
  if (win) platform.focusPanel(win);
});
ipcMain.handle("setBuild", async (_e, text: string) => ({ ok: true, build: await saveBuild(String(text ?? "")) }));
// The renderer's own events and errors.
ipcMain.on("log", (_e, event: string, data?: Record<string, unknown>) => log(`ui:${String(event)}`, data));
/** What the app test's simulated player copied: the test never touches the real clipboard. */
let copiedInTest: string | undefined;
ipcMain.on("copy", (_e, text: string) => {
  if (platform.simulated) copiedInTest = text;
  else clipboard.writeText(text);
  // A Market filter was copied: the next thing the player does is click into the game's search box, so give it focus back now, with the card staying up.
  if (marketPin && win && platform.panelFocused(win)) {
    handingBack = true;
    platform.focusGame();
  }
});
// Source links under answers open in the default browser. Wiki pages and the exchange docs always; a web page only if its
// URL is exactly one attached to the answer on screen or to a saved answer (decision 0021).
ipcMain.on("openLink", (_e, url: unknown) => {
  const attached = attachedUrls(currentSources, ...listThreads().flatMap((t) => t.turns.map((x) => x.sources)));
  if (linkAllowed(url, attached)) void shell.openExternal(url);
  else log("linkRefused", { url: typeof url === "string" ? url.slice(0, 200) : typeof url });
});
ipcMain.on("openSettings", () => sendState({ kind: "settings" }));
ipcMain.handle("setKey", async (_e, key: string, provider?: string) => {
  try {
    const id = provider && isProvider(provider) ? provider : currentModel().provider;
    await setApiKey(id, key, getSettings().openaiBaseUrl);
    return { ok: true };
  } catch (err) {
    log("setKeyFailed", errorInfo(err));
    return { ok: false, message: friendlyAiError(err, true) ?? (err instanceof Error ? err.message : String(err)) };
  }
});
ipcMain.handle("clearKey", async (_e, provider?: string) => {
  await clearApiKey(provider && isProvider(provider) ? provider : currentModel().provider);
  return { ok: true };
});
ipcMain.handle("saveSettings", async (_e, patch: Partial<Settings>) => {
  log("saveSettings", { keys: Object.keys(patch) });
  if (patch.hotkey !== undefined && patch.hotkey !== registeredHotkey) {
    const result = applyHotkey(patch.hotkey);
    if (!result.ok) return { ok: false, message: result.message, settings: getSettings(), aiReady: aiOn() };
  }
  const settings = await saveSettings(patch);
  return { ok: true, settings, aiReady: aiOn() };
});
// The quiet cost line in Settings: what answers cost today and over the last 30 days.
ipcMain.handle("costSummary", async () => formatCostLine(summarizeRecent(await readCosts(costFile()))));
// While recording a new hotkey in settings, the current one must not fire.
ipcMain.on("pauseHotkey", (_e, paused: boolean) => pauseHotkey(paused));
/** Sends the events of one answer to the panel, and keeps the unread-answer and Market-pin state in step. Ignores a question that was left behind. */
/** `qid` is the page's number for the question: every event of its answer carries it, so a late event of an earlier answer is never taken for this one's. */
function answerSender(event: { sender: Electron.WebContents }, id: number, qid?: number) {
  return (payload: { type: string; text?: string; item?: string; sources?: unknown; attribution?: string; components?: Record<string, ComponentData> }) => {
    if (id !== askId) return;
    noteAnswer(payload.type);
    if (payload.type === "start") {
      answerState = "waiting";
      marketPin = false;
    } else if (payload.type === "final") marketPin = Object.values(payload.components ?? {}).some((c) => c.type === "market");
    else if (payload.type === "done" || payload.type === "error") {
      answerState = "unread";
      startReading();
    }
    event.sender.send("answer", qid === undefined ? payload : { ...payload, qid });
  };
}

/** What a price check came to: the text and components to show, and what the trade lookup said (when one ran). */
interface PriceResult {
  text: string;
  components: Record<string, ComponentData>;
  outcome?: PriceOutcome;
  name: string;
  rarity: string;
}

/**
 * The price check of an item as copied: the Market card from the engine alone, and (setting on, decision 0027) a price from the trade site on top.
 * `lookup` is called when a lookup starts, so the page can say so. Undefined when the text is not an item or gem.
 */
async function priceResult(itemText: string | undefined, lookup: () => void): Promise<PriceResult | undefined> {
  const read = itemText ? readCached(itemText) : undefined;
  const report = read?.report;
  const gem = read?.gem && itemText ? parseGem(itemText) : undefined;
  if (!report && !gem) return undefined;
  const name = report ? (report.item.name ?? report.item.baseType) : gem!.name;
  const rarity = report?.item.rarity ?? "Gem";
  let r = report ? priceAnswer(report) : gemPriceAnswer(gem!, index?.data.gameVersion ?? "");
  let outcome: PriceOutcome | undefined;
  // Experimental (decision 0027): with the setting on, a price from the trade site goes on top. Off: nothing is sent anywhere.
  const trade = priceService();
  if (trade && r.components["market:p1"]) {
    lookup();
    const priced = await withEstimate(r, trade);
    r = priced.answer;
    outcome = priced.outcome;
    log("tradePrice", { outcome: priced.outcome?.kind, ...(priced.outcome?.kind === "estimate" ? { used: priced.outcome.estimate.used, searches: priced.outcome.searches } : {}) });
  }
  let text = r.text;
  let components: Record<string, ComponentData> = r.components;
  if (r.currency) {
    // The exchange's rate when it lists the item; otherwise (runes, soul cores, omens...) a search by name (decision 0027).
    const cur = r.currency;
    const c = await priceCurrency(
      r,
      async () => {
        if (platform.simulated) {
          // The app test has no exchange: Divine, Exalted and Chaos Orbs are "listed", anything else is not.
          if (!/^(divine|exalted|chaos)/i.test(cur.name)) throw new Error(`Nobody traded ${cur.name} on the exchange in the last full hour.`);
          return "The exchange isn't available in the app test.";
        }
        return describeRate(await lookupBackends().rates.rate(cur.name, /^exalted/i.test(cur.name) ? "Divine Orb" : "Exalted Orb"), cur.amount);
      },
      trade,
    );
    text = c.text;
    components = c.components;
    if (c.outcome) {
      outcome = c.outcome;
      log("tradePrice", { outcome: c.outcome.kind });
    }
  }
  return { text, components, ...(outcome ? { outcome } : {}), name, rarity };
}

/**
 * A price question typed into a thread ("what's this worth"): the same check, as a turn of that thread. No model, no key.
 */
async function instantPriceCheck(event: { sender: Electron.WebContents }, asked: Asked, question?: string, qid?: number): Promise<void> {
  const id = askId;
  const threadId = currentThreadId!;
  const send = answerSender(event, id, qid);
  send({ type: "start" });
  currentSources = [];
  const target = asked.held.length ? threadItems.items.find((i) => i.ref === asked.held.at(-1)!.ref) : threadItems.items.find((i) => i.ref === addedLast(threadItems.latest));
  const result = await priceResult(target?.text, () => send({ type: "lookup", text: "Checking prices" }));
  if (!result) {
    send({ type: "error", text: "There is no item to price check." });
    return;
  }
  log("priceCheck", { item: result.name, rarity: result.rarity, asked: !!question });
  const { text, components } = result;
  send({ type: "final", text, components });
  log("answer", { priceCheck: true, rows: (components["market:p1"] as MarketCardData | undefined)?.rows.length ?? 0 });
  recordTurn({ id: threadId, items: threadItems.items }, { q: asked.q, a: text, at: Date.now(), ...turnOf(asked), ...(Object.keys(components).length ? { components } : {}) });
  send({ type: "done" });
}

/** What a turn saves of its items: the question with items in place, and which items they are. */
const turnOf = (a: Asked) => (a.held.length ? { segs: a.segs, items: a.held } : {});

/**
 * The price check window (decision 0026, amended): the item under the cursor, checked on its own. Nothing about it is added to a thread or to history;
 * the last few checks are kept apart (priceStore.ts) for a report and for "Ask about this".
 */
async function runPriceView(pid: string, c: Captured): Promise<void> {
  const startedAt = Date.now();
  const send = (e: Omit<PriceEvent, "pid">): void => priceWin?.result({ pid, ...e });
  log("priceCheck", { pid, item: c.name, rarity: c.rarity, view: true });
  try {
    const result = await priceResult(c.text, () => send({ type: "lookup", text: "Checking prices" }));
    if (!result) {
      send({ type: "error", text: "There is no item to price check." });
      return;
    }
    const card = result.components["market:p1"] as MarketCardData | undefined;
    const plain = result.text.replace(/\[\[[^\]]*\]\]/g, "").replace(/\n{3,}/g, "\n\n").trim();
    recordPriceCheck({
      id: pid,
      at: Date.now(),
      startedAt,
      name: result.name,
      rarity: result.rarity,
      itemText: c.text,
      q: `Price check: [${result.name}]`,
      text: result.text,
      ...(Object.keys(result.components).length ? { components: result.components } : {}),
      context: card ? priceContext(card, result.outcome) : plain,
      ...(result.outcome ? { outcome: result.outcome } : {}),
    });
    log("answer", { priceCheck: true, pid, rows: card?.rows.length ?? 0 });
    send({ type: "final", text: result.text, components: result.components });
  } catch (err) {
    log("priceCheckFailed", { pid, ...errorInfo(err) });
    recordPriceCheck({ id: pid, at: Date.now(), startedAt, name: c.name, rarity: c.rarity, itemText: c.text, q: `Price check: [${c.name}]`, text: "", context: "", error: "The price check failed." });
    send({ type: "error", text: "The price check failed." });
  }
}

/**
 * The price check key (Ctrl plus the hotkey, priceKey.ts), pressed in the game: the item under the cursor is price checked in the price check window, one
 * copy keypress as for any press (decision 0005) and nothing else sent. A plain hotkey never fires it and it never fires the hotkey. Over nothing it closes
 * the window if it is open, and does nothing else. The panel and the window are independent: neither opens, closes or moves the other. If the panel has
 * focus the game gets it back first, as for a hotkey press, because the copy keypress must reach the game.
 */
async function onPriceKey(): Promise<void> {
  if (!win || !priceWin || busy) {
    log("priceKeyIgnored", { busy });
    return;
  }
  platform.rememberGameWindow();
  busy = true;
  try {
    const press = ++pressId;
    const focused = panelOpen() && platform.panelFocused(win);
    if (focused) {
      handingBack = true;
      platform.focusGame();
      await sleep(FOCUS_SETTLE_MS);
    }
    const cursor = platform.cursor();
    const text = await platform.copyItem((late) => {
      // The game answered after we stopped waiting: still the same press, and the window is not showing a newer one.
      if (press === pressId) void openPriceCheck(late, cursor);
    }, { ctrlMayBeHeld: true });
    log("priceKey", { item: itemLabel(text) ?? null, window: priceWin.isOpen(), refocus: focused });
    // The panel stays as it was, focus and caret included: the copy only borrowed the game's focus for a moment, as a hotkey press does.
    if (focused && panelOpen()) focusAsk();
    if (!text) {
      priceWin.close();
      return;
    }
    await openPriceCheck(text, cursor);
  } catch (err) {
    log("priceKeyFailed", err instanceof Error ? err : { error: String(err) });
  } finally {
    busy = false;
  }
}

/** Show the price check of an item as copied, beside the cursor: the window opens at once, the result follows. */
async function openPriceCheck(text: string, cursor: { x: number; y: number }): Promise<void> {
  if (!priceWin) return;
  void saveCapture(text);
  const pid = randomUUID().slice(0, 8);
  try {
    const item = readCached(text) ?? readItem(text);
    const c = register(text, item.name, item.rarity, platform.now());
    priceWin.show(cursor, { pid, name: c.name, rarity: c.rarity });
    void refreshFromLog();
    await runPriceView(pid, c);
  } catch (err) {
    log("priceCheckFailed", { pid, ...errorInfo(err) });
    priceWin.show(cursor, { pid, name: "Price check", rarity: "" });
    priceWin.result({ pid, type: "error", text: err instanceof Error ? err.message : "That item couldn't be read." });
  }
}

/** A Copy button in the price check window: the text goes on the clipboard, and the game keeps focus (the window never had it). */
ipcMain.on("pw:copy", (e, text: unknown) => {
  if (e.sender !== priceWin?.contents() || typeof text !== "string") return;
  if (platform.simulated) copiedInTest = text;
  else clipboard.writeText(text);
});

/**
 * "Ask about this" in the price check window: a new thread with the item and the price check as its first turn (what the player saw, and for the model the
 * card and the app's result), so a question can follow. The turn is saved with that first question, not before. The panel opens on it and takes focus, as
 * for a hotkey press, and the window closes: it has become a thread.
 */
ipcMain.on("pw:askAbout", (e, pid: unknown) => {
  if (e.sender !== priceWin?.contents()) return;
  const rec = getPriceCheck(typeof pid === "string" ? pid : undefined);
  if (!rec || !win) return;
  // A draft in the box stays with the thread it was typed in: the panel parks it under that thread's id.
  win.webContents.send("parkDraft", currentThreadId ?? null);
  startFreshThread();
  const threadId = newThreadId();
  currentThreadId = threadId;
  const c = rec.itemText ? register(rec.itemText, rec.name, rec.rarity, platform.now()) : undefined;
  const brought = c ? bringIn(threadItems, [{ name: c.name, rarity: c.rarity, text: c.text, at: c.at }]) : undefined;
  if (brought) threadItems = brought.state;
  const ref = brought?.refs[0];
  const turn: HistoryTurn = {
    q: rec.q,
    a: rec.text,
    at: Date.now(),
    ...(rec.components && Object.keys(rec.components).length ? { components: rec.components } : {}),
    ...(rec.context ? { context: rec.context } : {}),
    ...(ref && c ? { segs: [{ t: "Price check: " }, { item: ref }] satisfies Seg[], items: [{ ref, at: c.at }] } : {}),
  };
  pendingSeed = { threadId, turn };
  log("priceAskAbout", { pid: rec.id, item: rec.name });
  // The panel opens on a new thread (the page lets go of the last one), then gets the seeded one, and takes focus as a hotkey press does.
  sendState({ kind: "ask", fresh: true });
  win.webContents.send("seedThread", { turn, items: threadItems.items, info: c ? infoOf(c) : null });
  syncMarketPin();
  showPanel(true);
  priceWin?.close();
});

ipcMain.on("ask", async (event, raw: unknown, qid?: number) => {
  const segs = cleanSegs(raw);
  if (!segs.length) return;
  currentThreadId ??= newThreadId();
  const threadId = currentThreadId;
  const asked = askedWith(segs);
  // A thread started from a price check keeps that first turn in memory until a question is asked in it.
  if (pendingSeed?.threadId === threadId) {
    recordTurn({ id: threadId, items: threadItems.items }, pendingSeed.turn);
    pendingSeed = undefined;
  }
  // A question that is only a price question, about one item, never needs the model.
  const candidates = asked.held.length ? asked.held.map((h) => h.ref) : threadItems.latest.map((l) => l.ref);
  if (candidates.length === 1 && isPriceQuestion(asked.typed)) return instantPriceCheck(event, asked, asked.typed, qid);
  const question = asked.modelQuestion;
  const id = askId;
  const send = answerSender(event, id, qid);
  send({ type: "start" });
  currentSources = [];
  const started = Date.now();
  const names = [...asked.own, ...asked.latest].map((i) => i.name);
  log("ask", { question: question.slice(0, 120), thread: threadId, items: asked.held.length, latest: asked.latest.length });
  try {
    // Where the player is, from the log as it is now (decision 0023).
    await refreshFromLog();
    const place = currentPlace(getProfile()?.character?.name);
    log("place", { id: place?.id ?? null, level: place?.level ?? null });
    // The item's name and base type are weaker search hints beside the question itself.
    const textsOf = (refs: string[]) => refs.flatMap((r) => threadItems.items.find((i) => i.ref === r)?.text ?? []);
    // A gear review (src/engine/loadout) searches on what it found short, and a question with several items on its own words: item names and
    // classes would match pages of their own (four charms, a unique) and none about the question.
    const earlier = contextTurns(getThread(threadId), promptItemOf);
    const readOf = (ref: string): ReviewItem => {
      const t = threadItems.items.find((i) => i.ref === ref)!;
      return { ref, name: t.name, ...(t.text && readCached(t.text)?.report ? { report: readCached(t.text)!.report } : {}) };
    };
    const review = index
      ? reviewFor({ held: asked.held.map((h) => readOf(h.ref)), thread: threadItems.items.map((i) => readOf(i.ref)), question: asked.typed, previous: earlier.filter((t) => t.role === "user").map((t) => t.content), build: getProfile()?.build, level: getProfile()?.character?.level, place: place && { act: place.act, level: place.level }, index, tables: gameTables() })
      : undefined;
    // Which passives fit the build when the question asks, and which modifiers of the attached items the build rules out (decision 0029).
    const buildFacts = buildFactsFor({
      tables: gameTables(),
      profile: getProfile(),
      question: asked.typed || question,
      prior: earlier.filter((t) => t.role === "user").map((t) => t.content),
      items: [...new Set([...asked.own, ...asked.latest].map((i) => i.ref))].map((ref) => readOf(ref)),
    });
    if (buildFacts) log("buildFacts", { chars: buildFacts.length });
    const crowded = asked.held.length >= 4;
    let terms = review || crowded ? [] : textsOf((asked.held.length ? asked.held : threadItems.latest).slice(0, 3).map((h) => h.ref)).flatMap(itemTerms);
    if (!terms.length && !review && !crowded) terms = names.slice(0, 3);
    terms = [...terms, ...(review?.searchTerms ?? []), ...placeHint(asked.typed || question, place)];
    // A review searches on its own words and the top problem ("Resistance"): the question alone ("any glaring fixes?") names nothing.
    const searchText = review ? `${asked.typed} ${review.searchTerms.join(" ")}`.trim() : crowded ? asked.typed || question : question;
    const gameVersion = detectedGameVersion() ?? index?.data.gameVersion;
    // Wiki pages older than the current patch get the notes' newer entries beside them; questions about changes also search the notes (decision 0024).
    // A short follow-up is searched together with what the conversation is about (src/answer/followUp.ts).
    const hints = followUpHints({ question: searchText, previous: earlier.filter((t) => t.role === "user").map((t) => t.content), tables: gameTables(), search: wikiSearchEngine(), itemNames: names.slice(0, 3) });
    const wiki = wikiContextFor(searchText, [...terms, ...hints.terms], patchCorrections(getPatchNotes(), gameVersion), hints.followUp);
    const patchNotes = patchNotesContext(getPatchNotes(), question);
    // The items the player holds (and, in a follow-up, the ones from the last question that had items) bring their descriptions and the game's definitions of the terms they use.
    const heldTexts = review || crowded ? [] : textsOf((asked.held.length ? asked.held : threadItems.latest).slice(0, 3).map((h) => h.ref));
    let gameData = gameContextFor(searchText, hints.prior, heldTexts);
    // A Forgemark item and a rare or magic item: what the Forgemark could become, worked out in code from the modifier data (src/answer/forgemark.ts).
    const forged = forgemarkFacts({ question: searchText, prior: hints.prior, itemTexts: heldTexts, tables: gameTables(), index });
    if (forged) gameData = { text: `${gameData?.text ?? ""}${gameData ? "\n\n" : ""}${forged}`, entries: gameData?.entries ?? [], version: gameData?.version ?? gameTables()?.gameVersion ?? "" };
    log("wiki", { pages: wiki?.sources.map((s) => s.title) ?? [], gameData: gameData?.entries.map((e) => e.name) ?? [], notes: isChangeQuestion(question) ? (patchNotes ? "searched" : "none") : "skipped" });
    if (!aiOn()) {
      const dataSource = gameData ? [{ title: `Game data ${gameData.version}`, url: "" }] : [];
      if (wiki || gameData) send({ type: "sources", sources: [...dataSource, ...(wiki?.sources ?? [])], attribution: wiki?.attribution });
      // No AI key: show what the game data holds on a name in the question, else the best wiki excerpt itself.
      send({ type: "delta", text: gameData?.text ?? wiki?.excerpt ?? "Nothing on the wiki or in the game data matched that." });
      send({ type: "done" });
      return;
    }
    const items = refItems();
    // Refs are never shown: streamed text names the items too, holding back a ref that isn't whole yet.
    const streamer = refStreamer(threadItems.items.map((i) => ({ ref: i.ref, name: i.name })));
    const refs = threadItems.items.length === 1 ? threadItems.items[0]!.ref : undefined;
    const pick = (ref?: string) => pickItem(items, threadItems.latest.map((l) => l.ref), addedLast(threadItems.latest), ref);
    const options = {
      items: asked.own,
      latest: asked.latest,
      alias: refs,
      now: platform.now(),
      history: earlier,
      question,
      review: review?.facts,
      reviewCard: review?.card,
      reviewLead: review?.lead,
      reviewNames: review?.names,
      wiki: wiki?.text,
      patchNotes,
      gameData: gameData && { text: gameData.text, version: gameData.version },
      character: characterText(getProfile()),
      buildFacts,
      compatNote: compatPromptNote(),
      place: place && placeLine(place, Date.now()),
      gameVersion,
      refNames: threadItems.items.map((i) => ({ ref: i.ref, name: i.name })),
      onText: (delta: string) => {
        const shown = streamer.push(delta);
        if (shown) send({ type: "delta", text: shown });
      },
      onLookup: (label: string) => {
        streamer.reset();
        send({ type: "lookup", text: label });
      },
      refLookup: makeRefLookup(items),
      index,
      item: pick,
    };
    // In the app test the model is a script; this branch can't run otherwise (testAiOn is only set by a test command).
    // The model names the pages it used on a last line (shown as links) and places components; both are resolved here.
    let finished;
    if (platform.simulated && testAiOn()) {
      const raw = await scriptedAnswer(buildMessages(options), options.onText);
      const cards = new Map<string, MarketCardData>();
      const level = () => getProfile()?.character?.level;
      const call = takeMarketCall();
      let priced = false;
      let lastEstimate: ReturnType<typeof estimateInResult>;
      if (call && index) {
        const { __price, ...input } = call;
        const facts = __price ? await runPriceCheck({ index, level, cards, item: pick, estimate: tradeEstimate }, undefined, input.item) : runMarketTool({ index, level, cards, item: pick }, input);
        log("marketFilters", { facts: facts.length, price: !!__price });
        priced = !!__price;
        lastEstimate = __price ? estimateInResult(facts) : undefined;
      }
      finished = finishAnswer(raw, options.refLookup, (marker, why) => log("componentDropped", { marker, why }), [], undefined, undefined, cards);
      finished.text = nameRefs(finished.text, options.refNames);
      const rest = streamer.flush();
      if (rest) send({ type: "delta", text: rest });
      // As in answer(): after a price check the app knows no prices, so judgements of worth are left out.
      const card = [...cards.values()].find((c) => c.name);
      if (priced && card) finished.text = withoutValueJudgements(finished.text, lastEstimate?.headline || priceHeadline(card), lastEstimate);
    } else finished = await ask(options);
    const { text: answer, sources, components } = finished;
    send({ type: "final", text: answer, components });
    currentSources = sources;
    // The wiki's licence line appears only when a wiki page is among the sources (not for the exchange docs or a web page).
    if (sources.length) send({ type: "sources", sources, attribution: sources.some((s) => s.url.startsWith(`${WIKI_BASE}/`)) ? WIKI_ATTRIBUTION : "" });
    log("answer", { ms: Date.now() - started, chars: answer.length, stale: id !== askId });
    // Saved to its own thread even if the player has since started another: only the panel forgets it.
    recordTurn({ id: threadId, items: threadItems.items }, { q: asked.q, a: answer, at: Date.now(), ...turnOf(asked), ...(place?.name ? { area: place.name } : {}), ...(Object.keys(components).length ? { components } : {}), ...(sources.length ? { sources } : {}) });
    send({ type: "done" });
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const friendly = friendlyAiError(err);
    const hint = !friendly && /api key|authentication|credential|401/i.test(raw) ? " Check your API key in Settings." : "";
    log("askFailed", { ms: Date.now() - started, ...errorInfo(err) });
    send({ type: "error", text: (friendly ?? raw) + hint });
  }
});

// Question history: threads are saved in history.json; the renderer lists and resumes them over IPC.
ipcMain.handle("history:threads", () => listThreads());
/**
 * Ctrl+N, the "New" control and Down past the newest thread: the conversation ends. Returns the items copied during this opening (the page keeps those that are still in
 * its box, as the box's whole content); the thread starts with no items.
 */
ipcMain.handle("thread:new", () => {
  log("newThread", { fresh: freshIds.size });
  startFreshThread();
  return [...freshIds];
});
/** Up and Down between threads: which one is on screen and the saved ones, most recently updated first. */
ipcMain.handle("history:nav", () => ({ current: currentThreadId ?? null, ids: listThreads().map((t) => t.id) }));
/** A thread is picked in History: it is resumed, with its items (older ones too), and the page gets it to draw. */
ipcMain.handle("history:resume", (_e, id: string) => {
  const thread = getThread(id);
  if (!thread) return null;
  dropAnswer();
  currentThreadId = thread.id;
  threadItems = itemsOf(thread);
  syncMarketPin();
  return thread;
});

/** `npm run demo`: show a sample item and save a screenshot of the panel to captures/demo.png. */
async function runDemo(w: BrowserWindow): Promise<void> {
  const { RARE_SWORD_ADVANCED } = await import("../engine/item/fixtures");
  if (!index) return;
  sendState({ kind: "ask" });
  captureItem(RARE_SWORD_ADVANCED);
  w.removeAllListeners("blur");
  w.center();
  w.showInactive();
  w.webContents.send("reveal", { x: 0, y: 0 }, "top");
  await new Promise((r) => setTimeout(r, 800));
  const image = await w.webContents.capturePage();
  await mkdir(capturesDir, { recursive: true });
  await writeFile(path.join(capturesDir, "demo.png"), image.toPNG());
  console.log(`Saved ${path.join(capturesDir, "demo.png")}`);
  if (process.argv.includes("--settings")) {
    sendState({ kind: "settings" });
    await new Promise((r) => setTimeout(r, 400));
    await writeFile(path.join(capturesDir, "demo-settings.png"), (await w.webContents.capturePage()).toPNG());
  }
  if (process.argv.includes("--exit")) app.quit();
}

const displaySizes = () => screen.getAllDisplays().map((d) => ({ width: d.size.width, height: d.size.height, scale: d.scaleFactor }));

app.whenReady().then(async () => {
  log("start", { version: app.getVersion(), packaged: app.isPackaged, electron: process.versions.electron, windows: os.version(), osRelease: os.release(), arch: os.arch(), displays: displaySizes(), userData: app.getPath("userData") });
  for (const event of ["display-added", "display-removed", "display-metrics-changed"] as const) screen.on(event as "display-added", () => log("displays", { event, displays: displaySizes() }));
  // The seed marker holds the version that ran last: read it before seedData writes this one.
  if (paths.seedDir) noteStart(await lastRunVersion(paths.dataDir));
  if (paths.seedDir) {
    const copied = await seedData(paths.seedDir, paths.dataDir, app.getVersion());
    if (copied.length) console.log(`Seeded ${copied.join(", ")} from the installer.`);
  }
  await Promise.all([loadStoredKeys(), loadSettings(), loadHistory(), loadPriceChecks(), loadProfile(), loadWikiIndex(), loadGameTables(), loadNotes()]);
  // The wiki pages of gems the game can't give any more stay out of search results unless a question names them (decision 0022).
  whenTablesLoaded((t) => wikiSearchEngine()?.setRemoved(t?.removedEntries() ?? []));
  restoredSession = await takeSession(app.getPath("userData"), (id) => !!getThread(id));
  if (restoredSession) log("sessionRestore", { thread: restoredSession.threadId ?? null, chars: restoredSession.text.length });
  initTrade();
  void refreshFromLog();
  await refreshGameVersion();
  win = createWindow();
  watchPanel(win);
  priceWin = createPriceWindow(platform, appDir);
  registerReport(platform, () => currentThreadId);
  const hotkey = applyHotkey(getSettings().hotkey);
  if (!platform.simulated) createTray();
  // Both only count while the game or the panel is the active window; the keys work normally everywhere else.
  const inUse = () => platform.gameIsForeground() || platform.panelFocused(win);
  platform.startInput(
    inUse,
    () => void onHotkey(),
    // The game still receives the key.
    () => {
      // Esc in the game usually closes the Market: the card has done its job.
      if (marketPin && panelOpen() && inUse()) {
        log("escape", { market: true });
        hidePanel();
        return;
      }
      if (priceWin?.isOpen() && inUse()) {
        log("escape", { priceWindow: true });
        priceWin.close();
      }
    },
    () => void onPriceKey(),
  );
  startCompanionIcon({ platform, panel: () => win, inputs: () => ({ answer: answerState, panelOpen: panelOpen() }), inUse, toggle: toggleFromIcon, panelMoved: (origin, height) => {
    setPanelOrigin(origin, height);
    win?.webContents.send("reveal", panelOrigin, panelAnchor);
  } });
  log("ready", { hotkey: registeredHotkey, ok: hotkey.ok, threads: listThreads().length, game: detectedGameVersion() ?? null, logs: logDir() });
  console.log(hotkey.ok ? `Ready. In PoE2, hover an item and press ${registeredHotkey}.` : `Hotkey problem: ${hotkey.message} Change it in Settings (tray icon).`);
  try {
    index = await loadGameData();
    if (!platform.simulated) {
      void refreshGameData();
      void refreshGameTables();
    }
  } catch (err) {
    console.error("Failed to load game data:", err);
    log("gameDataFailed", err instanceof Error ? err : { error: String(err) });
  }
  if (platform.simulated) startTestControl(win, () => ({ clickable: panelVisible && panelClickable, open: panelOpen(), winOpacity: win!.getOpacity(), copied: copiedInTest }));
  else {
    onSecondStart(() => {
      log("secondStart");
      if (win && !panelOpen()) openAsk(true);
    });
    startAutoUpdate(
      { panelOpen, answering: () => busy || answerState === "waiting", gameRunning: () => platform.gameIsRunning(), now: () => platform.now(), beforeInstall: saveBeforeUpdate },
      updateTray,
    );
    startNotesUpdates(detectedGameVersion);
  }
  log("started");
  if (process.argv.includes("--demo")) {
    if (win.webContents.isLoading()) win.webContents.once("did-finish-load", () => void runDemo(win!));
    else void runDemo(win);
  }
});

app.on("will-quit", () => {
  log("quit");
  platform.stopInput();
});
app.on("window-all-closed", () => {
  /* keep running in the tray */
});
