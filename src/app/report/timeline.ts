// A readable timeline from a problem report, for whoever diagnoses it (`npm run report -- <zip>`).
// Pure and tolerant: an older report with fewer events, a newer one with unknown events or fields, and a damaged one all print what they have.

import type { ZipRead } from "./zip";

interface Ev {
  t: string;
  event: string;
  data: Record<string, unknown>;
}

const SKIP = new Set(["t", "event"]);
const ERROR_EVENT = /fail|error|exception|rejection|gone|refused|timeout/i;

function parseLog(text: string): Ev[] {
  const out: Ev[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.startsWith("{")) continue;
    try {
      const o = JSON.parse(raw) as Record<string, unknown>;
      if (typeof o.event !== "string") continue;
      out.push({ t: typeof o.t === "string" ? o.t : "", event: o.event, data: Object.fromEntries(Object.entries(o).filter(([k]) => !SKIP.has(k))) });
    } catch {
      /* a half-written last line, or noise */
    }
  }
  return out;
}

const short = (v: unknown, max = 160): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > max ? `${s.slice(0, max)}...` : s;
};
const fields = (d: Record<string, unknown>, skip: string[] = []): string =>
  Object.entries(d)
    .filter(([k]) => !skip.includes(k))
    .map(([k, v]) => `${k}=${short(v)}`)
    .join(" ");
const clock = (t: string, day: { v: string }): string => {
  if (!t) return "??:??:??";
  const d = t.slice(0, 10);
  const stamp = d !== day.v ? `${d} ${t.slice(11, 19)}` : t.slice(11, 19);
  day.v = d;
  return stamp;
};

/** The kinds of line that make up one question's block. */
function askLines(e: Ev): string | undefined {
  const d = e.data;
  switch (e.event) {
    case "place":
      return `area: ${d.id ?? "none"}${d.level ? ` (level ${String(d.level)})` : ""}`;
    case "wiki": {
      const pages = Array.isArray(d.pages) ? d.pages : [];
      const data = Array.isArray(d.gameData) ? d.gameData : [];
      return `looked up: wiki pages [${pages.join(", ")}], game data [${data.join(", ")}], patch notes ${String(d.notes ?? "?")}`;
    }
    case "lookup":
      return `tool lookup: ${fields(d)}`;
    case "webSearchStart":
      return `web search: ${short(d.query)}`;
    case "webSearch":
      return `web search result: ${fields(d)}`;
    case "cost":
      return `model ${String(d.model ?? "?")}: ${String(d.input ?? "?")} in, ${String(d.output ?? "?")} out, ${String(d.rounds ?? "?")} round(s)`;
    case "modelStall":
      return `the model stalled (${String(d.reason ?? "?")}) after ${String(d.ms ?? "?")} ms in round ${String(d.round ?? "?")}${d.retried ? ", asked again" : ", gave up"}`;
    case "marketFilters":
    case "tradePrice":
    case "priceCheck":
      return `${e.event}: ${fields(d)}`;
    case "componentDropped":
    case "sourceDropped":
      return `${e.event}: ${fields(d)}`;
    default:
      return undefined;
  }
}

/** Print the report as text. */
export function renderTimeline(zip: ZipRead): string {
  const out: string[] = [];
  const get = (name: string): string | undefined => zip.entries.find((e) => e.name === name)?.data.toString("utf8");
  const summary = get("summary.txt");
  out.push("=== Summary ===", summary ? summary.replace(/\r\n/g, "\n").trimEnd() : "(summary.txt is missing from this file)", "");
  if (zip.problems.length) out.push("=== Trouble reading the file ===", ...zip.problems.map((p) => `- ${p}`), "");

  const logFiles = zip.entries.filter((e) => /^logs\/.+\.log$/.test(e.name)).sort((a, b) => a.name.localeCompare(b.name));
  const events = logFiles.flatMap((f) => parseLog(f.data.toString("utf8"))).sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  out.push(`=== Timeline (${events.length} events from ${logFiles.length} log file${logFiles.length === 1 ? "" : "s"}) ===`);
  if (!events.length) out.push("(no log events)");
  const day = { v: "" };

  // Sessions, display and game facts first: they frame everything.
  for (const e of events.filter((x) => ["start", "displays", "gameWindow", "ready", "gameVersion", "gameData", "gameTables"].includes(x.event))) out.push(`${clock(e.t, day)}  ${e.event}: ${fields(e.data)}`);
  out.push("");
  day.v = "";

  let open = false;
  for (const e of events) {
    if (e.event === "ask") {
      out.push("", `${clock(e.t, day)}  QUESTION: ${short(e.data.question, 200)}${e.data.item ? `  [about ${String(e.data.item)}]` : ""}`);
      open = true;
      continue;
    }
    if (e.event === "priceCheck") {
      out.push("", `${clock(e.t, day)}  PRICE CHECK: ${fields(e.data)}`);
      open = true;
      continue;
    }
    if (e.event === "answer") {
      out.push(`${clock(e.t, day)}    answered in ${String(e.data.ms ?? "?")} ms (${String(e.data.chars ?? "?")} characters)${e.data.stale ? ", after the player moved on" : ""}`);
      open = false;
      continue;
    }
    if (e.event === "askFailed") {
      out.push(`${clock(e.t, day)}    FAILED after ${String(e.data.ms ?? "?")} ms: ${fields(e.data, ["ms"])}`);
      open = false;
      continue;
    }
    const line = open ? askLines(e) : undefined;
    if (line) out.push(`${clock(e.t, day)}    ${line}`);
    else if (e.event === "captureEmpty" || e.event.startsWith("focus") || e.event.startsWith("update") || ERROR_EVENT.test(e.event)) {
      if (e.event === "askFailed") continue;
      out.push(`${clock(e.t, day)}  ${ERROR_EVENT.test(e.event) || e.event.startsWith("focus") || e.event === "captureEmpty" ? "!" : "-"} ${e.event}: ${fields(e.data)}`);
    }
  }

  const history = get("history.json");
  if (history) {
    try {
      const h = JSON.parse(history) as { reported?: { thread?: string; turn?: number; question?: string }; threads?: { id?: string; turns?: { q?: string; a?: string }[] }[] };
      out.push("", "=== The answer the report is about ===");
      const r = h.reported;
      const t = r ? h.threads?.find((x) => x.id === r.thread) : undefined;
      const turn = t && r?.turn !== undefined ? t.turns?.[r.turn] : undefined;
      if (turn) out.push(`Q: ${turn.q ?? ""}`, `A: ${short(turn.a ?? "", 1500)}`);
      else if (r) out.push(`Question: ${r.question ?? "?"} (not among the saved conversations, so it probably ended in an error: see the timeline)`);
      else out.push("(the report wasn't started from an answer)");
      out.push(`Conversations in the file: ${h.threads?.length ?? 0}`);
    } catch {
      out.push("", "(history.json couldn't be read)");
    }
  }
  const other = zip.entries.filter((e) => !["summary.txt", "history.json", "costs.jsonl"].includes(e.name) && !e.name.startsWith("logs/")).map((e) => e.name);
  if (other.length) out.push("", `Other files: ${other.join(", ")}`);
  return out.join("\n");
}
