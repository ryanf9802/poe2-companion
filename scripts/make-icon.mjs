// Renders the app icon (a gold "poe2c" coin) to build/icon.png (256x256, used by electron-builder for
// the installer and exe) and assets/icon.png (32x32, the tray icon). Run: npx electron scripts/make-icon.mjs
import { app, BrowserWindow } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs>
    <radialGradient id="face" cx="50%" cy="40%" r="60%">
      <stop offset="0" stop-color="#2a2218"/><stop offset="1" stop-color="#0e0b08"/>
    </radialGradient>
    <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f3d58a"/><stop offset="0.5" stop-color="#c8a25a"/><stop offset="1" stop-color="#8a6a2e"/>
    </linearGradient>
  </defs>
  <circle cx="128" cy="128" r="122" fill="url(#rim)"/>
  <circle cx="128" cy="128" r="106" fill="url(#face)"/>
  <circle cx="128" cy="128" r="98" fill="none" stroke="#c8a25a" stroke-opacity="0.35" stroke-width="2"/>
  <text x="128" y="146" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-weight="700"
        font-size="58" fill="url(#rim)" letter-spacing="-1">poe2c</text>
</svg>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 256, height: 256, useContentSize: true, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  await win.loadURL(`data:text/html,${encodeURIComponent(`<html><body style="margin:0;overflow:hidden;background:transparent"><div style="width:256px;height:256px">${svg.replace("<svg ", '<svg style="display:block" ')}</div></body></html>`)}`);
  await new Promise((r) => setTimeout(r, 300));
  win.webContents.setZoomFactor(1);
  const image = await win.webContents.capturePage();
  const big = image.resize({ width: 256, height: 256, quality: "best" });
  mkdirSync(path.join(root, "build"), { recursive: true });
  writeFileSync(path.join(root, "build", "icon.png"), big.toPNG());
  writeFileSync(path.join(root, "assets", "icon.png"), big.resize({ width: 32, height: 32, quality: "best" }).toPNG());
  console.log("Wrote build/icon.png and assets/icon.png");
  app.quit();
});
