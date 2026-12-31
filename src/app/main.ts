import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, screen, session, shell, Tray } from "electron";
import { onSecondStart } from "./singleInstance"; // first: a second copy exits before it starts anything
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { analyzeItem, type ItemReport } from "../engine/analyze";
import { buildFactsFor } from "../answer/buildAdvice";
import { itemTerms, makeRefLookup, pickItem, type RefItem } from "../answer/context";
import type { PromptItem } from "../answer/prompt";
import { nameRefs, refStreamer } from "../answer/refNames";
import { finishAnswer, withDocuments, withMarkers } from "../answer/pipeline";
import { runDocTool, type DocBackend } from "../answer/docsTool";
import { applyPlayerEdit, stateForModel, type Doc, type PlayerEdit } from "../engine/docs";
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
import { isProvider, PROVIDER_NAMES } from "../answer/models";
import { compactReport, summarizeReport } from "../engine/summary";
import { WIKI_ATTRIBUTION } from "../engine/wiki/context";
import { WIKI_BASE } from "../engine/wiki/types";
import { attachedUrls, linkAllowed } from "./links";
import { ask, aiConfigured, buildMessages, costFile, currentModel, startMemoryExtraction } from "./ai";
import { needsSetup, usableModelId } from "./setup";
import { clearApiKey, hasCredentials, loadStoredKeys, setApiKey } from "./keys";
import { compatPromptNote, compatReport, dataLagsGame, detectedGameVersion, refreshGameVersion, setDataRefreshing, setDataVersion } from "./compat";
import { AutoHide, distanceToAny } from "./autoHide";
import { DocPanel, testArea } from "./docPanel";
import { addedLast, bringIn, contextTurns, itemsOf, noItems, questionForModel, type ThreadItem, type ThreadItems, type TurnItem } from "./history";
import { isItem, mapItems, modelText, normalize, plainText, type ItemInfo, type Seg } from "./question";
import { getDocs, getThread, listThreads, loadHistory, newThreadId, putDocs, recordTurn } from "./historyStore";
import { pauseHotkey, setHotkey } from "./hotkey";
import { currentPlace } from "./place";
import { factsForGem, getProfile, loadProfile, peekGem, refreshFromLog } from "./profile";
import { currentCharacter, forget, getMemory, loadMemory, memoryOn, memoryScreen, playAs, promptMemory, setMemory, syncCharacter, type ForgetRequest } from "./memory";
import { classInfoFrom } from "../answer/memoryPlaces";
import { autoSave, correctMemoryClaims, describeChanges, memoryRefs, mergedUndo, newChanges, rememberedBaseline, runMemoryTool, type MemoryBackend } from "../answer/memoryTools";
import { buildLine, rememberedSkills, undoRemember, type UndoRemember } from "../engine/memory";
import { paths } from "./paths";
import { realPlatform } from "./platform";
import { registerTestCommand, scriptedAnswer, setVisibleRectProvider, startTestControl, takeMarketCall, testPlatform, registerSideWindow, takeDocCall, setFilterFacts, takeFilterCall, takeMemoryCall } from "./testPlatform";
import { isComparison, runMarketTool, runPriceCheck, runPriceCompare, runFilterTool, type FilterBackend } from "../answer/tools";
import { filterSource } from "./gameFolder";
import { gemPriceAnswer, gemPriceCheck, isPriceQuestion, priceCheck, rankEntries, rankingRequest, rankingText, showRanking, withRanking, type RankEntry, type RankingShown, namedAnswer, nameCheck, nameContext, priceAnswer, priceHeadline, priceRequestName, priceTargets, withoutValueJudgements } from "../engine/market";
import { describeRate } from "../engine/exchange";
import { priceCurrency, withEstimate } from "../engine/trade/answer";
import { estimateInResult, type PriceOutcome } from "../engine/trade/service";
import { initTrade, priceService, testCategoryPrices, testExchange, tradeEstimate } from "./trade";
import type { Category, InstantPrice, ItemCheck, MarketCardData } from "../engine/market";
import type { CategoryPrices } from "../engine/exchange";
import { lastRunVersion, seedData } from "./seed";
import { getSettings, loadSettings, saveSettings, type Settings } from "./settings";
import { installNow, noteStart, noticeSeen, startAutoUpdate, updateMenu, updateView } from "./updater";
import { saveSession, takeSession, type SavedSession } from "./resumeSession";
import { checkPanelDrift, panelSize, panelVisibleHeight, panelVisibleRect, placePanelWindow, requestPanelHeight, setPanelWindowHeight } from "./panelSize";
import { iconBounds, noteAnswer, panelArea, panelGrowsUp, panelPlacementNow, panelRoom, panelSpot, startCompanionIcon, stopCompanionIcon } from "./companionIcon";
import { loadWikiIndex, lookupBackends, wikiContextFor, wikiSearchEngine } from "./wiki";
import { getPatchNotes, loadNotes, startNotesUpdates } from "./patchNotes";
import { isChangeQuestion, patchCorrections, patchNotesContext } from "../answer/patchNotes";
import { testMode } from "./testMode";
import type { PressKind } from "./press";
import { armAtKeydown } from "./voice/arm";
import { registerVoice } from "./voice/ipc";
import { installCrashLogging, log, logDir } from "./log";
import { errorInfo } from "./report/errorInfo";
import { friendlyAiError } from "./aiErrors";
import { registerReport, reportFromTray, watchPanel } from "./report/flow";

installCrashLogging();

const platform = testMode() ? testPlatform : realPlatform;
/** The player's item filter, read from the game's settings folder when a question asks (decision 0033). */
const gameFilter = filterSource(platform.simulated);


let win: BrowserWindow | undefined;
/** The document panel beside the main panel (decision 0031). */
let docPanel: DocPanel | undefined;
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

