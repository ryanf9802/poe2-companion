import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, screen, shell, Tray } from "electron";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { analyzeItem } from "../engine/analyze";
import { GameDataIndex } from "../engine/data/gamedata";
import { downloadGameData, latestUpstreamVersion } from "../engine/data/download";
import type { GameData } from "../engine/data/types";
import { parseItem } from "../engine/item/parse";
import { summarizeReport } from "../engine/summary";
import { ask, aiConfigured, clearApiKey, loadStoredKey, setApiKey } from "./ai";
import { copyHoveredItem } from "./capture";
import { compatPromptNote, compatReport, dataLagsGame, detectedGameVersion, refreshGameVersion, setDataRefreshing, setDataVersion } from "./compat";
import { focusGame, gameIsForeground, rememberGameWindow } from "./foreground";
import { contextTurns } from "./history";
import { getThread, listThreads, loadHistory, newThreadId, questionRecall, recordTurn } from "./historyStore";
import { pauseHotkey, setHotkey, startHotkey, stopHotkey, watchEscape } from "./hotkey";
import {
  currentRecording,
  finishRecording,
  gearCount,
  getBuild,
  getProfile,
  isRecording,
  loadProfile,
  noteRecording,
  panelInfo,
  recordCapture,
  refreshFromLog,
  saveBuild,
  startRecording,
  undoLastRecord,
  wearItem,
  type RecordingInfo,
} from "./profile";
import { profileSummary, type SlotId } from "../engine/profile";
import { paths } from "./paths";
import { seedData } from "./seed";
import { getSettings, loadSettings, saveSettings, type Settings } from "./settings";
import { startAutoUpdate } from "./updater";
import { loadWikiIndex, wikiContextFor, wikiReady } from "./wiki";

const WIDTH = 440;
const HEIGHT = 560;
/** Hide the unfocused panel when the cursor moves this far from where it opened (and isn't over the panel). */
const HIDE_DISTANCE = 260;

let win: BrowserWindow | undefined;
let tray: Tray | undefined;
let index: GameDataIndex | undefined;
let currentFacts: string | undefined;
let currentItemText: string | undefined;
/** The conversation new questions continue; undefined until the first question of a thread. */
let currentThreadId: string | undefined;
let currentItemName: string | undefined;
let askId = 0;
let anchor: { x: number; y: number } | undefined;
let watchTimer: NodeJS.Timeout | undefined;
let registeredHotkey = "";
let busy = false;
let panelVisible = false;
/** Recording mode ends after this long without a hotkey press. The timer only ends the mode; it never reads anything. */
const RECORD_IDLE_MS = 2 * 60_000;
let recordTimer: NodeJS.Timeout | undefined;

const appDir = paths.appDir;
const dataFile = path.join(paths.dataDir, "game-data.json");
const capturesDir = paths.capturesDir;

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
      console.log(`Game data ${index.data.gameVersion} -> ${latest}, updating...`);
      const fresh = await downloadGameData();
      await writeFile(dataFile, JSON.stringify(fresh));
      index = new GameDataIndex(fresh);
      setDataVersion(fresh.gameVersion);
    }
  } catch (err) {
    console.warn("Game data update check failed:", err);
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
    updateTray();
    if (dataLagsGame()) void refreshGameData();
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
    },
  });
  w.setAlwaysOnTop(true, "screen-saver");
  void w.loadFile(path.join(appDir, "out", "index.html"));
  // Blur only happens after the panel had focus (it opens without focus): clicking back into the game closes it.
  w.on("blur", () => hidePanel(false));
  // The window stays on screen for the app's whole life, invisible and click-through while closed.
  // Showing and hiding a window over a borderless DX12 game makes Windows switch the game's
  // presentation mode, which looks like flipping in and out of exclusive fullscreen.
  w.once("ready-to-show", () => {
    w.setOpacity(0);
    w.setIgnoreMouseEvents(true);
    w.showInactive();
  });
  return w;
}

/** Is the panel open (opaque and clickable)? The window itself is always shown. */
function panelOpen(): boolean {
  return panelVisible;
}

/**
 * Open the panel. Without focus by default, so the game keeps focus, sound and its tooltip.
 * Placed on the opposite half of the screen from the cursor, so it doesn't cover the tooltip.
 */
