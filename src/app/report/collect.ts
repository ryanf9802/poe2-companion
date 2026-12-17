// What goes into a problem report (issue #91) and how it is packed. Pure: everything it needs is passed in,
// so it runs in tests and in the `npm run report` tool's tests. The Electron side that gathers the inputs is gather.ts.

import { createZip, type ZipEntry } from "./zip";

/** Under 8 MB so the file fits in a chat message. */
export const MAX_REPORT_BYTES = 8 * 1024 * 1024;
/** The latest conversations that go in, besides the one the report is about. */
export const RECENT_THREADS = 20;
/** Lines of the cost file kept. */
const COST_LINES = 100;

export interface ReportAbout {
  /** The conversation on screen when the player clicked the link. */
  threadId?: string;
  /** The question of the answer the report is about. */
  question?: string;
  /** The message shown instead of an answer, when it ended in an error. */
  error?: string;
  /** A price check (its own view, not part of a thread): its id in pricechecks.json. */
  priceCheck?: string;
}

export interface ReportInput {
  now: Date;
  note: string;
  about?: ReportAbout;
  app: { version: string; packaged: boolean; electron: string; node?: string; uptimeSeconds?: number };
  system: { osVersion: string; osRelease: string; arch: string; displays: { width: number; height: number; scale: number }[]; diskFreeMb?: number; memoryMb?: number; locale?: string };
  game: { clientLogFound: boolean; version?: string; window?: { title: string; width: number; height: number; mode: string } };
  data: { gameData?: string; tables?: string; wiki?: string; patchNotes?: string; targets: readonly string[] };
  /** The settings as saved. Anything with a key or a credentialed address is cleaned before it gets here (see settingsForReport). */
  settings: Record<string, unknown>;
  build?: string;
  /** Which providers have a key: yes or no. Never the key. */
  keys: Record<string, boolean>;
  /** The kept log files, oldest first: name and text. */
  logs: { name: string; text: string }[];
  /** History threads, newest first, as they are in history.json. Treated as opaque JSON, so new fields go through. */
  threads: unknown[];
  /** The last price checks, newest first, as pricechecks.json holds them (opaque JSON). */
  priceChecks?: unknown[];
  /** The cost file's text, if there is one. */
  costs?: string;
  /** More files to include as they are (memory, once it exists): a name and the text. */
  extra?: { name: string; text: string }[];
}

export interface ReportFile {
  name: string;
  text: string;
}

const iso = (d: Date): string => d.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
const line = (label: string, value: unknown): string => `  ${label}: ${value === undefined || value === "" ? "unknown" : String(value)}`;

interface ThreadLike {
  id?: unknown;
  turns?: unknown;
}
const turnsOf = (t: unknown): { q?: unknown; a?: unknown; at?: unknown }[] => (Array.isArray((t as ThreadLike)?.turns) ? ((t as ThreadLike).turns as { q?: unknown }[]) : []);

/** Which turn of which thread the report is about. The turn is the last one with that question; undefined when it was never saved (an error). */
export function findAbout(threads: readonly unknown[], about: ReportAbout | undefined): { thread?: unknown; turn?: number } {
  if (!about?.threadId) return {};
  const thread = threads.find((t) => (t as ThreadLike)?.id === about.threadId);
  if (!thread) return {};
  const turns = turnsOf(thread);
  let turn: number | undefined;
  if (about.question !== undefined) {
    // The question as the page sent it, which may have been cut (a long question with many item names), or differ in spacing.
    const norm = (v: unknown): string => String(v ?? "").replace(/\s+/g, " ").trim();
    const wanted = norm(about.question);
    const matches = (q: unknown, how: (saved: string) => boolean): boolean => typeof q === "string" && how(norm(q));
    for (const how of [(s: string) => s === wanted, (s: string) => wanted.length > 0 && s.startsWith(wanted)]) {
      for (let i = turns.length - 1; i >= 0 && turn === undefined; i--) if (matches(turns[i]?.q, how)) turn = i;
      if (turn !== undefined) break;
    }
  }
  return { thread, turn };
}

interface CheckLike {
  id?: unknown;
  at?: unknown;
  startedAt?: unknown;
}