/** App test only: every setBounds of the panel with its time, so a test can show the sequence a change makes (how many, which edge moves). */
const boundsLog: Array<{ t: number; x: number; y: number; width: number; height: number }> = [];
function recordBounds(w: BrowserWindow): void {
  const real = w.setBounds.bind(w);
  w.setBounds = ((b: Electron.Rectangle, animate?: boolean) => {
    boundsLog.push({ t: Math.round(performance.now() * 10) / 10, x: b.x, y: b.y, width: b.width, height: b.height });
    return real(b, animate);
  }) as typeof w.setBounds;
  registerTestCommand("boundsLog", (c) => (c.arg === "clear" ? ((boundsLog.length = 0), true) : [...boundsLog]));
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
  if (platform.simulated) recordBounds(w);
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
    if (ours || marketPin) return;
    // With the document panel up, focus moving to it is not the player leaving: look again a moment later, when it has focus.
    if (docPanel?.isOpen()) leftBothWindows();
    else hidePanel(false);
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

/** Neither the panel nor the document panel has focus a moment after one lost it: the player went back to the game. */
function leftBothWindows(): void {
  setTimeout(() => {
    if (!panelVisible || handingBack || marketPin || !win) return;
    if (platform.panelFocused(win) || docPanel?.focused()) return;
    hidePanel(false);
  }, 80);
}

/** The panel and the document panel beside it, as one area. */
const panelAreas = (): Array<{ x: number; y: number; width: number; height: number }> => [panelVisibleRect(panelGrowsUp()), ...(docPanel?.bounds() ? [docPanel.bounds()!] : [])];

/** Is the panel open (opaque and clickable)? The window itself is always shown. */
function panelOpen(): boolean {
  return panelVisible;
}

/**
 * Lay the panel window out beside the companion icon, as tall as the room allows, and tell the page which point and edge it opens from. This is the only
 * time the window changes size or place while the panel is open: when the room itself changes (the panel opens, the icon moves, the display or its scale
 * changes). The visible box inside it grows and shrinks with the page's CSS, pinned to the edge nearest the icon, and never resizes the window.
 */
function layoutPanel(opening = false): void {
  if (!win) return;
  setPanelWindowHeight(testAreaHeight ?? panelArea().height, panelRoom());
  const { width, height } = panelSize();
  const spot = opening ? panelSpot(width, height) : panelPlacementNow(width, height);
  placePanelWindow(win, spot.x, spot.y);
  // The origin is a point of the visible box (which is pinned to the window's edge nearest the icon), not of the window.
  const visible = panelVisibleHeight();
  const up = panelGrowsUp();
  setPanelOrigin({ x: spot.origin.x, y: Math.min(Math.max(spot.origin.y - (up ? height - visible : 0), 0), visible) }, visible);
}
const placePanel = (): void => layoutPanel(true);

/**
 * The panel window ignores the mouse outside the visible box, so the game gets clicks and the wheel there: the page tells main when the cursor is over the
 * box (a forwarded mouse move shows it even while the window ignores the mouse), and main stops ignoring it only then.
 */
let capturing = false;
let mouseIgnoring = true;
function applyMouse(): void {
  if (!win) return;
  mouseIgnoring = !(panelVisible && panelClickable && capturing);
  if (panelVisible && panelClickable) win.setIgnoreMouseEvents(mouseIgnoring, { forward: true });
  else win.setIgnoreMouseEvents(true);
}
ipcMain.on("capture", (e, on: unknown) => {
  if (!win || e.sender !== win.webContents) return;
  capturing = on === true;
  applyMouse();
});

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
  panelClickable = clickable;
  capturing = false;
  applyMouse();
  win.setOpacity(1);
  if (!win.isVisible()) platform.present(win);
  if (!wasOpen) win.webContents.send("reveal", panelOrigin, panelAnchor);
  // The document panel comes back only if it was open when the panel closed, on the same conversation.
  if (!wasOpen) docPanel?.restore();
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
  const hadFocus = platform.panelFocused(win) || !!docPanel?.focused();
  docPanel?.conceal();
  capturing = false;
  applyMouse();
  win.webContents.send("conceal");
  closeTimer = setTimeout(() => {
    closeTimer = undefined;
    if (!panelVisible && win && !win.isDestroyed()) win.setOpacity(0);
  }, CLOSE_MS + 40);
  if (hadFocus && returnFocus) platform.focusGame();
}

function startCursorWatch(): void {
  stopCursorWatch();
  watchTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !panelVisible || platform.panelFocused(win) || docPanel?.focused() || !autoHide || marketPin) return;
    const cursor = platform.cursor();
    const panel = panelAreas();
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

/** No provider has a key yet: setup is all the panel offers (decision 0035). */
const setupNeeded = (): boolean => needsSetup(hasCredentials);

/** Move off a model whose provider has no key when another provider has one (after loading, or removing a key). */
async function adoptUsableModel(): Promise<void> {
  const model = usableModelId(getSettings().model, hasCredentials);
  if (model !== getSettings().model) await saveSettings({ model }).catch((err: unknown) => log("saveSettingsFailed", errorInfo(err)));
}

/** What the panel needs to know after a change to the AI settings or a key. */
const aiState = () => ({ settings: getSettings(), aiReady: aiConfigured(), needsSetup: setupNeeded() });

function sendState(state: { kind: string } & Record<string, unknown>): void {
  log("state", { kind: state.kind, ...(typeof state.message === "string" ? { message: state.message } : {}) });
  win?.webContents.send("state", { ...state, ...aiState(), models: listModels(), memoryWho: currentCharacter()?.name ?? "", ...(platform.simulated ? { fakeMic: true } : {}), ...(voiceKeepDir() ? { keepVoice: true } : {}), compatNotice: compatReport().notice, update: updateView() });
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
  if (setupNeeded()) return openSetup();
  if (fresh) startFreshThread();
  sendState({ kind: "ask", ...(fresh ? { fresh: true } : {}) });
  syncMarketPin();
  showPanel(focus, focus);
}

/** The setup view, focused: the player types or pastes a key into it. */
function openSetup(): void {
  sendState({ kind: "setup" });
  showPanel(true);
}

/**
 * At launch with no key, setup opens by itself, so a new player needn't find the hotkey first. Over the game it takes no focus and stays
 * until it is clicked or closed (moving the cursor doesn't dismiss it); otherwise it opens focused, as a second launch does.
 */
