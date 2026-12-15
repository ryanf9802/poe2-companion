import { BrowserWindow, desktopCapturer, nativeImage, screen } from "electron";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { ScreenLine } from "../engine/gem/screenName";
import { log } from "./log";
import { OCR_SCRIPT } from "./ocrScript";

/**
 * Reading text off the screen, for Record mode only (decision 0009). The game can't copy a support gem that sits in a
 * skill, so when a press copies nothing the support's name is read from what is under the cursor.
 *
 * Rules: once per hotkey press, never on a timer. The picture stays in memory, goes to the recogniser on its stdin and is
 * never written to disk, logged or sent anywhere. The companion's own windows are blacked out first, so their text is
 * never read back. The recogniser (Windows' built-in Windows.Media.Ocr, run by a hidden PowerShell) starts when recording
 * begins and stops when it ends.
 */

export interface ScreenRead {
  /** Lines in the same coordinates as the cursor (screen DIPs). */
  lines: ScreenLine[];
  /** The display that was read, in the same coordinates. */
  display: { x: number; y: number; w: number; h: number };
}

export interface ReadRequest {
  cursor: { x: number; y: number };
  /** Read only this part (screen DIPs), enlarged: a second look at a line whose numeral was missed. */
  region?: { x: number; y: number; w: number; h: number };
}

let proc: ChildProcessWithoutNullStreams | undefined;
let ready: Promise<boolean> | undefined;
let pending: { resolve: (line: string | undefined) => void; timer: NodeJS.Timeout } | undefined;
let buffer = "";

/** Start the recogniser. Resolves false (and logs why) when text recognition isn't available. */
export function startScreenReader(): Promise<boolean> {
  if (ready) return ready;
  ready = new Promise<boolean>((resolve) => {
    let settled = false;
    const settle = (ok: boolean, why?: string): void => {
      if (settled) return;
      settled = true;
      if (!ok) log("ocrUnavailable", { why: why ?? "unknown" });
      else log("ocrStarted");
      resolve(ok);
    };
    try {
      const encoded = Buffer.from(OCR_SCRIPT, "utf16le").toString("base64");
      proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (err) {
      settle(false, String(err));
      return;
    }
    proc.stderr.on("data", () => undefined);
    proc.stdout.on("data", (d: Buffer) => {
      buffer += d.toString("utf8");
      let i: number;
      while ((i = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, i).trim();
        buffer = buffer.slice(i + 1);
        if (!settled) {
          if (/"ready"/.test(line)) settle(true);
          else settle(false, line.slice(0, 120));
        } else if (pending) {
          clearTimeout(pending.timer);
          const p = pending;
          pending = undefined;
          p.resolve(line);
        }
      }
    });
    proc.on("error", (err) => settle(false, String(err)));
    proc.on("exit", () => {
      settle(false, "exited");
      if (pending) {
        clearTimeout(pending.timer);
        pending.resolve(undefined);
        pending = undefined;
      }
      proc = undefined;
      ready = undefined;
    });
    setTimeout(() => settle(false, "start-up timed out"), 15_000);
  });
  return ready;
}

export function stopScreenReader(): void {
  const p = proc;
  proc = undefined;
  ready = undefined;
  buffer = "";
  if (!p) return;
  try {
    p.stdin.end();
  } catch {
    /* already gone */
  }
  setTimeout(() => p.kill(), 500).unref();
}

function recognise(png: Buffer): Promise<string | undefined> {
  return new Promise((resolve) => {
    if (!proc) return resolve(undefined);
    pending = { resolve, timer: setTimeout(() => ((pending = undefined), resolve(undefined)), 8000) };
    proc.stdin.write(`${png.toString("base64")}\n`);
  });
}

/** Windows of ours that currently show something: they are blacked out so the companion never reads itself. */
function ownBounds(): Electron.Rectangle[] {
  return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible() && w.getOpacity() > 0).map((w) => w.getBounds());
}

/** Read the display the cursor is on. Undefined when reading isn't available or failed. */
export async function readScreen(req: ReadRequest): Promise<ScreenRead | undefined> {
  const started = Date.now();
  if (!(await startScreenReader())) return undefined;
  const display = screen.getDisplayNearestPoint(req.cursor);
  const sf = display.scaleFactor;
  const px = { w: Math.round(display.bounds.width * sf), h: Math.round(display.bounds.height * sf) };
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: px.w, height: px.h } });
  const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[screen.getAllDisplays().findIndex((d) => d.id === display.id)] ?? sources[0];
  if (!source || source.thumbnail.isEmpty()) return undefined;
  let image = source.thumbnail;
  const size = image.getSize();
  // Black out our own windows (the thumbnail may differ a little from the display's pixel size).
  const bitmap = Buffer.from(image.toBitmap());
  const kx = size.width / display.bounds.width;
  const ky = size.height / display.bounds.height;
  for (const b of ownBounds()) {
    const x0 = Math.max(0, Math.floor((b.x - display.bounds.x) * kx));
    const y0 = Math.max(0, Math.floor((b.y - display.bounds.y) * ky));
    const x1 = Math.min(size.width, Math.ceil((b.x + b.width - display.bounds.x) * kx));
    const y1 = Math.min(size.height, Math.ceil((b.y + b.height - display.bounds.y) * ky));
    for (let y = y0; y < y1; y++) {
      for (let i = (y * size.width + x0) * 4; i < (y * size.width + x1) * 4; i += 4) bitmap.writeUInt32LE(0xff000000, i);
    }
  }
  image = nativeImage.createFromBitmap(bitmap, { width: size.width, height: size.height });
  let origin = { x: 0, y: 0 };
  let zoom = 1;
  if (req.region) {
    const rect = {
      x: Math.max(0, Math.round((req.region.x - display.bounds.x) * kx)),
      y: Math.max(0, Math.round((req.region.y - display.bounds.y) * ky)),
      width: Math.max(8, Math.round(req.region.w * kx)),
      height: Math.max(8, Math.round(req.region.h * ky)),
    };
    rect.width = Math.min(rect.width, size.width - rect.x);
    rect.height = Math.min(rect.height, size.height - rect.y);
    image = image.crop(rect);
    origin = { x: rect.x, y: rect.y };
    zoom = 2;
    image = image.resize({ width: rect.width * zoom, height: rect.height * zoom, quality: "best" });
  }
  const answer = await recognise(image.toPNG());
  if (!answer) return undefined;
  try {
    const parsed = JSON.parse(answer) as { lines?: Array<{ t: string; x: number; y: number; w: number; h: number }>; error?: string };
    if (!parsed.lines) {
      log("ocrFailed", { error: parsed.error ?? "no result" });
      return undefined;
    }
    const lines = parsed.lines.map((l) => ({
      text: l.t,
      x: display.bounds.x + (origin.x + l.x / zoom) / kx,
      y: display.bounds.y + (origin.y + l.y / zoom) / ky,
      w: l.w / zoom / kx,
      h: l.h / zoom / ky,
    }));
    log("ocrRead", { ms: Date.now() - started, lines: lines.length, zoomed: !!req.region });
    return { lines, display: { x: display.bounds.x, y: display.bounds.y, w: display.bounds.width, h: display.bounds.height } };
  } catch {
    return undefined;
  }
}