/** The price check a report is about, if it is about one and the file still has it. */
export function findPriceCheck(checks: readonly unknown[] | undefined, about: ReportAbout | undefined): CheckLike | undefined {
  return about?.priceCheck ? (checks ?? []).find((c) => (c as CheckLike)?.id === about.priceCheck) as CheckLike | undefined : undefined;
}

/** The log lines from `from` to `to` (epoch ms), across the kept days: what the app did while a price check ran. */
export function logBetween(logs: readonly { name: string; text: string }[], from: number, to: number): string[] {
  const out: string[] = [];
  for (const l of logs) {
    for (const raw of l.text.split(/\r?\n/)) {
      if (!raw.startsWith("{")) continue;
      const m = /"t":"([^"]+)"/.exec(raw);
      const at = m ? Date.parse(m[1]!) : NaN;
      if (Number.isFinite(at) && at >= from && at <= to) out.push(raw);
    }
  }
  return out;
}

/** The events in the logs that are errors, newest last: what went wrong recently, at a glance. */
export function recentErrors(logs: readonly { name: string; text: string }[], max = 20): string[] {
  const out: string[] = [];
  for (const l of logs) {
    for (const raw of l.text.split(/\r?\n/)) {
      if (!raw.startsWith("{")) continue;
      let e: Record<string, unknown>;
      try {
        e = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        continue;
      }
      const event = String(e.event ?? "");
      if (!/fail|error|exception|rejection|gone|refused|timeout/i.test(event) || /^ui:click$/.test(event)) continue;
      const detail = [e.msg, e.error, e.message, e.status !== undefined ? `status ${String(e.status)}` : undefined, e.type, e.reason].filter((x) => x !== undefined && x !== "").map(String).join("; ");
      out.push(`${String(e.t ?? "?")}  ${event}${detail ? `: ${detail.slice(0, 300)}` : ""}`);
    }
  }
  return out.slice(-max);
}

/** What a price check showed and what the trade lookup said, for the summary. */
function priceCheckLines(c: Record<string, unknown>): string[] {
  const out: string[] = [line("Item", c.name), line("Rarity", c.rarity), line("Shown as", c.q), line("Checked at", typeof c.at === "number" ? iso(new Date(c.at)) : undefined)];
  if (c.error) out.push(line("It ended in an error", c.error));
  out.push("  What the player saw:", ...String(c.text ?? "").split("\n").filter(Boolean).map((l) => `    ${l}`));
  const card = Object.values((c.components ?? {}) as Record<string, { rows?: { text?: string; min?: unknown; need?: string }[]; category?: string; searchName?: string }>)[0];
  if (card) out.push(line("Card", [card.category, card.searchName ? `by name "${card.searchName}"` : ""].filter(Boolean).join(", ")), ...(card.rows ?? []).map((r) => `    ${r.need ?? ""}: ${r.text} >= ${String(r.min)}`));
  out.push("  What the trade lookup said:", `    ${c.outcome === undefined ? "no lookup ran (the setting is off, or the item has no card)" : JSON.stringify(c.outcome).slice(0, 1500)}`);
  return out;
}