function openSetupAtStart(): void {
  if (!setupNeeded() || panelOpen()) return;
  const overGame = platform.gameIsForeground();
  log("setupAtStart", { overGame });
  if (!overGame) return openSetup();
  platform.rememberGameWindow();
  sendState({ kind: "setup" });
  showPanel(false);
  stopCursorWatch();
}

/**
 * The conversation on screen ends and the next question starts a thread of its own (saved only once something is asked). An answer still on its way is
 * saved to its own thread and never reaches the panel again.
 */
function startFreshThread(): void {
  pendingUndo = undefined;
  dropAnswer();
  currentThreadId = undefined;
  threadItems = noItems();
  docPanel?.followThread();
}

/** The question box holds an unsent draft (the page says when it changes). Session only: it isn't kept across a restart. */
let boxHasDraft = false;
ipcMain.on("boxDraft", (_e, has: unknown) => {
  boxHasDraft = has === true;
});

/** The box takes focus: from here on, typing goes into it. */
function focusAsk(): void {
  showPanel(true);
  // Windows sometimes refuses to hand focus over; a remote diagnosis would otherwise never know. Not when the game has focus on purpose:
  // another press since (pressing the hotkey over item after item hands focus to the game for each copy), a copy in progress, or a hand-back.
  const press = pressId;
  setTimeout(() => {
    if (press !== pressId || busy || handingBack) return;
    if (panelOpen() && win && !win.isDestroyed() && !platform.panelFocused(win)) log("focusPanelFailed", { gameActive: platform.gameIsForeground() });
  }, 400);
}

/** Development only: a folder every voice recording is saved to, to measure the speech engine on real ones. Never in an installed app. */
const voiceKeepDir = (): string | undefined => (app.isPackaged ? undefined : process.env.POE2C_VOICE_KEEP || undefined);

let pressId = 0;
/** The latest press opened (or kept) the question box, so holding it on records. */
let pressCanTalk = false;
/** When the latest such press went down. */
let pressedAt = 0;
/** A hold is recording: the release stops it. */
let talking = false;
const sendVoice = (command: "arm" | "discard" | "start" | "stop", at?: number): void => win?.webContents.send("voice", command, at);
function startTalking(): void {
  if (!pressCanTalk || !panelOpen() || !win) return;
  talking = true;
  log("voiceHold");
  sendVoice("start", pressedAt);
}
function stopTalking(): void {
  if (!talking) return;
  talking = false;
  sendVoice("stop");
}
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
const cursorOverPanel = (): boolean => !!win && distanceToAny(panelAreas(), platform.cursor()) === 0;

/**
 * The app's one hotkey (decision 0016, amended by #86):
 * - closed: the question box opens at once, where the player left it (without focus, the game still has to receive the copy), then takes focus
 *   when the copy is done. Over an item the box gets it as a token at the caret; the conversation stays.
 * - the panel has focus and the cursor is over it: close it.
 * - the panel has focus and the cursor is elsewhere: focus goes to the game, the press waits `FOCUS_SETTLE_MS`, copies once, and the box takes
 *   focus again with its caret as it was. An item is added; nothing under the cursor closes the panel. The blur of handing focus over isn't the player leaving.
 * - over a Market card: the panel is up already; over nothing the press closes it, over an item it adds the item.
 * A press during a copy is ignored, never queued. One copy keypress per press (decision 0005).
 * Holding the key on records a spoken question into the box (decision 0034); `kind` says which the press was. A tap does all of the above unchanged.
 */
