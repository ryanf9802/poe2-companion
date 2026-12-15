import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, screen, shell, Tray } from "electron";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { analyzeItem, type ItemReport } from "../engine/analyze";
import { comparisonFacts as comparisonFactsFor, gearSlotIds, itemTerms, makeRefLookup, wornComparisons as wornComparisonsFor } from "../answer/context";
import { finishAnswer } from "../answer/pipeline";
import { placeHint, placeLine } from "../engine/place";
import { listModels } from "../answer/models";
import { summarizeRecent, formatCostLine } from "../answer/cost";
import { readCosts } from "../answer/costLog";
import { compareItems, itemCard, type ComponentData } from "../engine/components";
import { GameDataIndex } from "../engine/data/gamedata";
import { gameContextFor, loadGameTables, refreshGameTables } from "./gameTables";
import { downloadGameData, latestUpstreamVersion } from "../engine/data/download";
import type { GameData } from "../engine/data/types";
import { gemProblemLog, looksLikeGem, parseGem } from "../engine/gem/parse";
import type { ParsedGem } from "../engine/gem/types";
import { parseItem } from "../engine/item/parse";
import { isProvider } from "../answer/models";
import { summarizeReport } from "../engine/summary";
import { WIKI_ATTRIBUTION } from "../engine/wiki/context";
import { WIKI_BASE } from "../engine/wiki/types";
import { attachedUrls, linkAllowed } from "./links";
import { ask, aiConfigured, buildMessages, costFile, currentModel } from "./ai";
import { clearApiKey, loadStoredKeys, setApiKey } from "./keys";
import { compatPromptNote, compatReport, dataLagsGame, detectedGameVersion, refreshGameVersion, setDataRefreshing, setDataVersion } from "./compat";
import { AutoHide, distanceTo } from "./autoHide";
import { contextTurns, itemDiffers, latestItem } from "./history";
import { getThread, listThreads, loadHistory, newThreadId, questionRecall, recordTurn } from "./historyStore";
import { pauseHotkey, setHotkey } from "./hotkey";
import { currentPlace } from "./place";
import {
  addGemFromCard,
  addSupportByName,
  currentRecording,
  factsForGem,
  finishRecording,
  gearCount,
  getBuild,
  getProfile,
  isRecording,
  loadProfile,
  notMe,
  panelInfo,
  peekGem,
  noteReading,
  pickRecordedSkill,
  recordGrantedSkill,
  pickRecordedSupport,
  recordCapture,
  recordFromScreen,
  refreshFromLog,
  removeSkillByName,
  removeSupportByName,
  saveBuild,
  skillCount,
  startRecording,
  SLOT_COUNT,
  undoLastRecord,
  wearItem,
  whoLabel,
  type RecordingInfo,
} from "./profile";
import { profileSummary, type GearEntry, SLOT_LABELS, type SlotId } from "../engine/profile";
import { paths } from "./paths";
import { realPlatform } from "./platform";
import { registerTestCommand, scriptedAnswer, startTestControl, takeMarketCall, testAiOn, testPlatform } from "./testPlatform";
import { runMarketTool, runPriceCheck } from "../answer/tools";
import { gemPriceAnswer, isPriceQuestion, priceAnswer, priceHeadline, withoutValueJudgements } from "../engine/market";
import { describeRate } from "../engine/exchange";
import { priceCurrency, withEstimate } from "../engine/trade/answer";
import { estimateInResult } from "../engine/trade/service";
import { initTrade, priceService, tradeEstimate } from "./trade";
import type { MarketCardData } from "../engine/market";
import { seedData } from "./seed";
import { getSettings, loadSettings, saveSettings, type Settings } from "./settings";
import { startAutoUpdate } from "./updater";
import { noteAnswer, panelGrowsUp, panelSpot, panelTop, startCompanionIcon } from "./companionIcon";
import { loadWikiIndex, lookupBackends, setDataSupports, supportNames, wikiContextFor, wikiReady } from "./wiki";
import { getPatchNotes, loadNotes, startNotesUpdates } from "./patchNotes";
import { isChangeQuestion, patchCorrections, patchNotesContext } from "../answer/patchNotes";
import { installCrashLogging, log, logDir } from "./log";

installCrashLogging();

const platform = process.env.POE2C_APP_TEST ? testPlatform : realPlatform;

const WIDTH = 440;
/** The window starts as tall as an empty question box; the page then fits it to its content. */
const HEIGHT = 140;

