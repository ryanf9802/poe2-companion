import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, screen, shell, Tray } from "electron";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { analyzeItem } from "../engine/analyze";
import { GameDataIndex } from "../engine/data/gamedata";
import { downloadGameData, latestUpstreamVersion } from "../engine/data/download";
import type { GameData } from "../engine/data/types";
import { parseItem } from "../engine/item/parse";
import { summarizeReport } from "../engine/summary";
import { WIKI_ATTRIBUTION } from "../engine/wiki/context";
import { splitSources } from "../engine/wiki/lookup";
import { ask, aiConfigured, clearApiKey, loadStoredKey, setApiKey } from "./ai";
import { compatPromptNote, compatReport, dataLagsGame, detectedGameVersion, refreshGameVersion, setDataRefreshing, setDataVersion } from "./compat";
import { AutoHide, distanceTo } from "./autoHide";
import { contextTurns } from "./history";
import { getThread, listThreads, loadHistory, newThreadId, questionRecall, recordTurn } from "./historyStore";
import { pauseHotkey, setHotkey } from "./hotkey";
import {
  currentRecording,
  finishRecording,
  gearCount,
  getBuild,
  getProfile,
  isRecording,
  loadProfile,
  notMe,
  noteRecording,
  panelInfo,
  recordCapture,
  refreshFromLog,
  saveBuild,
  startRecording,
  SLOT_COUNT,
  undoLastRecord,
  wearItem,
  whoLabel,
  type RecordingInfo,
} from "./profile";
import { profileSummary, type SlotId } from "../engine/profile";
import { paths } from "./paths";
import { realPlatform } from "./platform";
import { startTestControl, testPlatform } from "./testPlatform";
import { seedData } from "./seed";
import { getSettings, loadSettings, saveSettings, type Settings } from "./settings";
import { startAutoUpdate } from "./updater";
import { noteAnswer, panelSpot, panelTop, startCompanionIcon } from "./companionIcon";
import { loadWikiIndex, wikiContextFor, wikiReady } from "./wiki";
import { installCrashLogging, log, logDir } from "./log";

installCrashLogging();

const platform = process.env.POE2C_APP_TEST ? testPlatform : realPlatform;

const WIDTH = 440;
const HEIGHT = 560;

