// A stand-in for the game window in end-to-end tests: titled "Path of Exile 2", with item slots that answer
// Ctrl+C the way the game does (item text to the clipboard while hovered). It reports keys it receives and
// pinned tooltips (Alt pressed over an item) on stdout as JSON lines, plus the slot positions in physical pixels.
import { app, BrowserWindow, clipboard, ipcMain, screen } from "electron";
import { readFileSync } from "node:fs";

const items = JSON.parse(readFileSync(process.argv[process.argv.length - 1], "utf8"));
const emit = (event, data = {}) => process.stdout.write(`[game] ${JSON.stringify({ event, ...data })}\n`);

const page = `<!doctype html><html><head><title>Path of Exile 2</title><style>
  body { margin: 0; background: #15110d; color: #ccc; font: 14px sans-serif; height: 100vh; }
  .slot { position: absolute; width: 120px; height: 120px; border: 2px solid #6b5533; display: grid; place-items: center; text-align: center; }
  .slot.hover { background: #2d2418; }
</style></head><body>
${items.map((it, i) => `<div class="slot" data-i="${i}" style="left:${60 + i * 160}px; top:80px">${it.label}</div>`).join("")}
<script>
  const { ipcRenderer } = require("electron");
  let hovered = -1;
  document.querySelectorAll(".slot").forEach((el) => {
    el.addEventListener("mouseenter", () => { hovered = Number(el.dataset.i); el.classList.add("hover"); });
    el.addEventListener("mouseleave", () => { hovered = -1; el.classList.remove("hover"); });
  });
  window.addEventListener("keydown", (e) => {
    ipcRenderer.send("key", { code: e.code, ctrl: e.ctrlKey, alt: e.altKey, hovered });
    if (e.key === "Alt" && hovered >= 0) ipcRenderer.send("pinned", { hovered });
    if (e.ctrlKey && e.code === "KeyC" && hovered >= 0) ipcRenderer.send("copy", { hovered, advanced: e.altKey });
  });
  window.addEventListener("focus", () => ipcRenderer.send("focus", { focused: true }));
  window.addEventListener("blur", () => ipcRenderer.send("focus", { focused: false }));
</script></body></html>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1100,
    height: 700,
    x: 40,
    y: 40,
    title: "Path of Exile 2",
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  win.on("page-title-updated", (e) => e.preventDefault());
  // Stay above other windows, so the test's clicks always land here (the overlay itself sits above this).
  win.setAlwaysOnTop(true, "floating");
  ipcMain.on("key", (_e, d) => emit("key", d));
  ipcMain.on("pinned", (_e, d) => emit("pinned", d));
  ipcMain.on("focus", (_e, d) => emit("focus", d));
  ipcMain.on("copy", (_e, d) => {
    clipboard.writeText(items[d.hovered].text);
    emit("copy", d);
  });
  await win.loadURL(`data:text/html,${encodeURIComponent(page)}`);
  win.show();
  win.focus();
  if (win.isFocused()) emit("focus", { focused: true });
  const content = win.getContentBounds();
  const toPhysical = (x, y) => screen.dipToScreenPoint({ x: Math.round(x), y: Math.round(y) });
  const slots = items.map((_, i) => toPhysical(content.x + 60 + i * 160 + 62, content.y + 80 + 62));
  emit("ready", { slots, empty: toPhysical(content.x + 550, content.y + 500), scale: screen.getPrimaryDisplay().scaleFactor });
});
