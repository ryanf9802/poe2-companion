import { BrowserWindow, ipcMain, screen, type Rectangle } from "electron";
import path from "node:path";
import { clampToArea, displayFor, iconState, isSavedPosition, resolvePosition, STATE_LABELS, toSaved, DragTracker, VisibilityGate, type DisplayInfo, type IconInputs, type IconState } from "./companionIconLogic";
import { growsUp, panelPlacement, panelTopFor } from "./panelPlacement";
import type { Platform } from "./platform";
import { panelSize, snapNear } from "./panelSize";
import { paths } from "./paths";
import { getSettings, saveSettings } from "./settings";
import { registerTestCommand, setSimulatedCursor } from "./testPlatform";

/**
 * The companion icon: a small round window over the game that opens and closes the panel, shows what the companion is doing,
 * and is where the panel opens from. Like the panel it is never hidden (that would make Windows flip a borderless game's
 * presentation mode): when it isn't wanted it has opacity 0 and ignores the mouse. It never takes focus, so clicking it
 * doesn't pull the player out of the game, and it sends no input to anything.
 */

export const ICON_SIZE = 56;
/** How often the foreground window is checked. Nothing else runs on a timer, and nothing happens when nothing changed. */
const CHECK_MS = 300;

export interface IconHost {
  platform: Platform;
  panel(): BrowserWindow | undefined;
  /** What the app is doing right now. */
  inputs(): { answer: IconInputs["answer"]; panelOpen: boolean };
  /** Is the game or the panel the active window? */
  inUse(): boolean;
  /** Click on the icon: open the panel on the question box (or the unread answer), or close it. */
  toggle(): void;
  /** The open panel followed a dragged icon: it may now open from another side or edge. */
  panelMoved(): void;
}

let host: IconHost;
let win: BrowserWindow | undefined;
let bounds: Rectangle = { x: 0, y: 0, width: ICON_SIZE, height: ICON_SIZE };
const tracker = new DragTracker();
const gate = new VisibilityGate();
let problem = false;
let visible = false;
let sent = "";
let ready = false;
let timer: NodeJS.Timeout | undefined;
let override: Partial<IconInputs> | undefined;

const displays = (): DisplayInfo[] => screen.getAllDisplays().map((d) => ({ id: d.id, workArea: d.workArea }));

function savedPosition() {
  const p = getSettings().companionIconPos;
  return isSavedPosition(p) ? p : undefined;
}

/** Where the icon belongs: its saved place (or the default), on a display that is connected now. */
function homeBounds(): Rectangle {
  return resolvePosition(savedPosition(), displays(), screen.getPrimaryDisplay().id, ICON_SIZE);
}

function workAreaOfIcon(): Rectangle {
  return (displayFor(bounds, displays()) ?? { workArea: screen.getPrimaryDisplay().workArea }).workArea;
}

/** The icon, wherever it is, even when it is turned off: the panel still opens from the spot it would have. */
export function iconBounds(): Rectangle {
  return { ...bounds };
}

/** Where the panel opens, beside the icon (the panel is placed through this, by hotkey or by click, with the icon shown or not). Opening it counts as seeing a failure. */
export function panelSpot(width: number, height: number): { x: number; y: number; origin: { x: number; y: number } } {
  problem = false;
  return panelPlacement(bounds, { width, height }, workAreaOfIcon());
}

/**
 * The panel's new top edge when its height changed. It grows downward from an icon in the upper half of the screen and
 * upward from one in the lower half, so the edge nearest the icon stays put.
 */
export function panelTop(height: number): number {
  return panelTopFor(height, bounds, workAreaOfIcon());
}

/**
 * The most height the panel can have and still hold the edge nearest the icon still: the room between the icon and the screen edge it grows toward
 * (less the margin panelTopFor keeps below it), whatever the work area's share says.
 */
export function panelRoom(): number {
  const area = workAreaOfIcon();
  return growsUp(bounds, area) ? snapNear(bounds.y + bounds.height) - area.y : area.y + area.height - 8 - snapNear(bounds.y);
}

/** The work area the panel is placed in, for the height cap's share. */
export const panelArea = (): Rectangle => workAreaOfIcon();

/** Where the panel window goes beside the icon, without counting as opening it. */
export function panelPlacementNow(width: number, height: number): { x: number; y: number; origin: { x: number; y: number } } {
  return panelPlacement(bounds, { width, height }, workAreaOfIcon());
}

/** The panel's left edge beside the icon, at its intended width. Pure: it doesn't count as opening the panel. */
export function panelLeft(): number {
  return panelPlacement(bounds, panelSize(), workAreaOfIcon()).x;
}

/** Does the panel open upward from where the icon is now? */
export function panelGrowsUp(): boolean {
  return growsUp(bounds, workAreaOfIcon());
}

/** The answer events of the last question: a failure shows on the icon until the panel is opened. */
export function noteAnswer(type: string): void {
  if (type === "start") problem = false;
  else if (type === "error") problem = !host.inputs().panelOpen;
}

function currentState(): { state: IconState; open: boolean } {
  const inp = host.inputs();
  const state = iconState({ answer: inp.answer, problem, ...override });
  return { state, open: inp.panelOpen };
}

/** A timer or a late callback can run after the window is closed at quit: calls on a destroyed window throw. */
function live(w: BrowserWindow | undefined): boolean {
  return !!w && !w.isDestroyed();
}

