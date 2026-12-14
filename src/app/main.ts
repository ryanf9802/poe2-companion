import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, screen } from "electron";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { analyzeItem } from "../engine/analyze";
import { GameDataIndex } from "../engine/data/gamedata";
import { downloadGameData, latestUpstreamVersion } from "../engine/data/download";
import type { GameData } from "../engine/data/types";
import { parseItem } from "../engine/item/parse";
import { summarizeReport } from "../engine/summary";
import { ask, aiConfigured, loadStoredKey, setApiKey, type Turn } from "./ai";
import { copyHoveredItem } from "./capture";

const HOTKEY = process.env.POE2_HOTKEY ?? "Control+Alt+D";
const WIDTH = 560;
const HEIGHT = 720;

let win: BrowserWindow | undefined;
let index: GameDataIndex | undefined;
let currentFacts: string | undefined;
let history: Turn[] = [];
let askId = 0;

const appDir = app.getAppPath();
const dataFile = path.join(appDir, "data", "game-data.json");
const capturesDir = path.join(appDir, "captures");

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
  } else {
    // Refresh in the background when upstream has a newer export (decision 0003).
    void latestUpstreamVersion()
      .then(async (latest) => {
        if (latest && latest !== data!.gameVersion) {
          console.log(`Game data ${data!.gameVersion} → ${latest}, updating...`);
          const fresh = await downloadGameData();
          await writeFile(dataFile, JSON.stringify(fresh));
          index = new GameDataIndex(fresh);
        }
      })
      .catch((err: unknown) => console.warn("Game data update check failed:", err));
  }
  console.log(`Game data ${data.gameVersion}: ${data.mods.length} mods, ${data.bases.length} bases`);
  return new GameDataIndex(data);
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
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  void w.loadFile(path.join(appDir, "out", "index.html"));
  w.on("blur", () => w.hide());
  return w;
}

function showNearCursor(w: BrowserWindow): void {
  const cursor = screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(cursor).workArea;
  const [width, height] = w.getSize() as [number, number];
  const x = Math.min(Math.max(area.x, cursor.x + 24), area.x + area.width - width);
  const y = Math.min(Math.max(area.y, cursor.y - height / 3), area.y + area.height - height);
  w.setPosition(Math.round(x), Math.round(y));
  w.show();
  w.focus();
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

async function onHotkey(): Promise<void> {
  if (!win) return;
  if (win.isVisible() && win.isFocused()) {
    win.hide();
    return;
  }
  const aiReady = aiConfigured();
  askId++;
  history = [];
  currentFacts = undefined;

  const text = await copyHoveredItem();
  if (!text) {
    win.webContents.send("state", {
      kind: "empty",
      message: "No item under the cursor. Ask anything about the game.",
      aiReady,
    });
    showNearCursor(win);
    return;
  }

  void saveCapture(text);
  try {
    if (!index) throw new Error("Game data is still loading. Try again in a moment.");
    const report = analyzeItem(parseItem(text), index);
    currentFacts = summarizeReport(report);
    win.webContents.send("state", { kind: "item", report, facts: currentFacts, aiReady });
  } catch (err) {
    win.webContents.send("state", { kind: "error", message: err instanceof Error ? err.message : String(err), aiReady });
  }
  showNearCursor(win);
}

ipcMain.on("hide", () => win?.hide());
ipcMain.on("copy", (_e, text: string) => void clipboard.writeText(text));
ipcMain.handle("setKey", async (_e, key: string) => {
  try {
    await setApiKey(key);
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
});
ipcMain.on("ask", async (event, question: string) => {
  const id = askId;
  const send = (payload: { type: string; text?: string }) => {
    if (id === askId) event.sender.send("answer", payload);
  };
  send({ type: "start" });
  try {
    const answer = await ask(currentFacts, history, question, (delta) => send({ type: "delta", text: delta }));
    if (id === askId) history.push({ role: "user", content: question }, { role: "assistant", content: answer });
    send({ type: "done" });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const hint = /api key|authentication|credential|401/i.test(message)
      ? " Paste a valid Anthropic API key into the box to turn AI answers on."
      : "";
    send({ type: "error", text: message + hint });
  }
});

/** `npm run demo`: show a sample item and save a screenshot of the panel to captures/demo.png. */
async function runDemo(w: BrowserWindow): Promise<void> {
  const { RARE_SWORD_ADVANCED } = await import("../engine/item/fixtures");
  if (!index) return;
  const report = analyzeItem(parseItem(RARE_SWORD_ADVANCED), index);
  currentFacts = summarizeReport(report);
  w.webContents.send("state", { kind: "item", report, facts: currentFacts, aiReady: aiConfigured() });
  w.removeAllListeners("blur");
  w.center();
  w.show();
  await new Promise((r) => setTimeout(r, 800));
  const image = await w.webContents.capturePage();
  await mkdir(capturesDir, { recursive: true });
  await writeFile(path.join(capturesDir, "demo.png"), image.toPNG());
  console.log(`Saved ${path.join(capturesDir, "demo.png")}`);
  console.log(currentFacts);
  if (process.argv.includes("--exit")) app.quit();
}

app.whenReady().then(async () => {
  await loadStoredKey();
  win = createWindow();
  const ok = globalShortcut.register(HOTKEY, () => void onHotkey());
  console.log(ok ? `Ready. Hover an item in PoE2 and press ${HOTKEY}.` : `Could not register ${HOTKEY}; another app may be using it.`);
  try {
    index = await loadGameData();
  } catch (err) {
    console.error("Failed to load game data:", err);
  }
  if (process.argv.includes("--demo")) {
    win.webContents.once("did-finish-load", () => void runDemo(win!));
    if (!win.webContents.isLoading()) void runDemo(win);
  }
});

app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => {
  /* keep running in the background */
});