async function onHotkey(kind: Promise<PressKind>): Promise<void> {
  pressCanTalk = false;
  const ctx = { panelOpen: panelOpen(), focused: platform.panelFocused(win), busy };
  if (!win || busy) {
    log("hotkeyIgnored", ctx);
    return;
  }
  log("hotkey", ctx);
  platform.rememberGameWindow();
  logGameWindow();
  // Nothing to copy an item for until there is a model: the press only opens and closes setup.
  if (setupNeeded()) {
    if (panelOpen() && platform.panelFocused(win)) hidePanel();
    else openSetup();
    return;
  }
  const focused = panelOpen() && platform.panelFocused(win);
  if (focused && cursorOverPanel()) {
    hidePanel();
    return;
  }
  // Every press that opens the panel starts a new thread (Up then brings the last one back).
  // Two exceptions: an answer not yet seen (still on its way, or finished while the panel was closed and not read), and an unsent draft (text or items):
  // then the panel reopens on the same thread, with the question and its progress or answer, and the draft as it was.
  const fresh = !panelOpen() && answerState === "none" && !boxHasDraft;
  if (!panelOpen()) log("openFresh", { fresh, unseenAnswer: answerState !== "none", draft: boxHasDraft });
  busy = true;
  pressCanTalk = true;
  pressedAt = Date.now();
  try {
    const started = Date.now();
    const press = ++pressId;
    typedSincePress = false;
    if (focused) {
      armAtKeydown(getSettings().voiceUsed === true, pressedAt, kind, sendVoice);
      // The game has to be the active window when the copy keypress is sent.
      handingBack = true;
      platform.focusGame();
      await sleep(FOCUS_SETTLE_MS);
    }
    // With a Market card up the panel is up already: it stays as it is until the copy says whether to close it.
    const pinned = marketPin && panelOpen();
    if (!pinned && !focused) openAsk(false, fresh);
    // After the panel's new state: a new thread lets go of any recording.
    if (!focused) armAtKeydown(getSettings().voiceUsed === true, pressedAt, kind, sendVoice);
    const text = await platform.copyItem((late) => void onLateItem(late, press));
    log("capture", { item: itemLabel(text) ?? null, ms: Date.now() - started, pinned, refocus: focused });
    if (!text) log("captureEmpty", { ms: Date.now() - started, gameActive: platform.gameIsForeground() });
    // Nothing under the cursor closes a panel that was already up, unless the key is being held: the player is about to talk to it.
    if (!text && (pinned || focused) && (await kind) === "tap") {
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
/**
 * The page's height request: the height of the visible box. Nothing is resized (the window is as tall as the room allows, see layoutPanel): main only
 * keeps its own idea of where the visible box is, for hit-testing, auto-hide and a docked side panel.
 */
ipcMain.on("resize", (_e, height: number) => {
  requestPanelHeight(height);
});
if (platform.simulated) {
  // App test: the document panel's work area (to try it near a screen edge), and a panel left open without focus with the cursor watch running, as after a hotkey press.
  registerTestCommand("sideArea", (c) => {
    testArea.rect = c.arg ? (JSON.parse(c.arg) as typeof testArea.rect) : undefined;
    docPanel?.sync();
    return true;
  });
  registerTestCommand("watchPanel", () => {
    autoHide = new AutoHide(platform.cursor());
    startCursorWatch();
    return true;
  });
}
/** App test only: the cap main applies, whatever the display says (the page must scroll when main caps lower than it expected). The window is laid out for it. */
if (platform.simulated) {
  registerTestCommand("panelCap", (c) => {
    testAreaHeight = c.arg ? Number(c.arg) / 0.8 : undefined;
    if (panelVisible) layoutPanel();
    return true;
  });
  setVisibleRectProvider(() => panelVisibleRect(panelGrowsUp()));
  registerTestCommand("panelMouse", () => ({ ignoring: mouseIgnoring, capturing }));
  registerTestCommand("panelWindow", () => ({ window: win?.getBounds(), visible: panelVisibleRect(panelGrowsUp()), cap: panelSize().height }));
}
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
  if (setupNeeded()) return null;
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
// Memory (decision 0030). The screen never calls the model.
ipcMain.handle("memory:screen", () => memoryScreen(platform.now()));
ipcMain.handle("memory:play", (_e, name: unknown) => {
  if (typeof name === "string") playAs(name);
  return memoryScreen(platform.now());
});
ipcMain.handle("memory:forget", (_e, raw: unknown) => {
  const req = cleanForget(raw);
  if (req) {
    log("memoryForget", { kind: req.kind });
    forget(req);
    // What the latest answer saved is no longer ours to put back over this.
    pendingUndo = undefined;
  }
  return memoryScreen(platform.now());
});
ipcMain.handle("memory:undo", () => {
  const pending = pendingUndo;
  pendingUndo = undefined;
  if (!pending || !memoryOn()) return { ok: false, text: "" };
  setMemory(undoRemember(getMemory(), pending.undo));
  log("memoryUndo", {});
  return { ok: true, text: pending.text.startsWith("Forgot") ? "Put back" : "Undone" };
});

/** What the answer on screen saved or forgot, so its Undo can put it back. Only the latest answer has one: the next question, a new thread or a resumed one ends it. */
let pendingUndo: { undo: UndoRemember; text: string } | undefined;

/** A forget request from the page, as far as main trusts it. */
function cleanForget(raw: unknown): ForgetRequest | undefined {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return undefined;
  const owner = (o: unknown): Extract<ForgetRequest, { kind: "entry" }>["owner"] | undefined => {
    const x = o as Record<string, unknown> | null;
    if (x?.scope === "companion" || x?.scope === "unassigned") return { scope: x.scope };
    if (x?.scope === "character" && typeof x.name === "string") return { scope: "character", name: x.name };
    return undefined;
  };
  switch (r.kind) {
    case "entry": {
      const o = owner(r.owner);
      return o && typeof r.id === "string" ? { kind: "entry", owner: o, id: r.id } : undefined;
    }
    case "section": {
      const o = owner(r.owner);
      return o && typeof r.section === "string" ? { kind: "section", owner: o, section: r.section as never } : undefined;
    }
    case "character":
      return typeof r.name === "string" ? { kind: "character", name: r.name } : undefined;
    case "companion":
    case "unassigned":
    case "all":
      return { kind: r.kind };
    default:
      return undefined;
  }
}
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
    await setApiKey(id, key, getSettings().openaiBaseUrl, platform.checkKey);
    return { ok: true, ...aiState() };
  } catch (err) {
    log("setKeyFailed", errorInfo(err));
    return { ok: false, message: friendlyAiError(err, true) ?? (err instanceof Error ? err.message : String(err)), ...aiState() };
  }
});
ipcMain.handle("clearKey", async (_e, provider?: string) => {
  await clearApiKey(provider && isProvider(provider) ? provider : currentModel().provider);
  await adoptUsableModel();
  return { ok: true, ...aiState() };
});
ipcMain.handle("saveSettings", async (_e, patch: Partial<Settings>) => {
  log("saveSettings", { keys: Object.keys(patch) });
  if (patch.hotkey !== undefined && patch.hotkey !== registeredHotkey) {
    const result = applyHotkey(patch.hotkey);
    if (!result.ok) return { ok: false, message: result.message, ...aiState() };
  }
  await saveSettings(patch);
  return { ok: true, ...aiState() };
});
// The quiet cost line in Settings: what answers cost today and over the last 30 days.
ipcMain.handle("costSummary", async () => formatCostLine(summarizeRecent(await readCosts(costFile()))));
// While recording a new hotkey in settings, the current one must not fire.
ipcMain.on("pauseHotkey", (_e, paused: boolean) => pauseHotkey(paused));
/** Sends the events of one answer to the panel, and keeps the unread-answer and Market-pin state in step. Ignores a question that was left behind. */
/** `qid` is the page's number for the question: every event of its answer carries it, so a late event of an earlier answer is never taken for this one's. */
function answerSender(event: { sender: Electron.WebContents }, id: number, qid?: number) {
  return (payload: { type: string; text?: string; item?: string; sources?: unknown; attribution?: string; components?: Record<string, ComponentData>; memory?: { text: string; undoable: boolean }; docs?: Doc[] }) => {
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
  return priced(report ? priceAnswer(report) : gemPriceAnswer(gem!, index?.data.gameVersion ?? ""), name, rarity, lookup);
}

/** An instant answer with the trade lookup on top when that setting is on, and the exchange's rate for a currency: the text, cards and what the lookup said. */
async function priced(first: InstantPrice, name: string, rarity: string, lookup: () => void): Promise<PriceResult> {
  let r = first;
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
 * A typed price request ("price check", "pc", "how much is this worth", with an item in the question or in the thread): a turn of the thread, answered
 * by the engine with no model, as the Price check button once did. The turn shows the player's own words. Each item the question holds is
 * checked in order; with none, the thread's latest item. Each gets its card (market:p1, market:p2, ...).
 */
async function instantPriceCheck(event: { sender: Electron.WebContents }, asked: Asked, question?: string, qid?: number): Promise<void> {
  const id = askId;
  const threadId = currentThreadId!;
  const send = answerSender(event, id, qid);
  send({ type: "start" });
  currentSources = [];
  const refs = priceTargets(asked.held.map((h) => h.ref), addedLast(threadItems.latest));
  const parts: string[] = [];
  const components: Record<string, ComponentData> = {};
  for (const ref of refs) {
    const target = threadItems.items.find((i) => i.ref === ref);
    const result = await priceResult(target?.text, () => send({ type: "lookup", text: "Checking prices" }));
    if (!result) continue;
    log("priceCheck", { item: result.name, rarity: result.rarity, asked: !!question, of: refs.length });
    // One item: its answer as it is. Several: each under its name, with a card of its own.
    const key = `market:p${parts.length + 1}`;
    const text = result.text.replace("[[market:p1]]", `[[${key}]]`);
    parts.push(refs.length > 1 ? `**${result.name}**\n\n${text}` : text);
    for (const [k, v] of Object.entries(result.components)) components[k === "market:p1" ? key : k] = v;
  }
  if (!parts.length) {
    send({ type: "error", text: "There is no item to price check." });
    return;
  }
  const text = parts.join("\n\n");
  send({ type: "final", text, components });
  log("answer", { priceCheck: true, cards: Object.keys(components).length });
  recordTurn({ id: threadId, items: threadItems.items }, { q: asked.q, a: text, at: Date.now(), ...turnOf(asked), ...(Object.keys(components).length ? { components } : {}) });
  send({ type: "done" });
}

/** What `amount` of a currency is worth in Exalted on the exchange (the app test has a small stand-in). Rejects with the exchange's words when it doesn't list the item. */
async function exchangeExalted(name: string, amount: number): Promise<number> {
  if (/^exalted/i.test(name)) return amount;
  if (platform.simulated) {
    const rate = testExchange(name);
    if (rate === undefined) throw new Error(`Nobody traded ${name} on the exchange in the last full hour.`);
    return rate * amount;
  }
  return (await lookupBackends().rates.rate(name, "Exalted Orb")).rate * amount;
}

/** A whole kind of item (omens, lineage supports...) from the exchange's last full hour (the app test has a small stand-in). */
async function categoryPrices(c: Category): Promise<CategoryPrices> {
  if (platform.simulated) return testCategoryPrices(c.key, c.label);
  return lookupBackends().rates.category(c.match);
}

/**
 * "Which of these is worth the most?", asked of several items (its own, or the thread's latest question's) or named things: every one priced in turn, ranked, in one answer
 * with no model (decision 0029). The exchange's items go first; the trade lookups follow one at a time within the site's limits, with a progress line.
 */
async function instantRanking(event: { sender: Electron.WebContents }, asked: Asked, order: "highest" | "lowest", names: string[], qid?: number): Promise<void> {
  const id = askId;
  const threadId = currentThreadId!;
  const send = answerSender(event, id, qid);
  send({ type: "start" });
  currentSources = [];
  const refs = (asked.held.length ? asked.held : threadItems.latest).map((h) => h.ref).filter((r, i, all) => all.indexOf(r) === i);
  const entries: RankEntry[] = [];
  for (const ref of refs) {
    const target = threadItems.items.find((i) => i.ref === ref);
    const read = target?.text ? readCached(target.text) : undefined;
    const gem = read?.gem && target?.text ? parseGem(target.text) : undefined;
    if (read?.report) entries.push({ name: read.report.item.name ?? read.report.item.baseType, check: priceCheck(read.report) });
    else if (gem) entries.push({ name: gem.name, check: gemPriceCheck(gem, index?.data.gameVersion ?? "") });
    else entries.push({ name: target?.name ?? ref, check: { message: "it could not be read as an item" } });
  }
  const ctx = index ? nameContext(index, gameTables()) : undefined;
  for (const n of names) {
    const check = ctx ? nameCheck(n, ctx) : { message: "the game's item lists aren't loaded" };
    entries.push({ name: "category" in check ? check.category.label : n, check });
  }
  const ranking = await rankEntries(
    entries,
    {
      rate: exchangeExalted,
      category: categoryPrices,
      estimate: (card) => tradeEstimate(card, { patient: true }),
      divineInExalted: () => exchangeExalted("Divine Orb", 1).catch(() => undefined),
    },
    { order, onProgress: (done, total) => send({ type: "lookup", text: `Checking ${done} of ${total}` }) },
  );
  const shown = showRanking(ranking);
  const text = rankingText(shown);
  log("rank", { items: entries.length, priced: ranking.rows.filter((r) => r.exalted !== undefined).length, cut: ranking.cut, order });
  send({ type: "final", text, components: {} });
  log("answer", { priceCheck: true, ranking: true });
  recordTurn({ id: threadId, items: threadItems.items }, { q: asked.q, a: text, at: Date.now(), ...turnOf(asked) });
  send({ type: "done" });
}

/**
 * A price request that names something ("price check irradiated tablets", "how much is Headhunter"), asked with no item: the same instant turn, from the name
 * (a unique, a kind of tablet or waystone, a base type, a currency). Only a name the game data resolves comes here; anything else goes to the model, whose
 * price_check tool takes a name too. The trade lookup (setting on) gives the spread of what listings ask; off, the card says what is searched and no price.
 */
async function instantNamedCheck(event: { sender: Electron.WebContents }, asked: Asked, named: ItemCheck, qid?: number): Promise<void> {
  const id = askId;
  const threadId = currentThreadId!;
  const send = answerSender(event, id, qid);
  send({ type: "start" });
  currentSources = [];
  const card = "card" in named ? named.card : "fallback" in named ? named.fallback : undefined;
  const result = await priced(namedAnswer(named), card?.name ?? "", "", () => send({ type: "lookup", text: "Checking prices" }));
  log("priceCheck", { named: card?.name ?? null, asked: true });
  const { text, components } = result;
  send({ type: "final", text, components });
  log("answer", { priceCheck: true, named: true, cards: Object.keys(components).length });
  recordTurn({ id: threadId, items: threadItems.items }, { q: asked.q, a: text, at: Date.now(), ...(Object.keys(components).length ? { components } : {}) });
  send({ type: "done" });
}

/** What a turn saves of its items: the question with items in place, and which items they are. */
const turnOf = (a: Asked) => (a.held.length ? { segs: a.segs, items: a.held } : {});

ipcMain.on("ask", async (event, raw: unknown, qid?: number) => {
  const segs = cleanSegs(raw);
  if (!segs.length) return;
  if (setupNeeded()) return openSetup();
  currentThreadId ??= newThreadId();
  const threadId = currentThreadId;
  const asked = askedWith(segs);
  // A price request that names something and holds no item: from the name, when the game data knows it.
  if (!asked.held.length && index) {
    const name = priceRequestName(asked.typed);
    const named = name ? nameCheck(name, nameContext(index, gameTables())) : undefined;
    // A whole kind of item ("how much are omens"): priced as a category, as a ranking of one.
    if (named && "category" in named) return instantRanking(event, asked, "highest", [name!], qid);
    if (named && !("message" in named)) return instantNamedCheck(event, asked, named, qid);
  }
  // "Which of these is worth the most?" (only that asked): every item or name priced and ranked, in code.
  const ranked = rankingRequest(asked.typed);
  if (ranked?.pure && index && (asked.held.length || threadItems.latest.length) + ranked.names.length >= 2) {
    return instantRanking(event, asked, ranked.order, ranked.names, qid);
  }
  // A question that is only a price request, about an item (its own, or the thread's latest), never needs the model.
  if ((asked.held.length || threadItems.latest.length) && isPriceQuestion(asked.typed)) return instantPriceCheck(event, asked, asked.typed, qid);
  const question = asked.modelQuestion;
  const id = askId;
  const send = answerSender(event, id, qid);
  send({ type: "start" });
  currentSources = [];
  const started = Date.now();
  pendingUndo = undefined;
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
      ? reviewFor({ held: asked.held.map((h) => readOf(h.ref)), thread: threadItems.items.map((i) => readOf(i.ref)), question: asked.typed, previous: earlier.filter((t) => t.role === "user").map((t) => t.content), build: buildLine(getMemory(), currentCharacter()?.name), level: getProfile()?.character?.level, place: place && { act: place.act, level: place.level }, index, tables: gameTables() })
      : undefined;
    // Which passives fit the build when the question asks, and which modifiers of the attached items the build rules out (decision 0032).
    const buildFacts = buildFactsFor({
      tables: gameTables(),
      profile: getProfile(),
      build: buildLine(getMemory(), currentCharacter()?.name),
      skills: rememberedSkills(getMemory(), platform.now(), currentCharacter()?.name, currentCharacter()?.level),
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
    if (!aiConfigured()) {
      send({ type: "error", text: `There is no ${PROVIDER_NAMES[currentModel().provider]} API key. Add one in Settings, or choose another model there.` });
      return;
    }
    const items = refItems();
    // Memory (decision 0030): the player's own words and the items of this question are all that can justify a save.
    syncCharacter();
    const changes = newChanges();
    const thread = getThread(threadId);
    const textOfRef = (ref: string) => threadItems.items.find((i) => i.ref === ref)?.text;
    const memory: MemoryBackend | undefined = memoryOn()
      ? {
          playerMessages: [...(thread?.turns ?? []).map((t) => questionForModel(t, thread!.items)), question],
          items: () => (asked.held.length ? asked.held : threadItems.latest).flatMap((h) => { const text = textOfRef(h.ref); return text ? [{ ref: h.ref, text }] : []; }),
          now: () => platform.now(),
          character: currentCharacter,
          read: getMemory,
          write: setMemory,
          changes,
          ...(classInfoFrom(gameTables()) ? { classes: classInfoFrom(gameTables())! } : {}),
          passive: (name) => {
            const row = gameTables()?.find(name, "passives")[0]?.row;
            return row ? { name: String(row.name), kind: String(row.kind) } : undefined;
          },
        }
      : undefined;
    // "This is my gear" with items, said plainly, is saved here, not left to a model that may skip the tool.
    const memoryNote = memory ? autoSave(memory, question) : undefined;
    if (memoryNote) log("memoryAutoSave", { saved: changes.saved.length, refused: changes.refused.length });
    // What the player says about themselves is read by a small separate call, beside the answer (nothing waits for it but the memory line).
    const memoryPending = memory && !platform.simulated ? startMemoryExtraction({ backend: memory, question, previous: memory.playerMessages.slice(0, -1), known: promptMemory(platform.now()) }) : undefined;
    const remembered = (kind: string | undefined) => {
      const who = currentCharacter();
      return rememberedBaseline(getMemory(), kind, { now: platform.now(), ...(who ? { characterName: who.name } : {}), ...(who?.level !== undefined ? { level: who.level } : {}), analyze: (raw) => readCached(raw)?.report });
    };
    // The conversation's documents (decision 0031): the model reads and changes them through one tool, and the answer places them.
    const touched = new Set<string>();
    const docBackend: DocBackend = { docs: () => getDocs(threadId), save: (d) => putDocs(threadId, d), index, tables: gameTables(), touched };
    const documents = { state: stateForModel(getDocs(threadId)), ids: () => getDocs(threadId).map((d) => d.id), touched: () => [...touched] };
    // Refs are never shown: streamed text names the items too, holding back a ref that isn't whole yet.
    // Recent remembered items can stand in a comparison by their own refs (memory:helmet), named as "your helmet, shown 2 hours ago".
    const who = currentCharacter();
    const memItems: RefItem[] = memory
      ? memoryRefs(getMemory(), { now: platform.now(), ...(who ? { characterName: who.name } : {}), ...(who?.level !== undefined ? { level: who.level } : {}) }).flatMap((r) => {
          const report = readCached(r.raw)?.report;
          return report ? [{ ref: r.ref, name: r.label, report }] : [];
        })
      : [];
    const refNames = [...threadItems.items.map((i) => ({ ref: i.ref, name: i.name })), ...memItems.map((i) => ({ ref: i.ref, name: i.name }))];
    const streamer = refStreamer(refNames);
    const refs = threadItems.items.length === 1 ? threadItems.items[0]!.ref : undefined;
    const pick = (ref?: string) => pickItem(items, threadItems.latest.map((l) => l.ref), addedLast(threadItems.latest), ref);
    const filters: FilterBackend = { source: gameFilter, item: pick, areaLevel: () => (place && !place.town && !place.hideout ? place.level : undefined), level: () => getProfile()?.character?.level };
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
      character: promptMemory(platform.now()),
      ...(memoryNote ? { memoryNote } : {}),
      memoryChanges: changes,
      ...(memoryPending ? { memoryPending } : {}),
      ...(memory ? { memory, remembered } : {}),
      buildFacts,
      compatNote: compatPromptNote(),
      place: place && placeLine(place, Date.now()),
      gameVersion,
      refNames,
      onText: (delta: string) => {
        const shown = streamer.push(delta);
        if (shown) send({ type: "delta", text: shown });
      },
      onLookup: (label: string) => {
        streamer.reset();
        send({ type: "lookup", text: label });
      },
      refLookup: makeRefLookup([...items, ...memItems]),
      index,
      item: pick,
      documents,
      docBackend,
      itemRefs: () => threadItems.latest.map((l) => l.ref),
      filters,
    };
    // In the app test the model is a script.
    // The model names the pages it used on a last line (shown as links) and places components; both are resolved here.
    let finished;
    if (platform.simulated) {
      const raw = await scriptedAnswer(withDocuments(buildMessages(options), documents.state), options.onText);
      const docCall = takeDocCall();
      if (docCall) {
        try {
          log("documentTool", { chars: runDocTool(docBackend, docCall).length });
        } catch (err) {
          log("documentToolFailed", { error: err instanceof Error ? err.message : String(err) });
        }
      }
      const cards = new Map<string, MarketCardData>();
      const scriptedRanks: RankingShown[] = [];
      const level = () => getProfile()?.character?.level;
      const call = takeMarketCall();
      const memCall = takeMemoryCall();
      const filterCall = takeFilterCall();
      if (filterCall) setFilterFacts(await runFilterTool(filters, filterCall).catch((err: unknown) => `ERROR: ${err instanceof Error ? err.message : String(err)}`));
      if (memCall && memory) {
        try {
          log("memoryTool", { name: memCall.name, result: runMemoryTool(memCall.name, memCall.input, memory).slice(0, 120) });
        } catch (err) {
          log("memoryToolFailed", err instanceof Error ? err : { error: String(err) });
        }
      }
      let priced = false;
      let lastEstimate: ReturnType<typeof estimateInResult>;
      if (call && index) {
        const { __price, ...input } = call;
        const backend = { index, level, cards, item: pick, estimate: tradeEstimate, names: () => nameContext(index!, gameTables()), categoryPrices, latestRefs: () => threadItems.latest.map((l) => l.ref), progress: (t: string) => send({ type: "lookup", text: t }), ranks: scriptedRanks, remembered };
        const facts = __price
          ? isComparison(input)
            ? await runPriceCompare(backend, exchangeExalted, input)
            : await runPriceCheck(backend, undefined, input.item, (input as { name?: unknown }).name)
          : runMarketTool({ index, level, cards, item: pick, remembered }, input);
        log("marketFilters", { facts: facts.length, price: !!__price });
        priced = !!__price;
        lastEstimate = __price ? estimateInResult(facts) : undefined;
      }
      finished = finishAnswer(withMarkers(raw, documents.touched().map((id) => `doc:${id}`)), options.refLookup, (marker, why) => log("componentDropped", { marker, why }), [], undefined, undefined, cards, new Set(documents.ids()));
      finished.text = nameRefs(finished.text, options.refNames);
      finished.text = correctMemoryClaims(finished.text, changes);
      const rest = streamer.flush();
      if (rest) send({ type: "delta", text: rest });
      // As in answer(): after a price check the app knows no prices, so judgements of worth are left out.
      const card = [...cards.values()].find((c) => c.name);
      if (priced && card) finished.text = withoutValueJudgements(finished.text, lastEstimate?.headline || priceHeadline(card), lastEstimate);
      if (scriptedRanks.length) finished.text = withRanking(withoutValueJudgements(finished.text, scriptedRanks.at(-1)!.headline, { numbers: scriptedRanks.at(-1)!.numbers }), scriptedRanks.at(-1)!);
    } else finished = await ask(options);
    const { text: answer, sources, components } = finished;
    send({ type: "final", text: answer, components, docs: getDocs(threadId) });
    // The line under the answer says what the app saved or forgot, never what the model says it did.
    const memoryLine = describeChanges(changes);
    if (memoryLine) {
      if (id === askId) pendingUndo = memoryLine.undoable ? { undo: mergedUndo(changes), text: memoryLine.text } : undefined;
      send({ type: "memory", memory: memoryLine });
    }
    // An answer that made or changed a document shows it beside the panel (the one it touched last), if the conversation is still the one on screen.
    const touchedIds = documents.touched();
    if (touchedIds.length && id === askId && threadId === currentThreadId) docPanel?.show(touchedIds.at(-1));
    currentSources = sources;
    // The wiki's licence line appears only when a wiki page is among the sources (not for the exchange docs or a web page).
    if (sources.length) send({ type: "sources", sources, attribution: sources.some((s) => s.url.startsWith(`${WIKI_BASE}/`)) ? WIKI_ATTRIBUTION : "" });
    log("answer", { ms: Date.now() - started, chars: answer.length, stale: id !== askId });
    // Saved to its own thread even if the player has since started another: only the panel forgets it.
    recordTurn({ id: threadId, items: threadItems.items, docs: getDocs(threadId) }, { q: asked.q, a: answer, at: Date.now(), ...turnOf(asked), ...(place?.name ? { area: place.name } : {}), ...(Object.keys(components).length ? { components } : {}), ...(sources.length ? { sources } : {}), ...(memoryLine ? { memory: memoryLine.text } : {}) });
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
/** The player ticked a checkbox in a document of the conversation on screen: saved at once, with no model. Answers with the conversation's documents as they now are. */
ipcMain.handle("doc:edit", (_e, id: unknown, edit: unknown) => {
  const threadId = currentThreadId;
  if (!threadId || typeof id !== "string" || !edit || typeof edit !== "object") return getDocs(threadId);
  const e = edit as Partial<PlayerEdit>;
  if (typeof e.row !== "string" || typeof e.column !== "string") return getDocs(threadId);
  const before = getDocs(threadId);
  const after = applyPlayerEdit(before, id, { row: e.row, column: e.column, value: e.value === true }, Date.now());
  if (after.some((d, i) => d !== before[i])) {
    putDocs(threadId, after);
    log("docEdit", { doc: id });
    // The chips in the thread and the panel beside show the same documents.
    win?.webContents.send("docs", after);
    docPanel?.refresh();
  }
  return after;
});
/** A chip, or the thread bar's "N documents": the document panel opens beside the panel, on that document, without taking focus. */
ipcMain.on("doc:open", (e, id: unknown) => {
  if (e.sender !== win?.webContents) return;
  docPanel?.show(typeof id === "string" ? id : undefined);
});
/** Up and Down between threads: which one is on screen and the saved ones, most recently updated first. */
ipcMain.handle("history:nav", () => ({ current: currentThreadId ?? null, ids: listThreads().map((t) => t.id) }));
/** A thread is picked in History: it is resumed, with its items (older ones too), and the page gets it to draw. */
ipcMain.handle("history:resume", (_e, id: string) => {
  const thread = getThread(id);
  if (!thread) return null;
  pendingUndo = undefined;
  dropAnswer();
  currentThreadId = thread.id;
  threadItems = itemsOf(thread);
  syncMarketPin();
  docPanel?.followThread();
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
  // Memory first: it takes the old build text out of profile.json before the profile is read and rewritten (decision 0030).
  await loadMemory();
  await Promise.all([loadStoredKeys(), loadSettings(), loadHistory(), loadProfile(), loadWikiIndex(), loadGameTables(), loadNotes()]);
  await adoptUsableModel();
  // The wiki pages of gems the game can't give any more stay out of search results unless a question names them (decision 0022).
  whenTablesLoaded((t) => wikiSearchEngine()?.setRemoved(t?.removedEntries() ?? []));
  restoredSession = await takeSession(app.getPath("userData"), (id) => !!getThread(id));
  if (restoredSession) log("sessionRestore", { thread: restoredSession.threadId ?? null, chars: restoredSession.text.length });
  initTrade();
  void refreshFromLog();
  await refreshGameVersion();
  win = createWindow();
  docPanel = new DocPanel({
    platform,
    appDir,
    panelVisible: () => panelVisible,
    panelRect: () => panelVisibleRect(panelGrowsUp()),
    docs: () => getDocs(currentThreadId),
    threadId: () => currentThreadId,
    icon: iconBounds,
    handBack: () => {
      if (!win) return;
      platform.focusPanel(win);
      win.webContents.send("focusInput");
    },
    blurred: leftBothWindows,
  });
  if (platform.simulated) registerSideWindow(docPanel.window());
  watchPanel(win);
  // The microphone is for our own panel only, and only to record a spoken question. The app test never gets the real one.
  const micAllowed = (contents: Electron.WebContents | null, types: readonly string[]): boolean => !platform.simulated && contents === win?.webContents && types.every((t) => t === "audio");
  session.defaultSession.setPermissionRequestHandler((contents, permission, done, details) => done(permission !== "media" || micAllowed(contents, (details as Electron.MediaAccessPermissionRequest).mediaTypes ?? [])));
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) => permission !== "media" || micAllowed(contents, details.mediaType ? [details.mediaType] : []));
  const voice = registerVoice({
    keepDir: voiceKeepDir(),
    panel: () => win,
    used: () => {
      if (!getSettings().voiceUsed) void saveSettings({ voiceUsed: true }).catch((err: unknown) => log("saveSettingsFailed", errorInfo(err)));
    },
    transcriber: platform.transcriber(),
    names: () => ({ index, tables: gameTables() }),
    item: (id) => {
      const c = captured.get(id);
      const read = c && readCached(c.text);
      return c && { name: c.name, base: read?.report?.item.baseType };
    },
  });
  // The engine never outlives the app.
  app.on("will-quit", () => voice.stop());
  registerReport(platform, () => currentThreadId);
  const hotkey = applyHotkey(getSettings().hotkey);
  if (!platform.simulated) createTray();
  // Both only count while the game or the panel is the active window; the keys work normally everywhere else.
  const inUse = () => platform.gameIsForeground() || platform.panelFocused(win);
  platform.startInput(
    inUse,
    { press: (kind) => void onHotkey(kind), holdStart: startTalking, holdEnd: stopTalking },
    // The game still receives the key.
    () => {
      // Esc in the game usually closes the Market: the card has done its job. It also puts away a setup that opened by itself.
      if ((marketPin || setupNeeded()) && panelOpen() && inUse()) {
        log("escape", { market: marketPin });
        hidePanel();
        return;
      }
    },
  );
  startCompanionIcon({ platform, panel: () => win, inputs: () => ({ answer: answerState, panelOpen: panelOpen() }), inUse, toggle: toggleFromIcon, panelMoved: () => {
    layoutPanel();
    win?.webContents.send("reveal", panelOrigin, panelAnchor);
  } });
  // Registered after createWindow's own handler, which makes the window transparent.
  win.once("ready-to-show", openSetupAtStart);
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
  if (platform.simulated) startTestControl(win, () => ({ clickable: panelVisible && panelClickable, open: panelOpen(), winOpacity: win!.getOpacity(), copied: copiedInTest, side: docPanel?.look() }));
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
  // Nothing may touch a window after this: stop the timers that do.
  stopCompanionIcon();
  stopCursorWatch();
  if (closeTimer) clearTimeout(closeTimer);
  closeTimer = undefined;
  if (readTimer) clearTimeout(readTimer);
  readTimer = undefined;
  platform.stopInput();
});
app.on("window-all-closed", () => {
  /* keep running in the tray */
});