function showPanel(focus: boolean): void {
  if (!win) return;
  if (!panelVisible) {
    const cursor = screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(cursor).workArea;
    const [width, height] = win.getSize() as [number, number];
    const onRight = cursor.x > area.x + area.width / 2;
    const margin = Math.round(area.width * 0.04);
    const x = onRight ? area.x + margin : area.x + area.width - width - margin;
    const y = Math.min(Math.max(area.y + 8, cursor.y - height / 3), area.y + area.height - height - 8);
    win.setPosition(Math.round(x), Math.round(y));
  }
  anchor = screen.getCursorScreenPoint();
  panelVisible = true;
  win.setIgnoreMouseEvents(false);
  win.setOpacity(1);
  if (!win.isVisible()) win.showInactive();
  if (focus) {
    stopCursorWatch();
    rememberGameWindow();
    win.focus();
    win.webContents.send("focusInput");
  } else {
    startCursorWatch();
  }
}

/** Close the panel: invisible and click-through. Hands focus back to the game if the panel had it. */
function hidePanel(returnFocus = true): void {
  if (!win || !panelVisible) return;
  panelVisible = false;
  stopCursorWatch();
  const hadFocus = win.isFocused();
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  if (hadFocus && returnFocus) focusGame();
}

function startCursorWatch(): void {
  stopCursorWatch();
  watchTimer = setInterval(() => {
    if (!win || !panelVisible || win.isFocused() || !anchor) return;
    const c = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const overPanel = c.x >= b.x && c.x <= b.x + b.width && c.y >= b.y && c.y <= b.y + b.height;
    if (!overPanel && Math.hypot(c.x - anchor.x, c.y - anchor.y) > HIDE_DISTANCE) hidePanel();
  }, 120);
}

function stopCursorWatch(): void {
  if (watchTimer) clearInterval(watchTimer);
  watchTimer = undefined;
}

function sendState(state: object): void {
  win?.webContents.send("state", { ...state, aiReady: aiConfigured(), wikiReady: wikiReady(), settings: getSettings(), build: getBuild(), gearCount: gearCount(), compatNotice: compatReport().notice });
}

async function saveCapture(text: string): Promise<void> {
  try {
    await mkdir(capturesDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await writeFile(path.join(capturesDir, `${stamp}.txt`), text);
  } catch (err) {
    console.warn("Could not save capture:", err);
  }
}

function showItem(text: string): void {
  askId++;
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
    currentFacts = undefined;
    sendState({ kind: "error", message: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * The app's one hotkey:
 * - over an item: show it (panel without focus)
 * - again on the same item, or over nothing: focus the panel to ask or change settings
 * - while the panel has focus: close it
 */
async function onHotkey(): Promise<void> {
  if (!win || busy) return;
  if (panelOpen() && win.isFocused()) {
    hidePanel();
    return;
  }
  busy = true;
  try {
    if (isRecording()) {
      await onRecordingHotkey();
      return;
    }
    const text = await copyHoveredItem();
    if (text) await Promise.all([refreshFromLog(), checkGameVersion()]);
    const visible = panelOpen();
    if (text && (!visible || text !== currentItemText)) {
      showItem(text);
      showPanel(false);
    } else if (visible) {
      showPanel(true);
    } else {
      askId++;
      currentThreadId = undefined;
      currentItemName = undefined;
      currentFacts = undefined;
      currentItemText = undefined;
      sendState({ kind: "empty", message: "No item under the cursor." });
      showPanel(true);
    }
  } finally {
    busy = false;
  }
}

// ---------- gear recording ----------

function armRecordTimer(): void {
  if (recordTimer) clearTimeout(recordTimer);
  recordTimer = setTimeout(() => void endRecording(true), RECORD_IDLE_MS);
}

/** Show the checklist or summary without taking focus from the game. */
function showRecording(info: RecordingInfo): void {
  sendState({ kind: "recording", info });
  showPanel(false);
}

/** Leave recording mode and show the summary. `onlyIfOpen` keeps a timed-out session from popping the panel up. */
async function endRecording(onlyIfOpen = false): Promise<void> {
  if (!isRecording()) return;
  if (recordTimer) clearTimeout(recordTimer);
  recordTimer = undefined;
  const info = await finishRecording();
  if (!onlyIfOpen || panelOpen()) showRecording(info);
  else sendState({ kind: "recording", info });
}

/** One press while recording: one copy keypress, then straight to the slot. The panel never takes focus. */
async function onRecordingHotkey(): Promise<void> {
  const text = await copyHoveredItem();
  armRecordTimer();
  if (!text) {
    showRecording(noteRecording("No item under the cursor."));
    return;
  }
  await refreshFromLog();
  const info = await recordCapture(text);
  if (!info.active && recordTimer) {
    clearTimeout(recordTimer);
    recordTimer = undefined;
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
      { label: "Settings", click: openSettings },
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
  const y = Math.min(b.y, area.y + area.height - h - 8);
  win.setBounds({ x: b.x, y: Math.max(area.y, y), width: b.width, height: h });
});
ipcMain.on("focus", () => {
  stopCursorWatch();
  rememberGameWindow();
  win?.focus();
});
ipcMain.handle("wear", async (_e, slot: SlotId) => {
  if (!currentItemText) return { ok: false, message: "No item to save." };
  const result = await wearItem(slot, currentItemText);
  return { ...result, profile: panelInfo(currentItemText) };
});
ipcMain.handle("setBuild", async (_e, text: string) => ({ ok: true, build: await saveBuild(String(text ?? "")) }));
ipcMain.on("recordStart", () => {
  startRecording();
  armRecordTimer();
  // Hand focus back to the game; the checklist appears with the first item you press the hotkey over.
  hidePanel();
  sendState({ kind: "recording", info: currentRecording() });
});
ipcMain.handle("recordUndo", async () => {
  const info = await undoLastRecord();
  armRecordTimer();
  return info;
});
ipcMain.on("recordDone", () => void endRecording());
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
    if (id === askId) event.sender.send("answer", payload);
  };
  send({ type: "start" });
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
    if (wiki) send({ type: "sources", sources: wiki.sources, attribution: wiki.attribution });
    if (!aiConfigured()) {
      // No AI key: show the best wiki excerpt itself.
      send({ type: "delta", text: wiki?.excerpt ?? "Nothing on the wiki matched that." });
      send({ type: "done" });
      return;
    }
    const answer = await ask(
      currentFacts,
      contextTurns(getThread(threadId)),
      question,
      (delta) => send({ type: "delta", text: delta }),
      wiki?.text,
      characterSummary(),
      compatPromptNote(),
    );
    if (id === askId) recordTurn({ id: threadId, item: currentItemName, facts: currentFacts }, { q: question, a: answer, at: Date.now() });
    send({ type: "done" });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const hint = /api key|authentication|credential|401/i.test(message) ? " Check your API key in Settings." : "";
    send({ type: "error", text: message + hint });
  }
});

