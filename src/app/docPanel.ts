import path from "node:path";
import { BrowserWindow, ipcMain, screen } from "electron";
import type { Doc } from "../engine/docs/types";
import { log } from "./log";
import { onPanelPlaced } from "./panelSize";
import type { Rect } from "./panelPlacement";
import type { Platform } from "./platform";
import { requestSideHeight, sideHeight, sidePlacement } from "./sidePlacement";

// The document panel (decision 0031): its own window, docked beside the main panel with the same top edge. Main owns its size and position (the page
// only says what height it needs, and nothing is read back from the window); like the other windows it stays shown, transparent and click-through
// while closed, so a borderless game is never switched in and out of its presentation mode.

export interface DocPanelHost {
  platform: Platform;
  appDir: string;
  /** The main panel is open (opaque and clickable). */
  panelVisible(): boolean;
  /** The visible panel's intended rectangle (the box inside its window, not the window): never read from the window. */
  panelRect(): Rect;
  /** The documents of the conversation on screen. */
  docs(): Doc[];
  threadId(): string | undefined;
  /** The companion icon's rectangle, so the panel never lands on it. */
  icon(): Rect;
  /** Focus goes back to the main panel's question box. */
  handBack(): void;
  /** The window lost focus (main decides whether the whole panel closes). */
  blurred(): void;
}

const CLOSE_MS = 140;

/** App test only: the work area the document panel is placed in, to try the flip near a screen edge. */
export const testArea: { rect?: Rect } = {};

export class DocPanel {
  private win: BrowserWindow;
  private open = false;
  private selected = "";
  private shown = false;
  private intended: Rect = { x: 0, y: 0, width: 440, height: sideHeight() };
  private side: "left" | "right" = "right";
  private closeTimer: NodeJS.Timeout | undefined;
  /** Open when the main panel hid: it comes back with the panel on the same conversation, and only then. */
  private reopen: { threadId: string | undefined; doc: string } | undefined;
  private corrected = "";