function push(): void {
  if (!live(win) || !ready) return;
  const { state, open } = currentState();
  const key = `${state}|${open}`;
  if (key === sent) return;
  sent = key;
  win!.webContents.send("iconState", { state, open, label: STATE_LABELS[state] });
}

function setVisible(next: boolean): void {
  if (!live(win) || next === visible) return;
  visible = next;
  win!.setOpacity(next ? 1 : 0);
  win!.setIgnoreMouseEvents(!next);
}

function tick(): void {
  setVisible(gate.update(getSettings().showCompanionIcon && host.inUse()));
  if (visible) push();
}

function place(rect: Rectangle): void {
  bounds = rect;
  if (live(win)) win!.setBounds(rect);
}

/** The panel follows the icon while it is dragged, so the two never come apart. */
function followWithPanel(): void {
  const panel = host.panel();
  if (!panel || !host.inputs().panelOpen) return;
  // The room changed with the icon: the main process lays the panel window out again for it (one setBounds).
  host.panelMoved();
}

function dragTo(pos: { x: number; y: number }): void {
  const wanted = { x: pos.x, y: pos.y, width: ICON_SIZE, height: ICON_SIZE };
  const d = displayFor(wanted, displays());
  place(d ? clampToArea(wanted, d.workArea) : wanted);
  followWithPanel();
}

function fromWindow(e: Electron.IpcMainEvent): boolean {
  return live(win) && e.sender === win!.webContents;
}

/** Create the icon window. Safe to call once, after the app is ready. */
export function startCompanionIcon(h: IconHost): void {
  host = h;
  bounds = homeBounds();
  win = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    webPreferences: { preload: path.join(paths.appDir, "out", "iconPreload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: h.platform.simulated },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  void win.loadFile(path.join(paths.appDir, "out", "icon.html"));
  const w = win;
  w.once("ready-to-show", () => {
    if (w.isDestroyed()) return;
    w.setOpacity(0);
    w.setIgnoreMouseEvents(true);
    h.platform.present(w);
  });

  ipcMain.on("icon:ready", (e) => {
    if (!fromWindow(e)) return;
    ready = true;
    sent = "";
    push();
  });
  ipcMain.on("icon:down", (e) => {
    if (fromWindow(e)) tracker.start(h.platform.cursor(), bounds);
  });
  ipcMain.on("icon:move", (e) => {
    if (!fromWindow(e)) return;
    const pos = tracker.move(h.platform.cursor());
    if (pos) dragTo(pos);
  });
  ipcMain.on("icon:up", (e) => {
    if (!fromWindow(e)) return;
    // The release itself is the last position of the drag.
    const last = tracker.move(h.platform.cursor());
    if (last) dragTo(last);
    const { click, dragged } = tracker.end();
    if (dragged) {
      const saved = toSaved(bounds, displays());
      if (saved) void saveSettings({ companionIconPos: saved });
    } else if (click) h.toggle();
  });
  ipcMain.on("icon:cancel", (e) => {
    if (fromWindow(e)) tracker.end();
  });

  // A screen that changed size, or was added or removed, must not strand the icon off screen.
  const rehome = () => {
    if (!tracker.active) place(homeBounds());
  };
  screen.on("display-added", rehome);
  screen.on("display-removed", rehome);
  screen.on("display-metrics-changed", rehome);

  timer = setInterval(tick, CHECK_MS);
  if (h.platform.simulated) registerTestCommands();
}

export function stopCompanionIcon(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

/** Commands for the app test. They act on this window's page like a pointer would; the desktop is never touched. */
function registerTestCommands(): void {
  type C = { arg?: string; x?: number; y?: number };
  const pointer = (type: "mouseDown" | "mouseMove" | "mouseUp", c: C) => {
    // A hidden icon ignores the mouse, so it can't be clicked.
    if (!win || !visible) return false;
    if (c.x !== undefined && c.y !== undefined) setSimulatedCursor(c.x, c.y);
    win.webContents.sendInputEvent({ type, x: 28, y: 28, button: "left", clickCount: 1, modifiers: type === "mouseMove" ? ["leftbuttondown"] : [] });
    return true;
  };
  registerTestCommand("iconDown", (c: C) => pointer("mouseDown", c));
  registerTestCommand("iconMove", (c: C) => pointer("mouseMove", c));
  registerTestCommand("iconUp", (c: C) => pointer("mouseUp", c));
  registerTestCommand("iconLook", () => ({ ...currentState(), visible, bounds, workArea: workAreaOfIcon(), opacity: win?.getOpacity(), problem, growsUp: growsUp(bounds, workAreaOfIcon()) }));
  registerTestCommand("iconForce", (c: C) => {
    override = c.arg === "thinking" ? { answer: "waiting" } : c.arg === "problem" ? { problem: true } : undefined;
    push();
    return true;
  });
  registerTestCommand("iconAnswer", (c: C) => (noteAnswer(c.arg ?? ""), true));
  registerTestCommand("iconRehome", () => (place(homeBounds()), bounds));
  registerTestCommand("iconShot", async (c: C) => {
    const { writeFileSync } = await import("node:fs");
    const image = await win!.webContents.capturePage();
    writeFileSync(c.arg!, image.toPNG());
    writeFileSync(c.arg!.replace(/\.png$/, "-4x.png"), image.resize({ width: ICON_SIZE * 4, quality: "good" }).toPNG());
    return true;
  });
}