let win: BrowserWindow | undefined;
let tray: Tray | undefined;
let index: GameDataIndex | undefined;
let currentFacts: string | undefined;
let currentItemText: string | undefined;
/** The engine's analysis of the item in the question box, for components and the Enter-with-no-text view. */
let currentReport: ItemReport | undefined;
/** The item in the box is a skill or support gem: no analysis, a small gem card on Enter. */
let currentGem = false;
/** The player typed in the box since the last hotkey press. A late item doesn't attach then. */
let typedSincePress = false;
/** The item was copied (or copied again) during this opening of the panel. Ctrl+N keeps only such an item. */
let itemFresh = false;
/** What the box shows for the attached item. */
let currentChip: { name: string; rarity: string } | undefined;
/** The conversation new questions continue; undefined until the first question of a thread. */
let currentThreadId: string | undefined;
/** The sources shown under the answer on screen. A web link opens only if it is one of these or one in a saved answer. */
let currentSources: { title: string; url: string }[] = [];
let currentItemName: string | undefined;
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
/** The panel may grow to this share of the screen's work area, then the conversation scrolls. */
const MAX_HEIGHT_SHARE = 0.8;
let busy = false;
let panelVisible = false;
let panelClickable = false;
/** The gear screen closes (ending its session) after this long without a hotkey press or a change. The timer only closes it; it never reads anything. */
let recordIdleMs = 2 * 60_000;
let recordTimer: NodeJS.Timeout | undefined;
/** A text box in the gear screen (the "+ support" picker) has the cursor: the hotkey and Esc are the page's, and the panel keeps focus. */
let fieldFocused = false;
/** The gear session is ending: waiting for the press in flight and the screen reads, then saving. */
let leaving: Promise<RecordingInfo | undefined> | undefined;
/** The hotkey press being handled on the gear screen (the copy, and the grab of the screen), so ending waits for it. */
let inFlight: Promise<void> | undefined;
/** After the panel gives focus back, the game needs a moment before it receives the copy keypress. */
const FOCUS_SETTLE_MS = 40;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** The gear list shown after recording closes by itself after this long, unless the player is using it. */
const SUMMARY_MS = 4000;
let summaryTimer: NodeJS.Timeout | undefined;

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
  setDataSupports(data.supports);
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
    // A file from an older app version may lack parts added since.
    if ((latest && latest !== index.data.gameVersion) || !index.data.supports) {
      log("gameDataUpdate", { from: index.data.gameVersion, to: latest });
      const fresh = await downloadGameData();
      await writeFile(dataFile, JSON.stringify(fresh));
      index = new GameDataIndex(fresh);
      setDataVersion(fresh.gameVersion);
      setDataSupports(fresh.supports);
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
    width: WIDTH,
    height: HEIGHT,
    show: false,
    frame: false,
    resizable: true,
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
  // Blur only happens after the panel had focus (it opens without focus): clicking back into the game closes it.
  // Not while recording gear or showing its summary: focus goes back to the game but the panel stays up.
  w.on("blur", () => {
    const ours = handingBack;
    handingBack = false;
    if (!ours && !isRecording() && !summaryTimer && !marketPin) hidePanel(false);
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
  const [width, height] = win!.getSize() as [number, number];
  const spot = panelSpot(width, height);
  win!.setPosition(spot.x, spot.y);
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
    itemFresh = false;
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
  // Closing the panel ends the gear session, whatever closed it. Nothing is lost: presses in flight are saved first.
  if (isRecording()) void leaveGear();
  if (!panelVisible) return;
  log("hidePanel", { returnFocus, hadFocus: platform.panelFocused(win) });
  panelVisible = false;
  marketPin = false;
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
    // While recording gear the player moves between slots, so the checklist stays put.
    if (!win || !panelVisible || platform.panelFocused(win) || !autoHide || isRecording() || summaryTimer || marketPin) return;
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

/** AI answers are available: a key, or in the app test the scripted model. */
function aiOn(): boolean {
  return aiConfigured() || (platform.simulated && testAiOn());
}

function sendState(state: { kind: string } & Record<string, unknown>): void {
  if (summaryTimer) clearTimeout(summaryTimer);
  summaryTimer = undefined;
  log("state", { kind: state.kind, ...(state.kind === "recording" ? { recording: summarizeRecording(state.info as RecordingInfo) } : {}), ...(typeof state.message === "string" ? { message: state.message } : {}) });
  win?.webContents.send("state", { ...state, aiReady: aiOn(), models: listModels(), wikiReady: wikiReady(), settings: getSettings(), build: getBuild(), gear: { saved: gearCount(), slots: SLOT_COUNT, skills: skillCount(), who: whoLabel() }, compatNotice: compatReport().notice });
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

function clearItem(): void {
  currentGem = false;
  currentItemText = undefined;
  currentReport = undefined;
  currentFacts = undefined;
  currentItemName = undefined;
  currentChip = undefined;
  itemFresh = false;
}

/** A copied item as the box and the model see it. Throws when it can't be read. */
function readItem(text: string): { gem: boolean; report?: ItemReport; facts: string; name: string; rarity: string } {
  if (looksLikeGem(text)) {
    const gem = parseGem(text);
    if (gem.kind === "unknown" || !gem.name) log("gemUnreadable", gemProblemLog(gem));
    return { gem: true, facts: factsForGem(text), name: gem.name || "Gem", rarity: "Gem" };
  }
  if (!index) throw new Error("Game data is still loading. Try again in a moment.");
  const report = analyzeItem(parseItem(text), index);
  return { gem: false, report, facts: summarizeReport(report), name: report.item.name ?? report.item.baseType, rarity: report.item.rarity };
}

/**
 * The item under the cursor becomes the box's chip and the context of the next question, whatever is on screen: the conversation stays.
 * The same item again changes nothing. An item that can't be read leaves the one attached, and the box says why.
 */
function attachItem(text: string): void {
  if (text === currentItemText) {
    itemFresh = true;
    return;
  }
  void saveCapture(text);
  try {
    const item = readItem(text);
    clearItem();
    currentItemText = text;
    currentGem = item.gem;
    currentReport = item.report;
    currentFacts = item.facts;
    currentItemName = item.name;
    currentChip = { name: item.name, rarity: item.rarity };
    itemFresh = true;
    win?.webContents.send("chip", currentChip);
  } catch (err) {
    log("attachItemFailed", err instanceof Error ? err : { error: String(err) });
    win?.webContents.send("chip", undefined, err instanceof Error ? err.message : String(err));
  }
}

/**
 * Show the question box with whatever the player left in it: the conversation, its item, unsent text and scroll (the page keeps them).
 * Without focus by default, so the game can still receive the copy keypress.
 */
function openAsk(focus = false): void {
  sendState({ kind: "ask" });
  syncMarketPin();
  showPanel(focus, focus);
}

/** The box takes focus: from here on, typing goes into it. */
function focusAsk(): void {
  showPanel(true);
}

let pressId = 0;
/** We are giving focus back to the game ourselves with the panel staying up, so the blur that follows isn't the player leaving. */
let handingBack = false;
/** The game answered the copy after we'd stopped waiting (a slow frame): attach the item unless the player has started typing since. */
function onLateItem(text: string, press: number): void {
  const use = press === pressId && !typedSincePress && !isRecording() && panelOpen();
  log("lateCapture", { item: itemLabel(text) ?? null, used: use });
  if (use) attachItem(text);
}

/**
 * The app's one hotkey:
 * - closed: the question box opens at once, where the player left it (without focus, the game still has to receive the
 *   copy), then takes focus when the copy is done. Over an item the box gets it as its chip; the conversation stays.
 * - on the gear screen: save what is under the cursor, whoever has focus (the panel hands it back to the game first)
 * - while the panel has focus: close it
 * - over a Market card: the panel is up already; over nothing the press closes it, over an item it attaches the item
 */
async function onHotkey(): Promise<void> {
  const ctx = { panelOpen: panelOpen(), focused: platform.panelFocused(win), recording: isRecording(), busy, leaving: !!leaving };
  if (!win || busy || leaving) {
    log("hotkeyIgnored", ctx);
    return;
  }
  log("hotkey", ctx);
  platform.rememberGameWindow();
  if (isRecording()) {
    await onGearHotkey();
    return;
  }
  if (panelOpen() && platform.panelFocused(win)) {
    hidePanel();
    return;
  }
  busy = true;
  try {
    const started = Date.now();
    const press = ++pressId;
    typedSincePress = false;
    // With a Market card up the panel is up already: it stays as it is until the copy says whether to close it.
    const pinned = marketPin && panelOpen();
    if (!pinned) openAsk();
    const text = await platform.copyItem((late) => void onLateItem(late, press));
    log("capture", { item: itemLabel(text) ?? null, ms: Date.now() - started, pinned });
    if (pinned) {
      if (!text) {
        hidePanel();
        return;
      }
      openAsk();
    }
    // Not worth waiting for: they only matter to the next question and the version notice.
    if (text) {
      void Promise.all([refreshFromLog(), checkGameVersion()]);
      attachItem(text);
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

// ---------- the gear screen records ----------
// Showing the gear screen is a recording session (decision 0009): it starts when the screen opens and ends when it closes.

function summarizeRecording(info: RecordingInfo | undefined): Record<string, unknown> | undefined {
  if (!info) return undefined;
  return { active: info.active, filled: info.rows.filter((r) => r.state === "new").length, message: info.message, summary: info.summary };
}

function armRecordTimer(): void {
  if (recordTimer) clearTimeout(recordTimer);
  recordTimer = setTimeout(() => {
    log("recordIdleTimeout");
    hidePanel();
  }, recordIdleMs);
}

/** Show the gear screen or the summary without taking focus from the game. */
function showRecording(info: RecordingInfo): void {
  sendState({ kind: "recording", info });
  showPanel(false);
  if (!info.active) {
    summaryTimer = setTimeout(() => {
      summaryTimer = undefined;
      // Reading or using it: leave it to the usual rules from here.
      if (win && (platform.panelFocused(win) || distanceTo(win.getBounds(), platform.cursor()) === 0)) return;
      hidePanel();
    }, SUMMARY_MS);
  }
  // Clicking a control in the panel gave it focus; the game needs it back for the next item. Not while a text box has the cursor.
  giveFocusBack();
}

/** A change made on the gear screen counts as activity; a click on its controls gives focus back to the game. */
function edited(info: RecordingInfo, handBack: boolean): RecordingInfo {
  if (isRecording()) armRecordTimer();
  if (handBack) giveFocusBack();
  return info;
}

/** The game gets focus back after a click in the gear screen, unless the player is typing in one of its boxes. */
function giveFocusBack(): void {
  if (isRecording() && !fieldFocused && platform.panelFocused(win)) platform.focusGame();
}

/** The gear screen opens (Ctrl+G, its button, a "Record gear" link): a session starts by itself and the screen shows. */
async function openGear(): Promise<void> {
  await leaving;
  if (!isRecording()) {
    log("recordStart");
    startRecording();
    void platform.screenReader.start();
    armRecordTimer();
  }
  showRecording(currentRecording());
}

/**
 * End the gear session: wait for the press being handled and for presses still being read, save them, stop the screen reader.
 * Safe at any moment, and for several callers at once (they share the result). Resolves with the final info, or nothing when
 * no session was running.
 */
function leaveGear(): Promise<RecordingInfo | undefined> {
  if (leaving) return leaving;
  if (!isRecording()) return Promise.resolve(undefined);
  log("recordEnd");
  if (recordTimer) clearTimeout(recordTimer);
  recordTimer = undefined;
  const ending = (async () => {
    try {
      await inFlight;
      await recordQueue;
      const info = finishRecording();
      platform.screenReader.stop();
      fieldFocused = false;
      return info;
    } finally {
      leaving = undefined;
    }
  })();
  leaving = ending;
  return ending;
}

/** Esc and the close button: end the session. A short summary shows only if something was saved; otherwise the panel just closes. */
async function closeGear(): Promise<void> {
  const info = await leaveGear();
  if (!info || !panelOpen()) return;
  if (info.summary) showRecording(info);
  else hidePanel();
}

/**
 * The hotkey on the gear screen: one copy keypress, saved to its slot, whether the game or the panel has focus. With the panel
 * focused the game gets it back first, so the keypress reaches the game and the press isn't lost. A text box with the cursor
 * is the exception: the key is the page's there, and it saves nothing.
 */
async function onGearHotkey(): Promise<void> {
  const focused = platform.panelFocused(win);
  if (focused && fieldFocused) {
    log("hotkeyIgnored", { reason: "typing" });
    return;
  }
  busy = true;
  const press = (async () => {
    try {
      if (focused) {
        platform.focusGame();
        await sleep(FOCUS_SETTLE_MS);
      }
      await onRecordingHotkey();
    } catch (err) {
      log("hotkeyFailed", err instanceof Error ? err : { error: String(err) });
    } finally {
      busy = false;
    }
  })();
  inFlight = press;
  await press;
  if (inFlight === press) inFlight = undefined;
}

/** One press on the gear screen: one copy keypress, then straight to the slot. The panel never takes focus. */
async function onRecordingHotkey(): Promise<void> {
  const text = await platform.copyItem();
  log("recordCapture", { item: itemLabel(text) ?? null });
  armRecordTimer();
  await refreshFromLog();
  // Nothing copied: a support sitting in a skill can't be copied, so its name is read off the screen (once, only here).
  if (text) {
    queueRecording(() => recordCapture(text));
    return;
  }
  const shot = await platform.screenReader.grab(platform.cursor());
  // The picture is taken, so the player can move on and press again while it is read.
  showRecording(noteReading(1));
  queueRecording(async () => {
    try {
      return await recordFromScreen(platform, shot);
    } finally {
      noteReading(-1);
    }
  });
}

/** Presses are saved one at a time, in the order they were made: a support belongs to the skill pressed before it. */
let recordQueue: Promise<void> = Promise.resolve();
function queueRecording(save: () => Promise<RecordingInfo>): void {
  recordQueue = recordQueue.then(async () => {
    await save();
    if (isRecording()) showRecording(currentRecording());
  }).catch((err: unknown) => log("recordFailed", err instanceof Error ? err : { error: String(err) }));
}

async function openSettings(): Promise<void> {
  if (!win) return;
  await leaveGear();
  sendState({ kind: "settings" });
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
      { label: "Settings", click: () => void openSettings() },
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

// The close button and Esc. On the gear screen they end the session, with a summary if something was saved.
ipcMain.on("hide", () => (isRecording() ? void closeGear() : hidePanel()));
// The page is leaving the gear screen for another view: the session ends first, with no summary.
ipcMain.handle("leaveGear", async () => {
  await leaveGear();
  return true;
});
ipcMain.on("fieldFocus", (_e, on: boolean) => {
  fieldFocused = !!on;
});
// The "+ support" box closed: the game gets focus back, ready for the next press.
ipcMain.on("fieldDone", () => {
  fieldFocused = false;
  giveFocusBack();
});
ipcMain.on("resize", (_e, height: number) => {
  if (!win) return;
  const area = screen.getDisplayMatching(win.getBounds()).workArea;
  const h = Math.max(80, Math.min(Math.round(height), Math.round(area.height * MAX_HEIGHT_SHARE)));
  const b = win.getBounds();
  if (Math.abs(b.height - h) < 2) return;
  const y = panelTop(h);
  win.setBounds({ x: b.x, y: Math.max(area.y, y), width: b.width, height: h });
});
ipcMain.on("removeItem", () => {
  log("removeItem", { item: currentItemName ?? null });
  clearItem();
});
ipcMain.on("typing", () => {
  typedSincePress = true;
});
/** Comparisons of the item in the box with what the player saved in its slot(s); the same item is skipped. */
function wornComparisons(): Array<{ slot: SlotId; entry: GearEntry }> {
  return wornComparisonsFor(getProfile(), currentReport, currentItemText);
}

/**
 * The item a question is about: what is attached when it is asked. Taken once, so an item hovered while the answer is on its way
 * changes neither the answer nor what is saved with it. `changed`: it differs from the item the thread's earlier questions were about.
 */
function itemAsked(threadId: string) {
  const about = { name: currentItemName, facts: currentFacts, report: currentReport, text: currentItemText };
  return { about, changed: itemDiffers(getThread(threadId), about.facts) };
}
/** The fields a saved turn gets when its item differs from the one before it. */
const turnItem = (a: ReturnType<typeof itemAsked>) => (a.changed && a.about.facts ? { item: a.about.name ?? "Item", facts: a.about.facts } : {});

ipcMain.handle("peek", () => {
  if (currentGem && currentItemText) {
    log("peek", { gem: currentItemName ?? null });
    return { blocks: [], profile: panelInfo(undefined), gameVersion: index?.data.gameVersion ?? "", gem: peekGem(currentItemText) };
  }
  if (!currentReport || !currentItemText || !index) return null;
  const blocks: ComponentData[] = [itemCard(currentReport, { withBest: true })];
  for (const { slot, entry } of wornComparisons().slice(0, 2)) {
    blocks.push(compareItems(currentReport, analyzeItem(entry.item, index), { a: "This", b: "Worn", slot: SLOT_LABELS[slot] }));
  }
  log("peek", { blocks: blocks.length });
  return { blocks, profile: panelInfo(currentItemText), gameVersion: currentReport.gameVersion };
});


ipcMain.on("focus", () => {
  stopCursorWatch();
  platform.rememberGameWindow();
  if (win) platform.focusPanel(win);
});
ipcMain.handle("wear", async (_e, slot: SlotId) => {
  if (!currentItemText) return { ok: false, message: "No item to save." };
  const result = await wearItem(slot, currentItemText);
  return { ...result, profile: panelInfo(currentItemText) };
});
ipcMain.handle("setBuild", async (_e, text: string) => ({ ok: true, build: await saveBuild(String(text ?? "")) }));
ipcMain.on("openGear", () => void openGear());
ipcMain.on("notMe", async () => {
  log("notMe", { who: whoLabel() ?? null });
  await notMe();
  armRecordTimer();
  if (isRecording()) showRecording(currentRecording());
});
ipcMain.handle("recordUndo", async () => {
  log("recordUndo");
  const info = await undoLastRecord();
  armRecordTimer();
  giveFocusBack();
  return info;
});
// Skills and supports: remove, pick, and the gem card's "Add to my skills". On the gear screen a click gives focus back to the game.
ipcMain.handle("removeSkill", async (_e, name: string) => edited(await removeSkillByName(String(name)), true));
ipcMain.handle("removeSupport", async (_e, skill: string, support: string) => edited(await removeSupportByName(String(skill), String(support)), true));
// Adding a support keeps the panel's focus: the player is typing in its box.
ipcMain.handle("addSupport", async (_e, skill: string, support: string) => edited(await addSupportByName(String(skill), String(support)), false));
ipcMain.handle("supportNames", () => supportNames());
ipcMain.handle("recordPick", async (_e, name: string) => {
  log("recordPick", { name: String(name) });
  const info = await pickRecordedSupport(String(name));
  armRecordTimer();
  giveFocusBack();
  return info;
});
ipcMain.handle("recordGranted", async (_e, name: string) => {
  log("recordGranted", { name: String(name) });
  const info = await recordGrantedSkill(String(name));
  armRecordTimer();
  giveFocusBack();
  return info;
});
ipcMain.handle("recordPickSkill", async (_e, name: string) => {
  log("recordPickSkill", { name: String(name) });
  const info = await pickRecordedSkill(String(name));
  armRecordTimer();
  giveFocusBack();
  return info;
});
ipcMain.handle("addGem", async (_e, skill?: string) => {
  if (!currentGem || !currentItemText) return { ok: false, message: "No gem to save." };
  log("addGem", { gem: currentItemName ?? null, skill: skill ?? null });
  return addGemFromCard(currentItemText, skill ? String(skill) : undefined);
});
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
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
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
/** The player's character and recorded gear, so answers fit their build. */
function characterSummary(): string | undefined {
  const profile = getProfile();
  return profile ? profileSummary(profile) || undefined : undefined;
}

/** Sends the events of one answer to the panel, and keeps the unread-answer and Market-pin state in step. Ignores a question that was left behind. */
function answerSender(event: Electron.IpcMainEvent, id: number) {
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
    event.sender.send("answer", payload);
  };
}

/**
 * A price check (decision 0026): the item in the box as a Market card, from the engine alone. No model, no key.
 * The button, and a question that is only a price question ("price check", "what's this worth"), come here.
 */
async function instantPriceCheck(event: Electron.IpcMainEvent, question?: string): Promise<void> {
  const id = askId;
  currentThreadId ??= newThreadId();
  const threadId = currentThreadId;
  const asked = itemAsked(threadId);
  const report = asked.about.report;
  const send = answerSender(event, id);
  send({ type: "start", ...(asked.changed && asked.about.name ? { item: asked.about.name } : {}) });
  currentSources = [];
  const gem = !report && asked.about.text && looksLikeGem(asked.about.text) ? parseGem(asked.about.text) : undefined;
  if (!report && !gem) {
    send({ type: "error", text: "There is no item to price check." });
    return;
  }
  const name = report ? (report.item.name ?? report.item.baseType) : gem!.name;
  log("priceCheck", { item: name, rarity: report?.item.rarity ?? "Gem", asked: !!question });
  let r = report ? priceAnswer(report) : gemPriceAnswer(gem!, index?.data.gameVersion ?? "");
  // Experimental (decision 0027): with the setting on, a price from the trade site goes on top. Off: nothing is sent anywhere.
  const trade = priceService();
  if (trade && r.components["market:p1"]) {
    send({ type: "lookup", text: "Checking prices" });
    const priced = await withEstimate(r, trade);
    r = priced.answer;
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
    if (c.outcome) log("tradePrice", { outcome: c.outcome.kind });
  }
  send({ type: "final", text, components });
  log("answer", { priceCheck: true, rows: (components["market:p1"] as MarketCardData | undefined)?.rows.length ?? 0 });
  recordTurn({ id: threadId, item: asked.about.name, facts: asked.about.facts }, { q: question ?? `Price check: ${name}`, a: text, at: Date.now(), ...turnItem(asked), ...(Object.keys(components).length ? { components } : {}) });
  send({ type: "done" });
}

ipcMain.on("priceCheck", (event) => void instantPriceCheck(event));

ipcMain.on("ask", async (event, question: string) => {
  // With an item attached, a question that is only a price question never needs the model.
  if ((currentReport || currentGem) && isPriceQuestion(question)) return instantPriceCheck(event, question);
  const id = askId;
  currentThreadId ??= newThreadId();
  const threadId = currentThreadId;
  const asked = itemAsked(threadId);
  const { about } = asked;
  const send = answerSender(event, id);
  send({ type: "start", ...(asked.changed && about.name ? { item: about.name } : {}) });
  currentSources = [];
  const started = Date.now();
  log("ask", { question: question.slice(0, 120), thread: threadId, item: about.name, itemChanged: asked.changed });
  try {
    // Where the player is, from the log as it is now (decision 0023).
    await refreshFromLog();
    const place = currentPlace(getProfile()?.character?.name);
    log("place", { id: place?.id ?? null, level: place?.level ?? null });
    // The item's name and base type are weaker search hints beside the question itself.
    let terms = itemTerms(about.text);
    if (!terms.length && about.name) terms = [about.name];
    terms = [...terms, ...placeHint(question, place)];
    const gameVersion = detectedGameVersion() ?? index?.data.gameVersion;
    // Wiki pages older than the current patch get the notes' newer entries beside them; questions about changes also search the notes (decision 0024).
    const wiki = wikiContextFor(question, terms, patchCorrections(getPatchNotes(), gameVersion));
    const patchNotes = patchNotesContext(getPatchNotes(), question);
    const gameData = gameContextFor(question);
    log("wiki", { pages: wiki?.sources.map((s) => s.title) ?? [], gameData: gameData?.entries.map((e) => e.name) ?? [], notes: isChangeQuestion(question) ? (patchNotes ? "searched" : "none") : "skipped" });
    if (!aiOn()) {
      const dataSource = gameData ? [{ title: `Game data ${gameData.version}`, url: "" }] : [];
      if (wiki || gameData) send({ type: "sources", sources: [...dataSource, ...(wiki?.sources ?? [])], attribution: wiki?.attribution });
      // No AI key: show what the game data holds on a name in the question, else the best wiki excerpt itself.
      send({ type: "delta", text: gameData?.text ?? wiki?.excerpt ?? "Nothing on the wiki or in the game data matched that." });
      send({ type: "done" });
      return;
    }
    const hoveredGem = (): { gem: ParsedGem; gameVersion: string } | undefined => (!about.report && about.text && looksLikeGem(about.text) ? { gem: parseGem(about.text), gameVersion: index?.data.gameVersion ?? "" } : undefined);
    const options = {
      facts: about.facts,
      history: contextTurns(getThread(threadId)),
      itemChanged: asked.changed,
      question,
      wiki: wiki?.text,
      patchNotes,
      gameData: gameData && { text: gameData.text, version: gameData.version },
      character: characterSummary(),
      comparison: comparisonFactsFor(getProfile(), about.report, about.text, index),
      slotIds: gearSlotIds(getProfile()),
      compatNote: compatPromptNote(),
      place: place && placeLine(place, Date.now()),
      gameVersion,
      onText: (delta: string) => send({ type: "delta", text: delta }),
      onLookup: (label: string) => send({ type: "lookup", text: label }),
      refLookup: makeRefLookup({ report: about.report, profile: getProfile(), index }),
      index,
      hovered: () => about.report,
      hoveredGem,
    };
    // In the app test the model is a script; this branch can't run otherwise (testAiOn is only set by a test command).
    // The model names the pages it used on a last line (shown as links) and places components; both are resolved here.
    let finished;
    if (platform.simulated && testAiOn()) {
      const raw = await scriptedAnswer(buildMessages(options), options.onText);
      const cards = new Map<string, MarketCardData>();
      const call = takeMarketCall();
      let priced = false;
      let lastEstimate: ReturnType<typeof estimateInResult>;
      if (call && index) {
        const { __price, ...input } = call;
        const facts = __price ? await runPriceCheck({ index, profile: getProfile, cards, hovered: () => about.report, hoveredGem, estimate: tradeEstimate }) : runMarketTool({ index, profile: getProfile, cards }, input);
        log("marketFilters", { facts: facts.length, price: !!__price });
        priced = !!__price;
        lastEstimate = __price ? estimateInResult(facts) : undefined;
      }
      finished = finishAnswer(raw, options.refLookup, (marker, why) => log("componentDropped", { marker, why }), [], undefined, undefined, cards);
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
    recordTurn({ id: threadId, item: about.name, facts: about.facts }, { q: question, a: answer, at: Date.now(), ...turnItem(asked), ...(place?.name ? { area: place.name } : {}), ...(Object.keys(components).length ? { components } : {}), ...(sources.length ? { sources } : {}) });
    send({ type: "done" });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const hint = /api key|authentication|credential|401/i.test(message) ? " Check your API key in Settings." : "";
    log("askFailed", { ms: Date.now() - started, error: message });
    send({ type: "error", text: message + hint });
  }
});

// Question history: threads are saved in history.json; the renderer lists and resumes them over IPC.
ipcMain.handle("history:threads", () => listThreads());
ipcMain.handle("history:recall", () => questionRecall());
/** Ctrl+N and the "New" control: the conversation ends. The item copied during this opening stays attached (the page gets its chip); an older one goes. */
ipcMain.handle("thread:new", () => {
  log("newThread", { keepItem: itemFresh && !!currentItemText });
  dropAnswer();
  currentThreadId = undefined;
  if (!itemFresh) clearItem();
  return currentChip;
});
ipcMain.handle("history:resume", (_e, id: string) => {
  const thread = getThread(id);
  if (!thread) return null;
  dropAnswer();
  currentThreadId = thread.id;
  clearItem();
  ({ item: currentItemName, facts: currentFacts } = latestItem(thread));
  syncMarketPin();
  return thread;
});

/** `npm run demo`: show a sample item and save a screenshot of the panel to captures/demo.png. */
async function runDemo(w: BrowserWindow): Promise<void> {
  const { RARE_SWORD_ADVANCED } = await import("../engine/item/fixtures");
  if (!index) return;
  sendState({ kind: "ask" });
  attachItem(RARE_SWORD_ADVANCED);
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

app.whenReady().then(async () => {
  log("start", { version: app.getVersion(), packaged: app.isPackaged, electron: process.versions.electron });
  if (paths.seedDir) {
    const copied = await seedData(paths.seedDir, paths.dataDir, app.getVersion());
    if (copied.length) console.log(`Seeded ${copied.join(", ")} from the installer.`);
  }
  await Promise.all([loadStoredKeys(), loadSettings(), loadHistory(), loadProfile(), loadWikiIndex(), loadGameTables(), loadNotes()]);
  initTrade();
  void refreshFromLog();
  await refreshGameVersion();
  win = createWindow();
  const hotkey = applyHotkey(getSettings().hotkey);
  if (!platform.simulated) createTray();
  // Both only count while the game or the panel is the active window; the keys work normally everywhere else.
  const inUse = () => platform.gameIsForeground() || platform.panelFocused(win);
  platform.startInput(
    inUse,
    () => void onHotkey(),
    // Esc ends the gear screen's session. The game still receives the key.
    () => {
      // Esc in the game usually closes the Market: the card has done its job.
      if (marketPin && panelOpen() && inUse()) {
        log("escape", { market: true });
        hidePanel();
        return;
      }
      if (!isRecording()) return;
      // A text box in the gear screen handles its own Esc (it closes the box).
      if (fieldFocused && platform.panelFocused(win)) return;
      log("escape", { recording: true, game: platform.gameIsForeground(), focused: platform.panelFocused(win) });
      if (inUse()) void closeGear();
    },
  );
  startCompanionIcon({ platform, panel: () => win, inputs: () => ({ recording: isRecording(), answer: answerState, panelOpen: panelOpen() }), inUse, toggle: toggleFromIcon, panelMoved: (origin, height) => {
    setPanelOrigin(origin, height);
    win?.webContents.send("reveal", panelOrigin, panelAnchor);
  } });
  log("ready", { hotkey: registeredHotkey, ok: hotkey.ok, game: detectedGameVersion() ?? null, logs: logDir() });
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
  if (platform.simulated) {
    // The app test cannot wait two minutes.
    registerTestCommand("recordIdle", (c) => ((recordIdleMs = Number(c.arg ?? 120_000)), true));
  }
  if (platform.simulated) startTestControl(win, () => ({ clickable: panelVisible && panelClickable, open: panelOpen(), recording: isRecording(), winOpacity: win!.getOpacity(), copied: copiedInTest }));
  else {
    startAutoUpdate();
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
  platform.screenReader.stop();
  platform.stopInput();
});
app.on("window-all-closed", () => {
  /* keep running in the tray */
});
