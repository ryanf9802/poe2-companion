import { BrowserWindow, ipcMain, screen, type WebContents } from "electron";
import path from "node:path";
import { log } from "./log";
import type { Platform } from "./platform";
import { PRICE_START_HEIGHT, PRICE_WIDTH, priceHeight, priceWindowSpot } from "./priceWindowPlacement";
import type { PriceEvent, PriceShow } from "./pricePreload";
import { registerTestCommand } from "./testPlatform";

// The price check window (decision 0026, amended): a window of its own beside the cursor, apart from the companion panel. It never takes focus
// (`focusable: false`, as the companion icon's window): the game keeps the keyboard, and clicks on its buttons still work. Like the panel and the icon it
// stays on screen for the app's whole life, transparent and click-through while closed: showing and hiding a window over a borderless DX12 game makes
// Windows switch the game's presentation mode.

export interface PriceWindow {
  isOpen(): boolean;
  /** Open (or move and refill) the window for an item, beside the cursor. */
  show(cursor: { x: number; y: number }, item: PriceShow): void;
  result(e: PriceEvent): void;
  close(): void;
  /** The window's page, so the main process can tell whose resize or click it is. */
  contents(): WebContents | undefined;
}

export function createPriceWindow(platform: Platform, appDir: string): PriceWindow {
  const w = new BrowserWindow({
    width: PRICE_WIDTH,
    height: PRICE_START_HEIGHT,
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
    webPreferences: { preload: path.join(appDir, "out", "pricePreload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: platform.simulated },
  });
  w.setAlwaysOnTop(true, "screen-saver");
  void w.loadFile(path.join(appDir, "out", "price.html"));
  w.once("ready-to-show", () => {
    w.setOpacity(0);
    w.setIgnoreMouseEvents(true);
    platform.present(w);
  });

  let open = false;
  let cursor = { x: 0, y: 0 };
  let height = PRICE_START_HEIGHT;
  let scale = 0;

  const areaOf = () => screen.getDisplayNearestPoint(cursor);
  /** Put the window at its place with its intended size. Nothing is read back from the window. */
  function place(): void {
    const d = areaOf();
    const spot = priceWindowSpot(cursor, { width: PRICE_WIDTH, height }, d.workArea);
    const bounds = { x: spot.x, y: spot.y, width: PRICE_WIDTH, height };
    w.setBounds(bounds);
    // Moved to a display of another scale: Windows applies the size at the old scale first, so it is set again once there.
    if (scale !== d.scaleFactor) {
      scale = d.scaleFactor;
      w.setBounds(bounds);
    }
  }

  const api: PriceWindow = {
    isOpen: () => open,
    show(at, item) {
      cursor = at;
      height = PRICE_START_HEIGHT;
      place();
      w.webContents.send("pw:show", item);
      w.setIgnoreMouseEvents(false);
      w.setOpacity(1);
      open = true;
      log("priceWindow", { open: true, at, display: areaOf().id, scale: areaOf().scaleFactor });
    },
    result: (e) => {
      if (!w.isDestroyed()) w.webContents.send("pw:result", e);
    },
    close() {
      if (!open) return;
      open = false;
      w.setOpacity(0);
      w.setIgnoreMouseEvents(true);
      w.webContents.send("pw:clear");
      log("priceWindow", { open: false });
    },
    contents: () => (w.isDestroyed() ? undefined : w.webContents),
  };

  ipcMain.on("pw:resize", (e, wanted: unknown) => {
    if (e.sender !== w.webContents || !open || typeof wanted !== "number") return;
    const next = priceHeight(wanted, areaOf().workArea.height);
    if (next === height) return;
    height = next;
    place();
  });
  ipcMain.on("pw:close", (e) => {
    if (e.sender === w.webContents) api.close();
  });

  if (platform.simulated) {
    const js = (code: string) => w.webContents.executeJavaScript(code) as Promise<unknown>;
    registerTestCommand("priceLook", async () => ({
      open,
      bounds: w.getBounds(),
      intended: { width: PRICE_WIDTH, height },
      workArea: areaOf().workArea,
      scale: areaOf().scaleFactor,
      opacity: w.getOpacity(),
      focusable: w.isFocusable(),
      focused: w.isFocused(),
      cursor,
      text: await js(`document.body.innerText.replace(/\\s+/g, " ").trim()`),
      title: await js(`document.querySelector("#header .name")?.textContent ?? ""`),
      buttons: await js(`[...document.querySelectorAll("button")].map((b) => b.id)`),
      overflow: await js(`(() => { const m = document.getElementById("content"); return { y: m.scrollHeight - m.clientHeight, x: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`),
    }));
    registerTestCommand("priceClick", (c) => js(`(() => { const el = document.querySelector(${JSON.stringify(c.arg)}); if (!el) return false; el.click(); return true; })()`));
    registerTestCommand("priceShot", async (c) => {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(c.arg!, (await w.webContents.capturePage()).toPNG());
      return true;
    });
  }
  return api;
}