/** summary.txt. */
export function buildSummary(input: ReportInput, notes: readonly string[] = []): string {
  const { app, system, game, data } = input;
  const found = findAbout(input.threads, input.about);
  const L: string[] = [];
  L.push("poe2c problem report", `Made ${iso(input.now)}`, "");
  L.push("What went wrong (the player's words)", input.note.trim() ? input.note.trim() : "  (nothing written)", "");
  const check = findPriceCheck(input.priceChecks, input.about) as Record<string, unknown> | undefined;
  if (input.about?.priceCheck) {
    L.push("The price check this is about", ...(check ? priceCheckLines(check) : ["  It wasn't found among the saved price checks."]), "");
  } else if (input.about) {
    L.push("The answer this is about");
    L.push(line("Question", input.about.question));
    if (input.about.threadId) L.push(line("Conversation", input.about.threadId) + (found.turn !== undefined ? `, question number ${found.turn + 1}` : ""));
    if (input.about.error) L.push(line("It ended in an error", input.about.error));
    else if (found.turn === undefined) L.push("  The answer wasn't found in the saved conversations.");
    L.push("");
  }
  L.push("App", line("Version", app.version), line("Installed build", app.packaged ? "yes" : "no (run from source)"), line("Electron", app.electron), line("Running for", app.uptimeSeconds === undefined ? undefined : `${Math.round(app.uptimeSeconds / 60)} min`), "");
  L.push(
    "Windows",
    line("Windows", `${system.osVersion} (${system.osRelease})`),
    line("Architecture", system.arch),
    line("Language", system.locale),
    line("Free disk space", system.diskFreeMb === undefined ? undefined : `${system.diskFreeMb} MB`),
    line("Memory", system.memoryMb === undefined ? undefined : `${system.memoryMb} MB`),
    "",
  );
  L.push("Screens", ...(system.displays.length ? system.displays.map((d, i) => `  ${i + 1}: ${d.width} x ${d.height}, scaling ${Math.round(d.scale * 100)}%`) : ["  unknown"]), "");
  L.push("Game", line("Game log (Client.txt) found", game.clientLogFound ? "yes" : "no"), line("Game version", game.version), game.window ? line("Game window", `"${game.window.title}", ${game.window.width} x ${game.window.height}, ${game.window.mode}`) : line("Game window", "not seen yet"), "");
  L.push("Data", line("Game data", data.gameData), line("Game tables", data.tables), line("Wiki index", data.wiki), line("Patch notes", data.patchNotes), line("App targets game versions", data.targets.join(", ")), "");
  L.push("AI", line("AI", input.settings.aiOff ? "OFF: the player turned AI off, so no request went to an AI provider" : "on"), "");
  L.push("AI keys (yes or no, never the key)", ...Object.entries(input.keys).map(([p, has]) => `  ${p}: ${has ? "yes" : "no"}`), "");
  L.push("Settings", ...Object.entries(input.settings).map(([k, v]) => line(k, typeof v === "object" ? JSON.stringify(v) : v)), line("build line", input.build ? input.build : "(none)"), "");
  const errors = recentErrors(input.logs);
  L.push(`Recent errors (${errors.length ? `last ${errors.length} in the logs` : "none in the logs"})`, ...errors.map((e) => `  ${e}`), "");
  if (found.thread && found.turn !== undefined) {
    const t = turnsOf(found.thread)[found.turn]!;
    L.push("The answer they saw", `  Q: ${String(t.q)}`, `  A: ${String(t.a ?? "").slice(0, 2000)}`, "");
  }
  if (notes.length) L.push("Left out to keep the file small", ...notes.map((n) => `  ${n}`), "");
  L.push("Files in this report", "  summary.txt, logs/ (the kept days), history.json (latest conversations), pricechecks.json (the last price checks), costs.jsonl (answer costs)" + (input.extra?.length ? `, ${input.extra.map((f) => f.name).join(", ")}` : ""), "  No API keys are in it. Windows user name is replaced in paths.", "");
  return L.join("\r\n");
}

/** The thread files: the latest ones, plus the one reported on, as history.json holds them. */
export function pickThreads(threads: readonly unknown[], about: ReportAbout | undefined, recent = RECENT_THREADS): unknown[] {
  const latest = threads.slice(0, recent);
  const reported = about?.threadId ? threads.find((t) => (t as ThreadLike)?.id === about.threadId) : undefined;
  return reported && !latest.includes(reported) ? [...latest, reported] : latest;
}

const tail = (text: string, lines: number): string => text.split(/\r?\n/).filter(Boolean).slice(-lines).join("\n") + "\n";