  constructor(private readonly host: DocPanelHost) {
    const w = new BrowserWindow({
      ...this.intended,
      show: false,
      frame: false,
      resizable: false,
      transparent: true,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: { preload: path.join(host.appDir, "out", "sidePreload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: host.platform.simulated },
    });
    this.win = w;
    w.setAlwaysOnTop(true, "screen-saver");
    void w.loadFile(path.join(host.appDir, "out", "docpanel.html"));
    w.once("ready-to-show", () => {
      w.setOpacity(0);
      w.setIgnoreMouseEvents(true);
      host.platform.present(w);
    });
    // The same rule as the main panel: a size found off its intended one is set again once, never in a loop.
    w.on("resize", () => {
      if (!this.open) return;
      const [width, height] = w.getSize() as [number, number];
      if (Math.abs(width - this.intended.width) <= 2 && Math.abs(height - this.intended.height) <= 2) {
        this.corrected = "";
        return;
      }
      const key = `${this.intended.width}x${this.intended.height}`;
      if (this.corrected === key) return;
      this.corrected = key;
      log("sideSizeDrift", { want: this.intended, got: { width, height }, scale: screen.getDisplayMatching(w.getBounds()).scaleFactor });
      w.setBounds(this.intended);
    });
    w.on("blur", () => host.blurred());
    onPanelPlaced(() => this.sync());
    const mine = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean => e.sender === w.webContents;
    ipcMain.on("side:ready", (e) => mine(e) && this.push());
    ipcMain.on("side:close", (e) => mine(e) && this.close(true));
    ipcMain.on("side:focus", (e) => {
      if (!mine(e) || !this.open) return;
      host.platform.focusSide(w);
    });
    ipcMain.on("side:handback", (e) => mine(e) && host.handBack());
    ipcMain.on("side:select", (e, id: unknown) => {
      if (mine(e) && typeof id === "string") this.select(id);
    });
    ipcMain.on("side:resize", (e, wanted: unknown) => {
      if (!mine(e) || typeof wanted !== "number") return;
      const area = testArea.rect ?? screen.getDisplayMatching(host.panelRect()).workArea;
      if (requestSideHeight(wanted, area.height) !== undefined) this.sync();
    });
  }

  window(): BrowserWindow {
    return this.win;
  }
  isOpen(): boolean {
    return this.open;
  }
  focused(): boolean {
    return this.open && this.host.platform.sideFocused(this.win);
  }
  /** Where it is meant to be, while it is open. */
  bounds(): Rect | undefined {
    return this.open ? { ...this.intended } : undefined;
  }
  look(): Record<string, unknown> {
    return { open: this.open, doc: this.selected, side: this.side, intended: this.intended, opacity: this.win.getOpacity(), size: this.win.getSize(), at: this.win.getPosition() };
  }

  private push(): void {
    if (this.win.isDestroyed()) return;
    this.win.webContents.send("side:state", { docs: this.host.docs(), selected: this.selected });
  }

  /** The conversation's documents changed (a tick, the model): the panel shows them as they are now. */
  refresh(): void {
    if (this.open) this.push();
  }

  private select(id: string): void {
    if (!this.host.docs().some((d) => d.id === id)) return;
    this.selected = id;
    this.push();
  }

  /** Put the window beside the main panel, at its held height. */
  sync(): void {
    if (!this.open || this.win.isDestroyed()) return;
    const panel = this.host.panelRect();
    const area = testArea.rect ?? screen.getDisplayMatching(panel).workArea;
    const p = sidePlacement(panel, area, sideHeight(), this.host.icon());
    this.side = p.side;
    this.intended = { x: p.x, y: p.y, width: p.width, height: p.height };
    this.win.setBounds(this.intended);
  }

  /** Show a document beside the panel. Never takes focus. With the main panel closed it is kept for when it opens again. */
  show(docId?: string): void {
    const docs = this.host.docs();
    const doc = docs.find((d) => d.id === docId) ?? docs.find((d) => d.id === this.selected) ?? docs.at(-1);
    if (!doc) return;
    this.selected = doc.id;
    if (!this.host.panelVisible()) {
      this.reopen = { threadId: this.host.threadId(), doc: doc.id };
      return;
    }
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.closeTimer = undefined;
    const was = this.open;
    this.open = true;
    this.sync();
    this.push();
    this.win.setIgnoreMouseEvents(false);
    this.win.setOpacity(1);
    if (!this.win.isVisible()) this.host.platform.present(this.win);
    if (!was) this.win.webContents.send("side:reveal", this.side);
    log("sidePanel", { open: true, doc: doc.id, side: this.side });
  }

  private hideNow(): void {
    this.open = false;
    this.win.webContents.send("side:conceal");
    this.win.setIgnoreMouseEvents(true);
    this.closeTimer = setTimeout(() => {
      this.closeTimer = undefined;
      if (!this.open && !this.win.isDestroyed()) this.win.setOpacity(0);
    }, CLOSE_MS);
  }

  /** The player's ×, or a thread with no documents: closed, and not brought back. */
  close(forget = true): void {
    if (!this.open) return;
    if (forget) this.reopen = undefined;
    this.hideNow();
    log("sidePanel", { open: false });
  }

  /** The main panel hid: if this was open it is brought back with the panel, on the same conversation. */
  conceal(): void {
    if (!this.open) return;
    this.reopen = { threadId: this.host.threadId(), doc: this.selected };
    this.hideNow();
  }

  /** The main panel opened: back with it only if it was open when the panel hid (or an answer made a document while it was closed), and the conversation is the same. */
  restore(): void {
    const r = this.reopen;
    this.reopen = undefined;
    if (r && r.threadId === this.host.threadId() && this.host.docs().some((d) => d.id === r.doc)) this.show(r.doc);
  }

  /** Another conversation is on screen: its documents are shown, or the panel closes when it has none. */
  followThread(): void {
    this.reopen = undefined;
    if (!this.open) return;
    const docs = this.host.docs();
    if (!docs.length) return this.close(false);
    if (!docs.some((d) => d.id === this.selected)) this.selected = docs[0]!.id;
    this.push();
  }
}
