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

/** A part of the display, in the same coordinates. */
export type Region = { x: number; y: number; w: number; h: number };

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
    const mine = proc;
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
      // An old one ending after recording was started again must not touch the new one.
      if (proc && proc !== mine) return;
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

function recognise(picture: Buffer): Promise<string | undefined> {
  return new Promise((resolve) => {
    if (!proc) return resolve(undefined);
    pending = { resolve, timer: setTimeout(() => ((pending = undefined), resolve(undefined)), 8000) };
    proc.stdin.write(`${picture.toString("base64")}\n`);
  });
}

/** Windows of ours that currently show something: they are blacked out so the companion never reads itself. */
function ownBounds(): Electron.Rectangle[] {
  return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible() && w.getOpacity() > 0).map((w) => w.getBounds());
}

/** A picture of the display under the cursor, in memory only. It is dropped as soon as the press it belongs to is done. */
export interface Shot {
  cursor: { x: number; y: number };
  display: { x: number; y: number; w: number; h: number };
  image: Electron.NativeImage;
  own: Electron.Rectangle[];
  grabMs: number;
}

/** Take the picture. Quick, so the player can move on while it is being read. */
export async function grabScreen(cursor: { x: number; y: number }): Promise<Shot | undefined> {
  const started = Date.now();
  const display = screen.getDisplayNearestPoint(cursor);
  const own = ownBounds();
  const sf = display.scaleFactor;
  const size = { width: Math.round(display.bounds.width * sf), height: Math.round(display.bounds.height * sf) };
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
  const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[screen.getAllDisplays().findIndex((d) => d.id === display.id)] ?? sources[0];
  if (!source || source.thumbnail.isEmpty()) return undefined;
  const b = display.bounds;
  return { cursor, display: { x: b.x, y: b.y, w: b.width, h: b.height }, image: source.thumbnail, own, grabMs: Date.now() - started };
}

/** Read a part of the picture (all of it without `region`), `zoom` times enlarged. Undefined when reading isn't available or failed. */
export async function readShot(shot: Shot, region?: Region, zoom = 1): Promise<ScreenRead | undefined> {
  const started = Date.now();
  if (!(await startScreenReader())) return undefined;
  const { display } = shot;
  const size = shot.image.getSize();
  // The picture may differ a little from the display's pixel size.
  const kx = size.width / display.w;
  const ky = size.height / display.h;
  const r = region ?? display;
  const x = Math.min(size.width - 8, Math.max(0, Math.round((r.x - display.x) * kx)));
  const y = Math.min(size.height - 8, Math.max(0, Math.round((r.y - display.y) * ky)));
  const rect = { x, y, width: Math.min(size.width - x, Math.max(8, Math.round(r.w * kx))), height: Math.min(size.height - y, Math.max(8, Math.round(r.h * ky))) };
  let image = shot.image.crop(rect);
  // Black out our own windows as they were when the picture was taken.
  let bitmap: Buffer | undefined;
  for (const b of shot.own) {
    const x0 = Math.max(0, Math.floor((b.x - display.x) * kx) - rect.x);
    const y0 = Math.max(0, Math.floor((b.y - display.y) * ky) - rect.y);
    const x1 = Math.min(rect.width, Math.ceil((b.x + b.width - display.x) * kx) - rect.x);
    const y1 = Math.min(rect.height, Math.ceil((b.y + b.height - display.y) * ky) - rect.y);
    if (x1 <= x0 || y1 <= y0) continue;
    bitmap ??= Buffer.from(image.toBitmap());
    for (let row = y0; row < y1; row++) {
      for (let i = (row * rect.width + x0) * 4; i < (row * rect.width + x1) * 4; i += 4) bitmap.writeUInt32LE(0xff000000, i);
    }
  }
  if (bitmap) image = nativeImage.createFromBitmap(bitmap, { width: rect.width, height: rect.height });
  if (zoom !== 1) image = image.resize({ width: rect.width * zoom, height: rect.height * zoom, quality: "best" });
  // JPEG: several times quicker to encode, send and decode than PNG, and the text reads the same.
  const answer = await recognise(image.toJPEG(95));
  if (!answer) return undefined;
  try {
    const parsed = JSON.parse(answer) as { lines?: Array<{ t: string; x: number; y: number; w: number; h: number }>; error?: string };
    if (!parsed.lines) {
      log("ocrFailed", { error: parsed.error ?? "no result" });
      return undefined;
    }
    const lines = parsed.lines.map((l) => ({
      text: l.t,
      x: display.x + (rect.x + l.x / zoom) / kx,
      y: display.y + (rect.y + l.y / zoom) / ky,
      w: l.w / zoom / kx,
      h: l.h / zoom / ky,
    }));
    log("ocrRead", { grabMs: shot.grabMs, ms: Date.now() - started, lines: lines.length, part: region ? (zoom > 1 ? "zoomed" : "near") : "all" });
    return { lines, display };
  } catch {
    return undefined;
  }
}
