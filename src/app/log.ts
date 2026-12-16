import { app } from "electron";
import { appendFileSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import path from "node:path";

/**
 * Debug log: one JSON line per event in userData/logs/poe2c-YYYY-MM-DD.log, kept for 7 days.
 * Written synchronously so the last events before a crash or hang are on disk.
 * Never log secrets (API keys) or the player's previous clipboard. Item text is logged as class and name only;
 * the full text is already in captures/.
 */

const KEEP_DAYS = 7;
let dir: string | undefined;
let file: string | undefined;
let day = "";

export function logDir(): string {
  dir ??= path.join(app.getPath("userData"), "logs");
  return dir;
}

function currentFile(): string {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day || !file) {
    day = today;
    mkdirSync(logDir(), { recursive: true });
    file = path.join(logDir(), `poe2c-${today}.log`);
    prune();
  }
  return file;
}

function prune(): void {
  try {
    const cutoff = Date.now() - KEEP_DAYS * 86_400_000;
    for (const name of readdirSync(logDir())) {
      const m = /^poe2c-(\d{4}-\d{2}-\d{2})\.log$/.exec(name);
      if (m && Date.parse(m[1]!) < cutoff) unlinkSync(path.join(logDir(), name));
    }
  } catch {
    /* pruning is best effort */
  }
}

function serialize(value: unknown): unknown {
  if (value instanceof Error) return { error: value.message, stack: value.stack?.split("\n").slice(0, 12).join(" | ") };
  return value;
}

/** Log an event: `log("hotkey", { panelOpen, recording })`. Also echoed to the console when running from source. */
export function log(event: string, data?: Record<string, unknown> | Error | string): void {
  const entry: Record<string, unknown> = { t: new Date().toISOString(), event };
  if (typeof data === "string") entry.msg = data;
  else if (data instanceof Error) Object.assign(entry, serialize(data));
  else if (data) for (const [k, v] of Object.entries(data)) entry[k] = serialize(v);
  const line = JSON.stringify(entry);
  try {
    appendFileSync(currentFile(), `${line}\n`);
  } catch {
    /* never let logging break the app */
  }
  if (!app.isPackaged) console.log(`[log] ${line}`);
}

/** Uncaught errors in the main process go to the log instead of vanishing. */
export function installCrashLogging(): void {
  process.on("uncaughtException", (err) => log("uncaughtException", err));
  process.on("unhandledRejection", (reason) => log("unhandledRejection", reason instanceof Error ? reason : { reason: String(reason) }));
  app.on("render-process-gone", (_e, _wc, details) => log("rendererGone", { reason: details.reason, exitCode: details.exitCode }));
  app.on("child-process-gone", (_e, details) => log("childGone", { type: details.type, reason: details.reason }));
}