// Question history: threads are saved in history.json; the renderer lists and resumes them over IPC.
ipcMain.handle("history:threads", () => listThreads());
ipcMain.handle("history:recall", () => questionRecall());
ipcMain.handle("history:current", () => getThread(currentThreadId) ?? null);
ipcMain.on("history:newThread", () => {
  askId++;
  currentThreadId = undefined;
});
ipcMain.handle("history:resume", (_e, id: string) => {
  const thread = getThread(id);
  if (!thread) return null;
  askId++;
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
  if (paths.seedDir) {
    const copied = await seedData(paths.seedDir, paths.dataDir, app.getVersion());
    if (copied.length) console.log(`Seeded ${copied.join(", ")} from the installer.`);
  }
  await Promise.all([loadStoredKey(), loadSettings(), loadHistory(), loadProfile(), loadWikiIndex()]);
  void refreshFromLog();
  await refreshGameVersion();
  win = createWindow();
  const hotkey = applyHotkey(getSettings().hotkey);
  createTray();
  // Fires only while the game or the panel is the active window; the key works normally everywhere else.
  startHotkey(() => gameIsForeground() || !!win?.isFocused(), () => void onHotkey());
  // Esc ends gear recording (the only thing it does). The game still receives the key.
  watchEscape(() => {
    if (isRecording() && (gameIsForeground() || win?.isFocused())) void endRecording();
  });
  console.log(hotkey.ok ? `Ready. In PoE2, hover an item and press ${registeredHotkey}.` : `Hotkey problem: ${hotkey.message} Change it in Settings (tray icon).`);
  try {
    index = await loadGameData();
    void refreshGameData();
  } catch (err) {
    console.error("Failed to load game data:", err);
  }
  startAutoUpdate();
  if (process.argv.includes("--demo")) {
    if (win.webContents.isLoading()) win.webContents.once("did-finish-load", () => void runDemo(win!));
    else void runDemo(win);
  }
});

app.on("will-quit", () => stopHotkey());
app.on("window-all-closed", () => {
  /* keep running in the tray */
});