let win: BrowserWindow | undefined;
let tray: Tray | undefined;
let index: GameDataIndex | undefined;
let currentFacts: string | undefined;
let currentItemText: string | undefined;
/** The conversation new questions continue; undefined until the first question of a thread. */
let currentThreadId: string | undefined;
let currentItemName: string | undefined;
let askId = 0;
let autoHide: AutoHide | undefined;
/** The last question's answer: still coming, or finished but not on screen long enough to read. Reopening then shows it. */
let answerState: "none" | "waiting" | "unread" = "none";
const READ_MS = 5000;
let readTimer: NodeJS.Timeout | undefined;
let watchTimer: NodeJS.Timeout | undefined;
let registeredHotkey = "";
let busy = false;
let panelVisible = false;
/** Recording mode ends after this long without a hotkey press. The timer only ends the mode; it never reads anything. */
const RECORD_IDLE_MS = 2 * 60_000;
let recordTimer: NodeJS.Timeout | undefined;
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
    if (latest && latest !== index.data.gameVersion) {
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
    if (dataLagsGame() && !platform.simulated) void refreshGameData();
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
    if (!ours && !isRecording() && !summaryTimer) hidePanel(false);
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

/**
 * Open the panel. Without focus by default, so the game keeps focus, sound and its tooltip.
 * Placed beside the companion icon (see companionIcon.ts), however it was opened.
 */
function showPanel(focus: boolean): void {
  if (!win) return;
  handingBack = false;
  log("showPanel", { focus, wasOpen: panelVisible });
  if (!panelVisible) {
    const [width, height] = win.getSize() as [number, number];
    const spot = panelSpot(width, height);
    win.setPosition(spot.x, spot.y);
  }
  autoHide = new AutoHide(platform.cursor());
  panelVisible = true;
  startReading();
  win.setIgnoreMouseEvents(false);
  win.setOpacity(1);
  if (!win.isVisible()) platform.present(win);
  if (focus) {
    stopCursorWatch();
    platform.rememberGameWindow();
    platform.focusPanel(win);
    win.webContents.send("focusInput");
  } else {
    startCursorWatch();
  }
}

/** Close the panel: invisible and click-through. Hands focus back to the game if the panel had it. */
function hidePanel(returnFocus = true): void {
  if (!win || !panelVisible) return;
  log("hidePanel", { returnFocus, hadFocus: platform.panelFocused(win) });
  panelVisible = false;
  if (readTimer) clearTimeout(readTimer);
  stopCursorWatch();
  const hadFocus = platform.panelFocused(win);
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  if (hadFocus && returnFocus) platform.focusGame();
}

function startCursorWatch(): void {
  stopCursorWatch();
  watchTimer = setInterval(() => {
    // While recording gear the player moves between slots, so the checklist stays put.
    if (!win || !panelVisible || platform.panelFocused(win) || !autoHide || isRecording() || summaryTimer) return;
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

function sendState(state: { kind: string } & Record<string, unknown>): void {
  if (summaryTimer) clearTimeout(summaryTimer);
  summaryTimer = undefined;
  log("state", { kind: state.kind, ...(state.kind === "recording" ? { recording: summarizeRecording(state.info as RecordingInfo) } : {}), ...(typeof state.message === "string" ? { message: state.message } : {}) });
  win?.webContents.send("state", { ...state, aiReady: aiConfigured(), wikiReady: wikiReady(), settings: getSettings(), build: getBuild(), gear: { saved: gearCount(), slots: SLOT_COUNT, who: whoLabel() }, compatNotice: compatReport().notice });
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

/** Leave the current question behind: a late answer to it is ignored. */
function dropAnswer(): void {
  askId++;
  answerState = "none";
}

function showItem(text: string): void {
  dropAnswer();
  currentThreadId = undefined;
  currentItemName = undefined;
  currentItemText = text;
  void saveCapture(text);
  try {
    if (!index) throw new Error("Game data is still loading. Try again in a moment.");
    const report = analyzeItem(parseItem(text), index);
    currentFacts = summarizeReport(report);
    currentItemName = report.item.name ?? report.item.baseType;
    sendState({ kind: "item", report, facts: currentFacts, profile: panelInfo(text) });
  } catch (err) {
    log("showItemFailed", err instanceof Error ? err : { error: String(err) });
    currentFacts = undefined;
    sendState({ kind: "error", message: err instanceof Error ? err.message : String(err) });
  }
}

let pressId = 0;
/** We are giving focus back to the game ourselves with the panel staying up, so the blur that follows isn't the player leaving. */
let handingBack = false;
/** The game answered the copy after we'd stopped waiting (a slow frame): swap "No item" for the item. */
function onLateItem(text: string, press: number): void {
  const stillEmpty = press === pressId && !currentItemText && !currentThreadId && answerState === "none" && !isRecording();
  log("lateCapture", { item: itemLabel(text) ?? null, used: stillEmpty });
  if (!stillEmpty || !panelOpen()) return;
  showItem(text);
  showPanel(false);
  if (platform.panelFocused(win)) {
    handingBack = true;
    platform.focusGame();
  }
}

/**
 * The app's one hotkey:
 * - over an item: show it (panel without focus)
 * - again on the same item, or over nothing: the question box, focused
 * - while the panel has focus: close it
 */
async function onHotkey(): Promise<void> {
  const ctx = { panelOpen: panelOpen(), focused: platform.panelFocused(win), recording: isRecording(), busy };
  if (!win || busy) {
    log("hotkeyIgnored", ctx);
    return;
  }
  log("hotkey", ctx);
  platform.rememberGameWindow();
  if (panelOpen() && platform.panelFocused(win)) {
    // While recording, the hotkey on a focused panel ends recording, so there is always a way out.
    if (isRecording()) await endRecording();
    else hidePanel();
    return;
  }
  busy = true;
  try {
    if (isRecording()) {
      await onRecordingHotkey();
      return;
    }
    const started = Date.now();
    const press = ++pressId;
    const text = await platform.copyItem((late) => void onLateItem(late, press));
    log("capture", { item: itemLabel(text) ?? null, ms: Date.now() - started });
    // Not worth waiting for: they only matter to the next question and the version notice.
    if (text) void Promise.all([refreshFromLog(), checkGameVersion()]);
    const visible = panelOpen();
    if (!visible && answerState !== "none" && (!text || text === currentItemText)) {
      // The panel was closed before the player saw the answer: bring the conversation back.
      log("reopenAnswer", { answer: answerState });
      showPanel(true);
    } else if (text && (!visible || text !== currentItemText)) {
      showItem(text);
      showPanel(false);
    } else if (visible) {
      showPanel(true);
    } else {
      dropAnswer();
      currentThreadId = undefined;
      currentItemName = undefined;
      currentFacts = undefined;
      currentItemText = undefined;
      sendState({ kind: "empty" });
      showPanel(true);
    }
  } catch (err) {
    log("hotkeyFailed", err instanceof Error ? err : { error: String(err) });
  } finally {
    busy = false;
  }
}

/** A click on the companion icon: close the panel, or open it on the unread answer, or on the question box. Never copies an item. */
function toggleFromIcon(): void {
  if (!win || busy) return;
  log("iconClick", { open: panelOpen(), answer: answerState });
  if (panelOpen()) {
    hidePanel();
    return;
  }
  platform.rememberGameWindow();
  if (answerState === "none") {
    currentThreadId = undefined;
    currentItemName = undefined;
    currentFacts = undefined;
    currentItemText = undefined;
    sendState({ kind: "empty" });
  }
  showPanel(true);
}

// ---------- gear recording ----------

function summarizeRecording(info: RecordingInfo | undefined): Record<string, unknown> | undefined {
  if (!info) return undefined;
  return { active: info.active, filled: info.rows.filter((r) => r.state === "new").length, message: info.message, summary: info.summary };
}

function armRecordTimer(): void {
  if (recordTimer) clearTimeout(recordTimer);
  recordTimer = setTimeout(() => {
    log("recordIdleTimeout");
    void endRecording(true);
  }, RECORD_IDLE_MS);
}

/** Show the checklist or summary without taking focus from the game. */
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
  // Clicking a control in the panel gave it focus; the game needs it back for the next item.
  if (platform.panelFocused(win)) platform.focusGame();
}

/** Leave recording mode and show the summary. `onlyIfOpen` keeps a timed-out session from popping the panel up. */
async function endRecording(onlyIfOpen = false): Promise<void> {
  log("recordEnd", { recording: isRecording(), onlyIfOpen });
  if (!isRecording()) return;
  if (recordTimer) clearTimeout(recordTimer);
  recordTimer = undefined;
  const info = finishRecording();
  updateTray();
  if (!onlyIfOpen || panelOpen()) showRecording(info);
  else sendState({ kind: "recording", info });
}

/** One press while recording: one copy keypress, then straight to the slot. The panel never takes focus. */
async function onRecordingHotkey(): Promise<void> {
  const text = await platform.copyItem();
  log("recordCapture", { item: itemLabel(text) ?? null });
  armRecordTimer();
  if (!text) {
    showRecording(noteRecording("No item under the cursor."));
    return;
  }
  await refreshFromLog();
  const info = await recordCapture(text);
  if (!info.active) {
    if (recordTimer) clearTimeout(recordTimer);
    recordTimer = undefined;
    updateTray();
  }
  showRecording(info);
}

function openSettings(): void {
  if (!win) return;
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
      ...(isRecording() ? [{ label: "Stop recording gear", click: () => void endRecording() }] : []),
      { label: "Settings", click: openSettings },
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
ipcMain.on("resize", (_e, height: number) => {
  if (!win) return;
  const area = screen.getDisplayMatching(win.getBounds()).workArea;
  const h = Math.max(80, Math.min(Math.round(height), Math.round(area.height * 0.85)));
  const b = win.getBounds();
  if (Math.abs(b.height - h) < 2) return;
  const y = panelTop(b, h);
  win.setBounds({ x: b.x, y: Math.max(area.y, y), width: b.width, height: h });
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
ipcMain.on("recordStart", () => {
  log("recordStart");
  startRecording();
  updateTray();
  armRecordTimer();
  // Hand focus back to the game and keep the checklist on screen, without focus, while the player records.
  showRecording(currentRecording());
});
// The saved gear, opened from settings or the question box. It keeps the focus the panel already has.
ipcMain.on("openGear", () => sendState({ kind: "recording", info: currentRecording() }));
ipcMain.on("notMe", async () => {
  log("notMe", { who: whoLabel() ?? null });
  await notMe();
  sendState({ kind: "recording", info: currentRecording() });
});
ipcMain.handle("recordUndo", async () => {
  log("recordUndo");
  const info = await undoLastRecord();
  armRecordTimer();
  if (platform.panelFocused(win)) platform.focusGame();
  return info;
});
ipcMain.on("recordDone", () => void endRecording());
// The renderer's own events and errors.
ipcMain.on("log", (_e, event: string, data?: Record<string, unknown>) => log(`ui:${String(event)}`, data));
ipcMain.on("copy", (_e, text: string) => void clipboard.writeText(text));
// Source links under answers open in the default browser; only wiki pages are allowed.
ipcMain.on("openLink", (_e, url: string) => {
  if (/^https:\/\/www\.poe2wiki\.net\/wiki\//.test(url)) void shell.openExternal(url);
});
ipcMain.on("openSettings", () => sendState({ kind: "settings" }));
ipcMain.handle("setKey", async (_e, key: string) => {
  try {
    await setApiKey(key);
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
});
ipcMain.handle("clearKey", async () => {
  await clearApiKey();
  return { ok: true };
});
ipcMain.handle("saveSettings", async (_e, patch: Partial<Settings>) => {
  log("saveSettings", { keys: Object.keys(patch) });
  if (patch.hotkey !== undefined && patch.hotkey !== registeredHotkey) {
    const result = applyHotkey(patch.hotkey);
    if (!result.ok) return { ok: false, message: result.message, settings: getSettings() };
  }
  return { ok: true, settings: await saveSettings(patch) };
});
// While recording a new hotkey in settings, the current one must not fire.
ipcMain.on("pauseHotkey", (_e, paused: boolean) => pauseHotkey(paused));
/** The player's character and recorded gear, so answers fit their build. */
function characterSummary(): string | undefined {
  const profile = getProfile();
  return profile ? profileSummary(profile) || undefined : undefined;
}

ipcMain.on("ask", async (event, question: string) => {
  const id = askId;
  currentThreadId ??= newThreadId();
  const threadId = currentThreadId;
  const send = (payload: { type: string; text?: string; sources?: unknown; attribution?: string }) => {
    if (id !== askId) return;
    noteAnswer(payload.type);
    if (payload.type === "start") answerState = "waiting";
    else if (payload.type === "done" || payload.type === "error") {
      answerState = "unread";
      startReading();
    }
    event.sender.send("answer", payload);
  };
  send({ type: "start" });
  const started = Date.now();
  log("ask", { question: question.slice(0, 120), thread: threadId, item: currentItemName });
  try {
    // The item's name and base type are weaker search hints beside the question itself.
    let itemTerms: string[] = [];
    try {
      const item = currentItemText ? parseItem(currentItemText) : undefined;
      itemTerms = [item?.name, item?.baseType].filter((t): t is string => !!t);
    } catch {
      /* not a parseable item: search on the question alone */
    }
    if (!itemTerms.length && currentItemName) itemTerms = [currentItemName];
    const wiki = wikiContextFor(question, itemTerms);
    log("wiki", { pages: wiki?.sources.map((s) => s.title) ?? [] });
    if (!aiConfigured()) {
      if (wiki) send({ type: "sources", sources: wiki.sources, attribution: wiki.attribution });
      // No AI key: show the best wiki excerpt itself.
      send({ type: "delta", text: wiki?.excerpt ?? "Nothing on the wiki matched that." });
      send({ type: "done" });
      return;
    }
    const raw = await ask({
      facts: currentFacts,
      history: contextTurns(getThread(threadId)),
      question,
      wiki: wiki?.text,
      character: characterSummary(),
      compatNote: compatPromptNote(),
      onText: (delta) => send({ type: "delta", text: delta }),
      onLookup: (label) => send({ type: "lookup", text: label }),
    });
    // The model names the pages it used on a last line; show them as links instead.
    const { text: answer, sources } = splitSources(raw);
    send({ type: "final", text: answer });
    if (sources.length) send({ type: "sources", sources, attribution: WIKI_ATTRIBUTION });
    log("answer", { ms: Date.now() - started, chars: answer.length, stale: id !== askId });
    if (id === askId) recordTurn({ id: threadId, item: currentItemName, facts: currentFacts }, { q: question, a: answer, at: Date.now() });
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
ipcMain.handle("history:current", () => getThread(currentThreadId) ?? null);
ipcMain.on("history:newThread", () => {
  dropAnswer();
  currentThreadId = undefined;
});
ipcMain.handle("history:resume", (_e, id: string) => {
  const thread = getThread(id);
  if (!thread) return null;
  dropAnswer();
  currentThreadId = thread.id;
  currentFacts = thread.facts;
  currentItemName = thread.item;
  currentItemText = undefined;
  return thread;
});

/** `npm run demo`: show a sample item and save a screenshot of the panel to captures/demo.png. */
async function runDemo(w: BrowserWindow): Promise<void> {
  const { RARE_SWORD_ADVANCED } = await import("../engine/item/fixtures");
  if (!index) return;
  const report = analyzeItem(parseItem(RARE_SWORD_ADVANCED), index);
  currentFacts = summarizeReport(report);
  sendState({ kind: "item", report, facts: currentFacts });
  w.removeAllListeners("blur");
  w.center();
  w.showInactive();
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
  await Promise.all([loadStoredKey(), loadSettings(), loadHistory(), loadProfile(), loadWikiIndex()]);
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
    // Esc ends gear recording (the only thing it does). The game still receives the key.
    () => {
      if (!isRecording()) return;
      log("escape", { recording: true, game: platform.gameIsForeground(), focused: platform.panelFocused(win) });
      if (inUse()) void endRecording();
    },
  );
  startCompanionIcon({ platform, panel: () => win, inputs: () => ({ recording: isRecording(), answer: answerState, panelOpen: panelOpen() }), inUse, toggle: toggleFromIcon });
  log("ready", { hotkey: registeredHotkey, ok: hotkey.ok, game: detectedGameVersion() ?? null, logs: logDir() });
  console.log(hotkey.ok ? `Ready. In PoE2, hover an item and press ${registeredHotkey}.` : `Hotkey problem: ${hotkey.message} Change it in Settings (tray icon).`);
  try {
    index = await loadGameData();
    if (!platform.simulated) void refreshGameData();
  } catch (err) {
    console.error("Failed to load game data:", err);
    log("gameDataFailed", err instanceof Error ? err : { error: String(err) });
  }
  if (platform.simulated) startTestControl(win, () => ({ open: panelOpen(), recording: isRecording() }));
  else startAutoUpdate();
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