/** All the files, before redaction. `trim` says how far to cut to fit: logs dropped from the oldest, then the rest shortened. */
export function assemble(input: ReportInput, trim: { dropLogs: number; logBytes?: number; threads?: number }): { files: ReportFile[]; notes: string[] } {
  const notes: string[] = [];
  const files: ReportFile[] = [];
  const dropped = input.logs.slice(0, trim.dropLogs);
  const kept = input.logs.slice(trim.dropLogs);
  if (dropped.length) notes.push(`Older logs: ${dropped.map((l) => l.name).join(", ")}.`);
  for (const l of kept) {
    let text = l.text;
    if (trim.logBytes !== undefined && Buffer.byteLength(text) > trim.logBytes) {
      const cut = text.slice(-trim.logBytes);
      text = cut.slice(cut.indexOf("\n") + 1);
      notes.push(`${l.name}: only the end of it.`);
    }
    files.push({ name: `logs/${l.name}`, text });
  }
  let threads = pickThreads(input.threads, input.about);
  if (trim.threads !== undefined && threads.length > trim.threads) {
    const reported = findAbout(threads, input.about).thread;
    threads = threads.slice(0, trim.threads);
    if (reported && !threads.includes(reported)) threads.push(reported);
    notes.push(`Conversations: only the latest ${trim.threads}.`);
  }
  const found = findAbout(threads, input.about);
  const marker = input.about?.threadId ? { thread: input.about.threadId, turn: found.turn, question: input.about.question } : undefined;
  if (input.priceChecks?.length || input.about?.priceCheck) {
    const reported = findPriceCheck(input.priceChecks, input.about);
    files.push({ name: "pricechecks.json", text: JSON.stringify({ version: 1, ...(input.about?.priceCheck ? { reported: input.about.priceCheck } : {}), checks: input.priceChecks ?? [] }, null, 1) });
    if (reported && typeof reported.at === "number") {
      const lines = logBetween(input.logs, (typeof reported.startedAt === "number" ? reported.startedAt : reported.at) - 2000, reported.at + 3000);
      files.push({ name: "pricecheck-log.txt", text: lines.length ? lines.join("\n") + "\n" : "(no log lines in that time)\n" });
    }
  }
  files.push({ name: "history.json", text: JSON.stringify({ version: 1, ...(marker ? { reported: marker } : {}), threads }, null, 1) });
  if (input.costs) files.push({ name: "costs.jsonl", text: tail(input.costs, COST_LINES) });
  for (const f of input.extra ?? []) files.push({ name: f.name, text: f.text });
  files.unshift({ name: "summary.txt", text: buildSummary(input, notes) });
  return { files, notes };
}

/**
 * Redact every file, then zip. Redaction is the last step, and it is applied here to all text whatever its source, so a new file added to
 * the report can't skip it.
 */
export function pack(files: readonly ReportFile[], redact: (text: string) => string, date: Date): Buffer {
  const entries: ZipEntry[] = files.map((f) => ({ name: f.name, data: Buffer.from(redact(f.text), "utf8"), date }));
  return createZip(entries);
}

/** Build the report zip, cutting the oldest logs first until it fits. */
export function buildReport(input: ReportInput, redact: (text: string) => string, maxBytes = MAX_REPORT_BYTES): { zip: Buffer; files: string[]; notes: string[] } {
  const steps: { dropLogs: number; logBytes?: number; threads?: number }[] = [];
  for (let d = 0; d < Math.max(1, input.logs.length); d++) steps.push({ dropLogs: d });
  const last = Math.max(0, input.logs.length - 1);
  for (const logBytes of [4_000_000, 1_000_000, 250_000]) steps.push({ dropLogs: last, logBytes });
  for (const threads of [10, 5, 1]) steps.push({ dropLogs: last, logBytes: 250_000, threads });
  steps.push({ dropLogs: input.logs.length, logBytes: 250_000, threads: 1 });
  let result: { zip: Buffer; files: string[]; notes: string[] } | undefined;
  for (const step of steps) {
    const { files, notes } = assemble(input, step);
    result = { zip: pack(files, redact, input.now), files: files.map((f) => f.name), notes };
    if (result.zip.length <= maxBytes) return result;
  }
  return result!;
}

/** The settings, cleaned for the report: a custom address keeps only its host. */
export function settingsForReport(settings: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...settings };
  const url = out.openaiBaseUrl;
  if (typeof url === "string" && url.trim()) {
    try {
      out.openaiBaseUrl = new URL(url.trim()).host;
    } catch {
      out.openaiBaseUrl = "(not a valid address)";
    }
  }
  return out;
}
