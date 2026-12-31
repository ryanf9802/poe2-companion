import type { ComponentData, CompareData, ItemCardData } from "../../engine/components";
import type { MarketCardData, MarketRow } from "../../engine/market/types";
import { splitSegments } from "../../engine/markers";
import type { Doc } from "../../engine/docs/types";
import { chipHtml } from "./docView";
import { renderMarkdown } from "./markdown";
import { KEY_PAGES } from "../links";
import { aboutFromClick, renderReportView, reportLinkHtml, type ReportAbout } from "./report";
import {
  filterThreads,
  moveHighlight,
  relativeTime,
  stepThread,
  threadArea,
  threadLabel,
  threadPosition,
  type HistoryTurn,
  type Thread,
  type ThreadItem,
} from "../history";
import { addItemAt as addItemAtPure, hasText, isEmpty, itemIds, keptOnNewThread, MAX_ITEMS, normalize, planAdd, plainText, units, wordsAt, type ItemInfo, type Sel, type Seg } from "../question";
import { hasContent, insertItem, insertText, markSelected, readSegs, readSel, revealCaret, sanitizeSelection, selectAll, setSegs, staticTokenHtml, writeSel } from "./questionBox";
import { WATCHDOG } from "../../answer/providers/watchdog";
import type { GemPeek } from "../../engine/gem/peek";
import type { MemoryScreen } from "../memory";
import type { ViewEntry, ViewSection } from "../../engine/memory/view";
import { updateBar, versionLine } from "./updateText";
import { voiceInput, type VoiceStatus } from "./voice";
import { pretendMic, realMic } from "./microphone";
import type { AiState, AnswerEvent, ModelChoice, PanelApi, PanelSettings, PanelState, Peek } from "../preload";

declare global {
  interface Window {
    panel: PanelApi;
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = $<HTMLElement>("root");
const header = $<HTMLElement>("header");
const compat = $<HTMLElement>("compat");
const updateEl = $<HTMLElement>("update");
const content = $<HTMLElement>("content");

let state: PanelState | undefined;
/** The documents of the conversation on screen (decision 0031): the live state; answers only place them. */
let docs: Doc[] = [];
let settings: PanelSettings = { hotkey: "`", showDetails: false, showCompanionIcon: true, webSearch: true, tradeLookups: false, model: "" };
let models: ModelChoice[] = [];
let memoryWho = "";
let aiReady = false;
let setupNeeded = false;
let view: "ask" | "setup" | "settings" | "history" | "report" | "memory" | undefined;
/**
 * What the page knows of each item it has shown: in the box, in the conversation, in a resumed thread. An item is its id (main's registry);
 * the box's own content is the DOM while the box is on screen, and `boxSegs` and `boxSel` otherwise.
 */
const infos = new Map<string, ItemInfo>();
const nameOf = (id: string): string => infos.get(id)?.name ?? "item";
/** Where the conversation was scrolled to when the box was last on screen: coming back from another view restores it. */
let askScroll = 0;
let askAtBottom = true;
let restoreUntil = 0;
let notice = "";
let thread: HTMLElement | undefined;
/**
 * A turn of the conversation on screen. The wiki's licence line belongs to the answer while it is shown, and isn't saved.
 * `segs` has its items by the keys of `held` (ids for a question asked here, refs for one resumed from history); `held` lists them with name and capture time.
 */
type LiveTurn = HistoryTurn & { qid?: number; attribution?: string; held?: Record<string, { name: string; rarity: string; at: number }> };
/**
 * The answer on its way, kept whether or not the question box is on screen (the player may be in Settings or History while it
 * arrives): the box draws it into `streamingEl` when there is one.
 */
let answering = false;
let streamingEl: HTMLElement | undefined;
/** No text after this long (providers/watchdog.ts: stillWorkingMs): "Still working..." replaces the dots. */
let stillWorking = false;
let stillTimer: ReturnType<typeof setTimeout> | undefined;
/** Questions are numbered as they are asked; an answer's events carry the number, so one that arrives late (after the next question began) is told apart. */
let nextQid = 0;
let streamQid = 0;
let streamingText = "";
let streamingNote = "";
let streamingFinal = false;
let streamingComponents: HistoryTurn["components"];
let returnTo: PanelState | undefined;
// Question history (see "history" section below).
let convo: LiveTurn[] = [];
/** Where this thread stands among the saved ones, for "2 of 14" and for what Up and Down do (see refreshNav). */
let navPos = -1;
let navTotal = 0;
let navBusy = false;
let histView: "list" | undefined;
let histFrom: PanelState | undefined;
let histThreads: Thread[] = [];
let histQuery = "";
/** History shows only the threads that have documents. */
let histDocsOnly = false;
const DOC_ICON = `<svg class="docicon" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><rect x="1" y="1.5" width="10" height="9" rx="1.5" fill="none" stroke="currentColor"/><path d="M1 4.5h10M4.5 4.5v6" stroke="currentColor" fill="none"/></svg>`;
/** The highlighted row of the history list: Enter picks it. */
let histAt = 0;

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// ---------- header (every view except the question box) ----------

function setHeader(name: string, sub: string, rarity = ""): void {
  header.hidden = false;
  header.className = rarity ? `rarity-${rarity}` : "";
  header.innerHTML = `<div class="title"><div class="name">${esc(name)}</div><div class="sub">${esc(sub)}</div></div>
    <button class="icon" id="hist" title="History (Ctrl+H)"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="6.2"/><path d="M8 4.5V8l2.5 1.5"/></svg></button><button class="icon" id="gear" title="Settings (Ctrl+,)">⚙</button><button class="icon" id="close" title="Close (Esc)">×</button>`;
  $("hist").onclick = () => void openHistoryView();
  $("gear").onclick = () => void openSettingsView();
  $("close").onclick = () => window.panel.hide();
}

// ---------- components: item card and comparison, drawn from engine data ----------

function tierClass(tier: number, count: number): string {
  if (tier <= Math.max(1, Math.ceil(count * 0.25))) return "t-good";
  if (tier <= Math.ceil(count * 0.6)) return "t-mid";
  return "t-low";
}

function cardHtml(d: ItemCardData): string {
  const mods = d.mods
    .map((m, i) => {
      const tier =
        m.tier !== undefined && m.tierCount !== undefined
          ? `<div class="tier ${tierClass(m.tier, m.tierCount)}">T${m.tier}<small>/${m.tierCount}</small></div>`
          : `<div class="tier t-none">${esc(m.kind ?? "")}</div>`;
      return `<div class="mod${i >= d.top ? " extra" : ""}">${tier}<div>${esc(m.text)}</div><div class="roll">${m.roll !== undefined ? `${m.roll}%` : ""}</div></div>`;
    })
    .join("");
  const hidden = d.mods.length - d.top;
  const main = d.main.length ? `<div class="summary">${d.main.map((t) => `<span><b>${esc(t.split(" ")[0]!)}</b> ${esc(t.split(" ").slice(1).join(" "))}</span>`).join("")}</div>` : "";
  const best = d.best ? `<div class="best"><span class="gain">+${d.best.gain}% ${esc(d.best.metric)}</span><div class="label">Best upgrade</div>${esc(d.best.label)}</div>` : "";
  const locked = d.locked ? `<div class="hint">${esc(d.locked)}</div>` : "";
  const all = hidden > 0 ? `<button class="linkbtn showall" data-n="${d.mods.length}">Show all ${d.mods.length} mods</button>` : "";
  return `<div class="icard rarity-${esc(d.rarity)}${settings.showDetails ? " open" : ""}"><div class="ihead"><div class="name">${esc(d.name)}</div><div class="sub">${esc(d.sub)}</div></div>${main}${best}${locked}${mods}${all}</div>`;
}

const num = (n: number, unit: string): string => `${n}${unit}`;

function compareHtml(d: CompareData): string {
  if (!d.rows.length) return `<div class="cmp"><div class="cmp-cap">${esc(d.a.name)} vs ${esc(d.b.name)}</div><div class="hint">No difference in stats.</div></div>`;
  const cap = d.b.slot ? `vs ${d.b.name} · ${d.b.slot}` : `${d.a.name} vs ${d.b.name}`;
  const rows = d.rows
    .map((r) => {
      const cls = r.good === undefined ? "" : r.good ? "good" : "bad";
      const pct = r.pct !== undefined && r.unit === "" && Math.abs(r.pct) >= 1 ? `<small>${r.pct > 0 ? "+" : ""}${Math.round(r.pct)}%</small>` : "";
      return `<span>${esc(r.label)}</span><span class="n">${num(r.a, r.unit)}</span><span class="n">${num(r.b, r.unit)}</span><span class="d ${cls}">${r.diff > 0 ? "+" : ""}${num(r.diff, r.unit)}${pct}</span>`;
    })
    .join("");
  return `<div class="cmp"><div class="cmp-cap">${esc(cap)}</div><div class="cmp-grid"><span></span><span class="h">${esc(d.a.col)}</span><span class="h">${esc(d.b.col)}</span><span class="h"></span>${rows}</div></div>`;
}

/** What the row says about the baseline item, and where the minimum came from. */
/** The row's note, with the kind of modifier it is when that is worth saying (a desecrated or fractured one, or a total over several). */
function marketNote(r: MarketRow, baseline = "yours"): string {
  const kind = r.pseudo ? "total of every line" : r.kind ?? "";
  return [marketNoteOf(r, baseline), kind].filter(Boolean).join(" \u00b7 ");
}

function marketNoteOf(r: MarketRow, baseline: string): string {
  const own = r.current === undefined ? "" : r.current === 0 ? `${baseline}: none` : `${baseline}: ${r.current}`;
  // A total has no roll of its own: what the item has, added up.
  if (r.basis === "item" && r.pseudo) return `this item: ${r.current}`;
  if (r.basis === "item") {
    // A price check: the item's own roll, and the range or tier it came from.
    const rolled = r.roll ? `rolled ${r.roll}, average ${r.current}` : `rolled ${r.current}`;
    const where = r.range ? `${rolled} of ${r.range[0]}\u2013${r.range[1]}` : rolled;
    return [where, r.tierCount ? `T${r.tier} of ${r.tierCount}` : ""].filter(Boolean).join(" \u00b7 ");
  }
  const why = r.basis === "capped" ? `${baseline} is at the top for your level` : r.basis === "yours" ? `one above ${baseline}` : `T${r.tier} of ${r.tierCount}, up to ${r.top}`;
  return [why, own].filter(Boolean).join(" \u00b7 ");
}

/** The Market card: every number is the engine's. A Copy button puts the stat text on the clipboard; nothing is typed in the game. */
function marketHtml(d: MarketCardData): string {
  const named = d.searchName
    ? `<div class="mkt-name"><button class="mcopy" data-copy="${esc(d.searchName)}" title="Copy, then paste into the Market's item name search">Copy</button><span>Search by name: <b>${esc(d.searchName)}</b></span></div>`
    : d.trade?.type
      ? `<div class="mkt-name"><button class="mcopy" data-copy="${esc(d.trade.type)}" title="Copy, then paste into the Market's item search">Copy</button><span>Search for: <b>${esc(d.trade.type)}</b></span></div>`
      : "";
  const facts = d.facts?.length ? `<div class="mkt-facts">${d.facts.map(esc).join(" \u00b7 ")}</div>` : "";
  const head = [
    `<span><b>${esc(d.category)}</b></span>`,
    d.base ? `<span>${esc(d.base.label)}</span>` : "",
    d.maxLevel !== undefined ? `<span>Level \u2264 <b>${d.maxLevel}</b></span>` : "",
    d.maxPrice ? `<span>Max price <b>${esc(d.maxPrice)}</b></span>` : "",
  ].join("");
  const rows = d.rows
    .map(
      (r, i) =>
        `${r.need === "nice" && d.rows[i - 1]?.need === "must" ? `<div class="mkt-more">Too many results? Add:</div>` : ""}<div class="mkt-row ${r.need}"><button class="mcopy" data-copy="${esc(r.text)}" title="Copy, then paste into the Market's stat search">Copy</button><span class="stat">${esc(r.text)}</span><span class="min">${r.negative ? "\u2264" : "\u2265"} ${r.min}<small>${esc(marketNote(r, d.baseline))}</small></span></div>`,
    )
    .join("");
  const pseudo = d.pseudo
    ? `<div class="mkt-line">Or one filter: <button class="mcopy" data-copy="${esc(d.pseudo.text)}">Copy</button> <b>${esc(d.pseudo.text)}</b> \u2265 ${d.pseudo.min} (counts any mix; the Market's wording isn't verified)</div>`
    : "";
  const loosen = d.loosen.length ? `<div class="mkt-line"><b>No results?</b> ${d.loosen.map(esc).join(" \u00b7 ")}</div>` : "";
  const two = d.twoNumber?.length
    ? `<div class="mkt-line"><b>Also rolls, no minimum</b> (two numbers: add it by name without a value, higher is better): ${d.twoNumber.map(esc).join("; ")}</div>`
    : "";
  const left = d.leftOut?.length ? `<div class="mkt-line"><b>Left out:</b> ${d.leftOut.map(esc).join("; ")}</div>` : "";
  const notes = d.notes.map((n) => `<div class="mkt-line">${esc(n)}</div>`).join("");
  const card = `<div class="mkt">${named}<div class="mkt-head">${head}</div>${facts}<div class="mkt-rows">${rows}</div>${two}${pseudo}${loosen}${left}${notes}</div>`;
  // Under a price the filters are one click away, not in the way.
  return d.collapsed ? `<details class="mkt-fold"><summary>Show filters</summary>${card}</details>` : card;
}

/** Where an answer placed a document the thread shows a chip: its title and progress, and Open. The table is in the document panel beside the panel. */
function docChip(id: string): string {
  const doc = docs.find((d) => d.id === id);
  return doc ? chipHtml(doc) : "";
}

function componentHtml(d: ComponentData): string {
  return d.type === "item" ? cardHtml(d) : d.type === "compare" ? compareHtml(d) : d.type === "market" ? marketHtml(d) : d.type === "doc" ? docChip(d.id) : "";
}

/** The documents changed (a tick in the panel beside, the model): every chip says where its document stands. */
function redrawChips(): void {
  document.querySelectorAll<HTMLElement>(".docchip").forEach((el) => {
    const doc = docs.find((d) => d.id === el.dataset.doc);
    if (!doc) return;
    const fresh = document.createElement("div");
    fresh.innerHTML = chipHtml(doc);
    el.replaceWith(fresh.firstElementChild!);
  });
}
window.panel.onDocs((next) => {
  docs = next;
  redrawChips();
  refreshThreadBar();
});
document.addEventListener("click", (e) => {
  const id = (e.target instanceof Element ? e.target : null)?.closest<HTMLElement>(".docchip")?.dataset.doc;
  if (id) window.panel.docOpen(id);
});
document.addEventListener("keydown", (e) => {
  const chip = (e.target instanceof Element ? e.target : null)?.closest<HTMLElement>(".docchip");
  if (chip?.dataset.doc && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    e.stopPropagation();
    window.panel.docOpen(chip.dataset.doc);
  }
});

document.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(".mcopy");
  if (!btn?.dataset.copy) return;
  window.panel.copy(btn.dataset.copy);
  btn.textContent = "Copied";
  btn.classList.add("done");
  setTimeout(() => {
    btn.textContent = "Copy";
    btn.classList.remove("done");
  }, 1500);
});

// "Show all N mods" on any card.
document.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(".showall");
  if (!btn) return;
  const open = btn.closest(".icard")!.classList.toggle("open");
  btn.textContent = open ? "Show fewer" : `Show all ${btn.dataset.n} mods`;
});

/** Prose and components in order. While streaming, a component line is a quiet placeholder, never the raw marker. */
function formatAnswer(text: string, components: HistoryTurn["components"], final: boolean, _turn?: LiveTurn): string {
  return splitSegments(text, !final)
    .map((seg) => {
      if (seg.kind === "text") return renderMarkdown(seg.text);
      if (seg.kind === "pending") return `<div class="ph"></div>`;
      if (!final) return `<div class="ph"></div>`;
      const data = components?.[seg.key];
      return data ? componentHtml(data) : "";
    })
    .join("");
}

// ---------- the question box ----------

const SHORTCUTS = { history: "Ctrl+H", settings: "Ctrl+,", newThread: "Ctrl+N", memory: "Ctrl+M" };

// The box is a contenteditable with text and item tokens. While it is on screen the DOM is its content; `boxSegs` and `boxSel` hold it when it is not
// (Settings or History is up) and its caret between visits. The caret is kept as a position (a token counts one), so it survives the box being
// concealed, unfocused or drawn again.
let boxSegs: Seg[] = [];
let boxSel: Sel = { start: 0, end: 0 };
/** Changes made by this file (an item arriving) aren't the player typing. */
let programmatic = false;

const liveBox = (): HTMLElement | null => (view === "ask" ? document.getElementById("question") : null);
const currentSegs = (): Seg[] => {
  const el = liveBox();
  return el ? readSegs(el) : boxSegs;
};
const currentSel = (): Sel => {
  const el = liveBox();
  return (el && readSel(el)) || boxSel;
};

/** Item ids of the conversation's latest question that had items (what a question with no item in it is about), by key into its `held`. */
function latestHeld(): { turn: LiveTurn; keys: string[] } | undefined {
  for (let i = convo.length - 1; i >= 0; i--) {
    const keys = Object.keys(convo[i]!.held ?? {});
    if (keys.length) return { turn: convo[i]!, keys };
  }
  return undefined;
}

/** Something Enter on an empty box can act on: an item in the box, or one in the conversation. */
const hasItemTarget = (): boolean => itemIds(currentSegs()).length > 0 || !!latestHeld();

/** The placeholder, and the controls that need an item, follow the box. */
/** Does the box hold an unsent draft (text, or items the player put there)? Main is told when that changes: with a draft, the next hotkey press reopens this thread. */
let draftReported = false;
function noteDraft(): void {
  const has = !isEmpty(currentSegs());
  if (has === draftReported) return;
  draftReported = has;
  window.panel.boxDraft(has);
}

function refreshBox(): void {
  noteDraft();
  const el = liveBox();
  if (!el) return;
  const segs = readSegs(el);
  el.classList.toggle("blank", !hasContent(el));
  el.dataset.placeholder = hasItemTarget() ? "Ask, or Enter for details" : "Ask a question";
  refreshAbout(segs);
  markSelected(el);
}

/** More items than this in a question or the follow-up line: the first SHOWN_ITEMS, then "+N more". */
const MANY_ITEMS = 6;
const SHOWN_ITEMS = 3;
let aboutOpen = false;

/** Under the box, when it holds no item: which items a follow-up is about, if the conversation doesn't already show it right above. */
function refreshAbout(segs: readonly Seg[] = currentSegs()): void {
  const host = document.getElementById("about");
  if (!host) return;
  const latest = latestHeld();
  const visible = !latest || latest.turn === convo[convo.length - 1];
  if (itemIds(segs).length || !latest || visible) {
    host.innerHTML = "";
    host.hidden = true;
    return;
  }
  host.hidden = false;
  // A long list is the first few and "+N more", which opens the whole list (it then scrolls inside its own box).
  const shown = aboutOpen || latest.keys.length <= MANY_ITEMS ? latest.keys : latest.keys.slice(0, SHOWN_ITEMS);
  const more = latest.keys.length - shown.length;
  host.classList.toggle("open", aboutOpen && latest.keys.length > MANY_ITEMS);
  host.innerHTML = `Follow-ups are about ${shown.map((k) => staticTokenHtml(latest.turn.held![k]!)).join(" ")}${more > 0 ? ` <button class="linkbtn" id="aboutMore">+${more} more</button>` : aboutOpen && latest.keys.length > MANY_ITEMS ? ` <button class="linkbtn" id="aboutLess">fewer</button>` : ""}`;
  document.getElementById("aboutMore")?.addEventListener("click", () => ((aboutOpen = true), refreshAbout()));
  document.getElementById("aboutLess")?.addEventListener("click", () => ((aboutOpen = false), refreshAbout()));
}

/** Put content in the box (a new thread, a sent question): no undo step, the caret at the end unless told. */
function setBox(segs: Seg[], sel: Sel = { start: units(segs), end: units(segs) }): void {
  boxSegs = normalize(segs);
  boxSel = sel;
  const el = liveBox();
  if (!el) return;
  setSegs(el, boxSegs, (id) => infos.get(id));
  if (document.activeElement === el) writeSel(el, sel);
  refreshBox();
  revealCaret(el);
}

/** Keep the model in step with the DOM after the player edited. */
function syncBox(): void {
  const el = liveBox();
  if (!el) return;
  boxSegs = readSegs(el);
  boxSel = readSel(el) ?? boxSel;
  refreshBox();
}

/** An item was copied: it goes into the box at the caret (or where the caret last was), replacing a selection. Not twice; at most 24; and a forgotten set is replaced. */
function addItem(info: ItemInfo): void {
  infos.set(info.id, info);
  const segs = currentSegs();
  const plan = planAdd(segs, info.id, (id) => infos.get(id)?.at, info.at);
  if (plan.action === "skip") {
    if (plan.why === "full") setNotice(`The question already holds ${MAX_ITEMS} items.`);
    refreshBox();
    return;
  }
  const sel = plan.replaceAll ? { start: 0, end: units(segs) } : currentSel();
  const el = liveBox();
  programmatic = true;
  try {
    if (el) {
      boxSegs = insertItem(el, info, sel, plan, segs);
      boxSel = readSel(el) ?? boxSel;
    } else {
      const next = addItemAtModel(segs, sel, info.id, plan);
      boxSegs = next.segs;
      boxSel = next.sel;
    }
  } finally {
    programmatic = false;
  }
  setNotice("");
  refreshBox();
  document.getElementById("peek")?.remove();
}
const addItemAtModel = (segs: Seg[], sel: Sel, id: string, plan: Extract<ReturnType<typeof planAdd>, { action: "insert" }>) => addItemAtPure(segs, sel, id, plan);

function updatePlaceholder(): void {
  refreshBox();
}

/** The hotkey must never type into the box: the key is still delivered to the focused window. */
function isHotkey(e: KeyboardEvent): boolean {
  const acc = toAccelerator(e);
  return !!acc && acc === settings.hotkey && !/^[A-Za-z0-9]$/.test(acc);
}

function focusBox(): void {
  const el = liveBox();
  if (!el) return;
  el.focus({ preventScroll: true });
  writeSel(el, boxSel);
  revealCaret(el);
}

function wireBox(el: HTMLElement): void {
  el.addEventListener("input", () => {
    if (!programmatic) window.panel.typing();
    syncBox();
  });
  el.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (isHotkey(e)) {
      e.preventDefault();
      return;
    }
    // Editing keys act on a selection inside the box. If it was left elsewhere (or inside a token), put it back first: otherwise Ctrl+A would
    // select the page and Backspace would delete nothing.
    if (sanitizeSelection(el, boxSel)) syncBox();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      selectAll(el);
      syncBox();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      // Shift+Enter is a new line in the question; Enter sends it.
      if (e.shiftKey) newLine(el);
      else sendBox();
      return;
    }
    // Up and Down move between threads, in place, while the box is empty; with anything in it they move the caret as in any text box.
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !hasContent(el) && !answering) {
      e.preventDefault();
      void stepToThread(e.key);
    }
  });
  // Pasted and dropped text is plain, on one line.
  const plain = (text: string): void => {
    const one = text.replace(/\s*[\r\n]+\s*/g, " ");
    if (one) insertText(el, one);
  };
  el.addEventListener("paste", (e) => {
    e.preventDefault();
    plain(e.clipboardData?.getData("text/plain") ?? "");
  });
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    plain(e.dataTransfer?.getData("text/plain") ?? "");
  });
  el.addEventListener("dragstart", (e) => e.preventDefault());
  // No bold or italic from a shortcut.
  el.addEventListener("beforeinput", (e) => {
    if (e.inputType.startsWith("format")) e.preventDefault();
  });
  // A click on a token selects it (Backspace and Delete then remove it; typing replaces it).
  el.addEventListener("mousedown", (e) => {
    const tok = (e.target as HTMLElement | null)?.closest<HTMLElement>(".tok");
    if (!tok || !el.contains(tok)) return;
    e.preventDefault();
    window.panel.focus();
    el.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNode(tok);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  });
}

document.addEventListener("selectionchange", () => {
  const el = liveBox();
  if (!el) return;
  const sel = readSel(el);
  if (sel) boxSel = sel;
  markSelected(el);
});

function renderAsk(): void {
  // No model yet: every way to the question box leads to setup.
  if (setupNeeded) return renderSetup();
  view = "ask";
  histView = undefined;
  header.hidden = true;
  content.className = "ask";
  const keyHint = (k: string): string => `<kbd>${esc(k)}</kbd>`;
  content.innerHTML = `<div class="askbar"><div class="field"><div id="question" class="qbox blank" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Question" spellcheck="false" data-placeholder=""></div><button class="mic" id="mic" aria-label="Speak your question"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="5.6" y="1.6" width="4.8" height="8" rx="2.4"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2"/></svg></button></div>
    <div class="voice" id="voiceLine" hidden></div>
    <div class="quick"><button class="qbtn" id="qHist">History${keyHint(SHORTCUTS.history)}</button><button class="qbtn" id="qMemory" title="What the app remembers about you and your character">Memory${memoryWho ? `<span class="who">${esc(memoryWho)}</span>` : ""}${keyHint(SHORTCUTS.memory)}</button><button class="qbtn" id="qSettings">Settings${keyHint(SHORTCUTS.settings)}</button><button class="qbtn" id="qNew" title="Start a fresh thread">New thread${keyHint(SHORTCUTS.newThread)}</button></div>
    <div class="about" id="about" hidden></div>
    ${notice ? `<div class="note" id="notice">${esc(notice)}</div>` : ""}
    <div id="threadbar"></div></div>
    <div class="threadwrap"><div class="answer" id="thread"></div><button id="moreHint" hidden>↓ More</button></div>`;
  $("mic").onclick = () => {
    window.panel.focus();
    voice.toggle();
  };
  paintVoice();
  $("qHist").onclick = () => void openHistoryView();
  $("qMemory").onclick = () => void openMemoryView();
  $("qSettings").onclick = () => void openSettingsView();
  $("qNew").onclick = () => void newThread();
  thread = $("thread");
  const box = $("question");
  setSegs(box, boxSegs, (id) => infos.get(id));
  wireBox(box);
  initThreadUI();
  setupScrollHint();
  refreshBox();
  // Not typeable until the main process has handed the panel focus (a few tenths of a second after the key press).
  if (root.dataset.ready !== "1") root.dataset.ready = "0";
  else focusBox();
}

// ---------- voice (decision 0034): hold the hotkey, or the mic button. The words go into the box; nothing is ever sent for the player. ----------

let fakeMic = false;
let keepVoice = false;
let voiceStatus: VoiceStatus = { listening: undefined, text: "", preview: "" };
const voice = voiceInput({
  mic: () => (fakeMic ? pretendMic : realMic),
  prepare: () => window.panel.voicePrepare(),
  transcribe: (wav) => window.panel.voiceTranscribe(wav, itemIds(currentSegs())),
  preview: (wav) => window.panel.voicePreview(wav, itemIds(currentSegs())),
  status: (s) => {
    voiceStatus = s;
    paintVoice();
  },
  heard: (text) => addSpoken(text),
  measured: (timing) => window.panel.log("voiceAudio", { ...timing }),
  keep: (wav) => {
    if (keepVoice) window.panel.voiceKeep(wav);
  },
});
window.panel.onVoiceProgress((p) => voice.progress(p));
window.panel.onVoice((command, at) => {
  if (command === "arm") return voice.arm(at);
  if (command === "discard") return voice.discard();
  if (command === "stop") return voice.stop();
  // The key was held over another view of the panel: the box is what is being talked to.
  if (view !== "ask") {
    const ask = askState();
    if (ask) render(ask);
  }
  voice.start("hold", at);
});

// While the key is held its repeats arrive here too (the panel has focus by then): none of them is typed, whatever key it is.
document.addEventListener("keydown", (e) => {
  if (voiceStatus.listening === "hold" && toAccelerator(e) === settings.hotkey) e.preventDefault();
}, true);

function paintVoice(): void {
  const line = document.getElementById("voiceLine");
  if (!line) return;
  // The preview is drawn by the style sheet after what is in the box: it is no part of the content, so it can't be edited, sent or saved.
  const box = liveBox();
  if (box) {
    const changed = box.getAttribute("data-preview") !== (voiceStatus.preview || null);
    if (voiceStatus.preview) box.setAttribute("data-preview", voiceStatus.preview);
    else box.removeAttribute("data-preview");
    if (voiceStatus.preview && changed) box.scrollTop = box.scrollHeight;
  }
  line.hidden = !voiceStatus.text;
  line.textContent = voiceStatus.text;
  line.classList.toggle("on", !!voiceStatus.listening);
  const mic = document.getElementById("mic");
  mic?.classList.toggle("on", !!voiceStatus.listening);
  mic?.setAttribute("title", voiceStatus.listening ? "Stop listening" : "Speak your question (or hold the hotkey)");
}

/** The words go in at the caret, as typing would put them (Ctrl+Z takes them out again). */
function addSpoken(words: string): void {
  const sel = currentSel();
  const next = wordsAt(currentSegs(), sel, words);
  const el = liveBox();
  if (el && document.activeElement === el) {
    writeSel(el, sel);
    // Not the player typing: an item still on its way from the game may still go in.
    programmatic = true;
    try {
      insertText(el, next.text);
    } finally {
      programmatic = false;
    }
    syncBox();
  } else {
    setBox(next.segs, next.sel);
  }
  setNotice("");
}

/** Shift+Enter: one line break at the caret (a typed character, so Ctrl+Z takes it back). */
function newLine(el: HTMLElement): void {
  if (!document.execCommand("insertLineBreak")) insertText(el, "\n");
  revealCaret(el);
}

/** Enter in the box: a question with text is sent; only items (or nothing) shows the card of the item added last. */
function sendBox(): void {
  const segs = currentSegs();
  if (hasText(segs)) submit(segs);
  else if (hasItemTarget()) void showPeek(itemIds(segs));
}

/** Enter with no text: the item card and best upgrade, straight from the engine. No AI involved. */
async function showPeek(ids: string[]): Promise<void> {
  const res: Peek | null = await window.panel.peek(ids);
  if (!res || !thread) return;
  document.getElementById("peek")?.remove();
  const box = document.createElement("div");
  box.id = "peek";
  box.className = "peek";
  if (res.gem) {
    box.innerHTML = gemCardHtml(res.gem);
    thread.appendChild(box);
    thread.scrollTop = 0;
    return;
  }
  box.innerHTML = `${res.blocks.map((b) => componentHtml(b)).join("")}<div class="hint vers">Game data ${esc(res.gameVersion)}</div>`;
  thread.appendChild(box);
  thread.scrollTop = 0;
}

// ---------- the gem card (Enter on an empty box with a gem as the chip) ----------

function gemCardHtml(g: GemPeek): string {
  const stats = [
    g.level ? `<span><b>${esc(g.level)}</b> level</span>` : "",
    g.quality !== undefined ? `<span><b>${g.quality > 0 ? "+" : ""}${g.quality}%</b> quality</span>` : "",
    g.cost ? `<span><b>${esc(g.cost)}</b> cost</span>` : "",
    g.reservation ? `<span><b>${esc(g.reservation)}</b> reserved</span>` : "",
    g.sockets !== undefined ? `<span><b>${g.sockets}</b> support socket${g.sockets === 1 ? "" : "s"}</span>` : "",
  ].join("");
  const needs = [g.requires, g.weapons.join(", ")].filter(Boolean).join(" \u00b7 ");
  const kind = g.kind === "support" ? "Support gem" : g.kind === "skill" ? "Skill gem" : "Gem";
  return `<div class="icard gemcard rarity-Gem open"><div class="ihead"><div class="name">${esc(g.name)}</div><div class="sub">${kind}${g.tags.length ? ` \u00b7 ${esc(g.tags.join(", "))}` : ""}</div></div>
    ${stats ? `<div class="summary">${stats}</div>` : ""}${needs ? `<div class="hint">Requires ${esc(needs)}</div>` : ""}</div>`;
}

/** The items a question holds, as the conversation keeps them. */
const heldOf = (ids: readonly string[]): NonNullable<LiveTurn["held"]> => Object.fromEntries(ids.map((id) => [id, { name: nameOf(id), rarity: infos.get(id)?.rarity ?? "", at: infos.get(id)?.at ?? 0 }]));

/** An answer is on its way to this question's block. */
function beginAnswer(block: HTMLElement, qid: number): void {
  answering = true;
  stillWorking = false;
  if (stillTimer) clearTimeout(stillTimer);
  stillTimer = setTimeout(() => {
    if (answering && qid === streamQid && !streamingText && !streamingFinal) {
      stillWorking = true;
      paintStreaming();
    }
  }, WATCHDOG.stillWorkingMs);
  streamQid = qid;
  streamingEl = block.querySelector(".a") as HTMLElement;
  streamingText = "";
  streamingNote = "";
  streamingFinal = false;
  streamingComponents = undefined;
}

function submit(segs: Seg[]): void {
  if (!thread) return;
  memUndo = false;
  thread.querySelectorAll(".memline").forEach((el) => {
    if (!el.querySelector("[data-memundo]")) return;
    el.querySelector("[data-memundo]")!.remove();
    el.textContent = (el.textContent ?? "").replace(/\s*\u00b7\s*$/, "");
  });
  document.getElementById("peek")?.remove();
  const turn = noteQuestion(segs, heldOf(itemIds(segs)));
  const qid = ++nextQid;
  turn.qid = qid;
  const block = document.createElement("div");
  block.className = "qa";
  block.dataset.q = String(qid);
  block.innerHTML = `<div class="q">${questionHtml(turn)}</div><div class="a">…</div>`;
  thread.appendChild(block);
  beginAnswer(block, qid);
  window.panel.ask(segs, qid);
  // Sending uses up the set: the box is empty, and the next item starts a new one.
  setBox([]);
  thread.scrollTop = thread.scrollHeight;
}

// ---------- long answers: the window grows (main caps it); beyond that only the conversation scrolls ----------

const nearBottom = (): boolean => !thread || thread.scrollHeight - thread.scrollTop - thread.clientHeight < 24;

function updateScrollHint(): void {
  // Coming back from another view: the window is still being fitted, so put the conversation back where it was until it settles.
  if (thread && performance.now() < restoreUntil) thread.scrollTop = askAtBottom ? thread.scrollHeight : askScroll;
  const hint = document.getElementById("moreHint");
  if (hint && thread) hint.hidden = thread.scrollHeight - thread.clientHeight < 4 || nearBottom();
  // A line cut by the top edge of a long answer looks broken: the top fades a little once it has scrolled.
  thread?.classList.toggle("scrolled", thread.scrollTop > 4);
  // A hair of overflow (a fractional layout) shows no scrollbar; a real one, from a capped window or any other cause, always scrolls.
  thread?.classList.toggle("fits", !!thread && thread.scrollHeight - thread.clientHeight < 4);
}

function setupScrollHint(): void {
  if (!thread) return;
  const t = thread;
  // The player taking over ends the restoring.
  for (const type of ["wheel", "pointerdown", "keydown"]) t.addEventListener(type, () => (restoreUntil = 0), { passive: true });
  t.addEventListener("scroll", () => {
    if (performance.now() >= restoreUntil) {
      askScroll = t.scrollTop;
      askAtBottom = nearBottom();
    }
    updateScrollHint();
  });
  $("moreHint").onclick = () => thread!.scrollTo({ top: thread!.scrollHeight, behavior: "smooth" });
}

// ---------- settings ----------

function toAccelerator(e: KeyboardEvent): string | undefined {
  const named: Record<string, string> = {
    Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
    Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Space: "Space", Tab: "Tab",
    Insert: "Insert", Delete: "Delete", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
  };
  let key: string | undefined;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^F\d{1,2}$/.test(e.code)) key = e.code;
  else if (/^Numpad\d$/.test(e.code)) key = `num${e.code.slice(6)}`;
  else key = named[e.code];
  if (!key) return undefined;
  const mods = [e.ctrlKey ? "Control" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : ""].filter(Boolean);
  return [...mods, key].join("+");
}

/** The state that shows the question box, for coming back to it from another view. */
function askState(): PanelState | undefined {
  return state ? ({ ...state, kind: "ask" } as PanelState) : undefined;
}

/** New AI settings, also in the states other views come back to (they carry what they were sent with). */
function adoptAi(res: AiState): void {
  settings = res.settings;
  aiReady = res.aiReady;
  setupNeeded = res.needsSetup;
  const ai = { settings, aiReady, needsSetup: setupNeeded };
  if (state) state = { ...state, ...ai };
  if (returnTo) returnTo = { ...returnTo, ...ai };
  if (histFrom) histFrom = { ...histFrom, ...ai };
}

// ---------- setup: the first run, before there is a model (decision 0035) ----------

const PROVIDER_LABELS: Record<ModelChoice["provider"], string> = { anthropic: "Anthropic (Claude)", openai: "OpenAI" };
const keyPlaceholder = (p: ModelChoice["provider"]): string => (p === "openai" ? "sk-…" : "sk-ant-…");

function renderSetup(): void {
  view = "setup";
  histView = undefined;
  thread = undefined;
  header.hidden = false;
  header.className = "";
  header.innerHTML = `<div class="title"><div class="name">Set up poe2c</div><div class="sub">One key, then you're ready</div></div><button class="icon" id="close" title="Close (Esc)">×</button>`;
  $("close").onclick = () => window.panel.hide();
  content.className = "";
  const chosen = models.find((m) => m.id === settings.model);
  const providers = [...new Set(models.map((m) => m.provider))].sort((a) => (a === "anthropic" ? -1 : 1));
  content.innerHTML = `<div class="settings setup">
    <div class="hint">poe2c answers with an AI model, using your own API key. The provider account needs some credit; an answer usually costs about a cent or less.</div>
    <h2>Provider</h2>
    <div class="row"><select id="setupProvider">${providers.map((p) => `<option value="${p}"${p === (chosen?.provider ?? "anthropic") ? " selected" : ""}>${PROVIDER_LABELS[p]}</option>`).join("")}</select></div>
    <h2>API key</h2>
    <input type="password" id="setupKey" autocomplete="off" />
    <div class="hint" style="margin-top:4px"><button class="linkbtn" id="setupGetKey" style="text-decoration:underline">Get a key</button> from your account there. It is stored encrypted on this PC.</div>
    <h2>Model</h2>
    <div class="row"><select id="setupModel"></select></div>
    <div class="row"><button class="btn" id="setupStart">Check and start</button></div>
    <div class="hint no" id="setupMsg"></div>
  </div>`;
  const provider = (): ModelChoice["provider"] => $<HTMLSelectElement>("setupProvider").value as ModelChoice["provider"];
  const keyField = $<HTMLInputElement>("setupKey");
  const start = $<HTMLButtonElement>("setupStart");
  const msg = $("setupMsg");
  const listModelsOf = (): void => {
    const mine = models.filter((m) => m.provider === provider());
    const pick = mine.find((m) => m.id === settings.model) ?? mine.find((m) => m.providerDefault);
    $("setupModel").innerHTML = mine.map((m) => `<option value="${esc(m.id)}"${m === pick ? " selected" : ""}>${esc(m.label)}</option>`).join("");
    keyField.placeholder = keyPlaceholder(provider());
  };
  listModelsOf();
  $("setupProvider").onchange = () => {
    listModelsOf();
    keyField.value = "";
    msg.textContent = "";
  };
  $("setupGetKey").onclick = () => window.panel.openLink(KEY_PAGES[provider()]);
  const submitKey = async (): Promise<void> => {
    const key = keyField.value.trim();
    if (start.disabled) return;
    if (!key) {
      msg.textContent = "Paste your API key first.";
      return;
    }
    const model = $<HTMLSelectElement>("setupModel").value;
    start.disabled = true;
    msg.className = "hint";
    msg.textContent = "Checking key…";
    const res = await window.panel.setKey(key, provider());
    if (!res.ok) {
      start.disabled = false;
      msg.className = "hint no";
      msg.textContent = `That didn't work: ${res.message ?? "unknown error"}`;
      return;
    }
    adoptAi(await window.panel.saveSettings({ model }));
    if (state && view === "setup") {
      // Draw the question box from scratch, ready to type in.
      view = undefined;
      render({ ...state, kind: "ask" } as PanelState);
      root.dataset.ready = "1";
      window.panel.focus();
      focusBox();
    }
  };
  start.onclick = () => void submitKey();
  keyField.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void submitKey();
  });
}

async function openSettingsView(): Promise<void> {
  if (view === "settings") return;
  returnTo = view === "history" ? histFrom : state;
  window.panel.focus();
  renderSettings();
}

/** Report a problem: from Settings, the tray (a "report" state) or the link under an answer. */
function openReportView(about?: ReportAbout): void {
  if (view !== "report") returnTo = view === "history" ? histFrom : view === "settings" ? returnTo : state;
  window.panel.focus();
  view = "report";
  histView = undefined;
  setHeader("Report a problem", "poe2c");
  renderReportView(content, about, () => (returnTo ? render(returnTo) : window.panel.hide()));
}

/** The provider of the model chosen in Settings. */
function modelProvider(): ModelChoice["provider"] {
  return models.find((m) => m.id === settings.model)?.provider ?? "anthropic";
}

function renderSettings(message = ""): void {
  if (view === "ask") syncBox();
  histView = undefined;
  view = "settings";
  setHeader("Settings", "poe2c");
  content.className = "";
  content.innerHTML = `<div class="settings">
    <h2>Hotkey</h2>
    <div class="row"><div class="key" id="key">${esc(settings.hotkey)}</div><button class="btn" id="record">Change</button></div>
    <div class="hint">The app's only hotkey. It opens the question box on a new thread (press it, then Up, to be back in your last one), unless you left a question unsent: then it reopens that one; over an item it adds the item to your question, at the caret. Press it with the cursor over the panel to close it.
      It only works while the game or this panel is active, and the key keeps working normally in other apps.
      The game still sees it, so pick a key your game doesn't use.</div>
    <h2>Display</h2>
    <label class="check"><input type="checkbox" id="details" ${settings.showDetails ? "checked" : ""}/> Show every mod on item cards without clicking</label>
    <label class="check"><input type="checkbox" id="companionIcon" ${settings.showCompanionIcon ? "checked" : ""}/> Show companion icon over the game</label>
    <h2>AI model</h2>
    ${models.length ? `<div class="row"><select id="model" title="The model that answers questions">${models.map((m) => `<option value="${esc(m.id)}"${m.id === settings.model ? " selected" : ""}>${esc(m.label)}</option>`).join("")}</select></div>` : ""}
    <label class="check" title="Lets the model look up what people are playing. Searches are billed to your API key."><input type="checkbox" id="webSearch" ${settings.webSearch ? "checked" : ""}/> Search the web for meta questions</label>
    ${aiReady
      ? `<div class="row"><span class="ok">On</span><button class="btn" id="removeKey">Remove key</button></div>`
      : `<div class="hint" style="margin-bottom:6px">This model needs ${modelProvider() === "openai" ? "an OpenAI" : "an Anthropic"} API key.
           <button class="linkbtn" id="getKey" style="text-decoration:underline">Get a key</button> from your account there; the account needs some credit, and an answer costs about a cent or less. The key is checked, then stored encrypted on this PC.</div>
         <div class="row"><input type="password" id="apiKey" placeholder="${keyPlaceholder(modelProvider())}" /><button class="btn" id="saveKey">Save</button></div>`}
    <div class="hint" id="costLine" style="margin-top:6px"></div>
    <details class="experimental"${settings.tradeLookups ? " open" : ""}>
      <summary>Experimental</summary>
      <label class="check"><input type="checkbox" id="tradeLookups" ${settings.tradeLookups ? "checked" : ""}/> Estimate gear prices from the trade site</label>
      <div class="hint warn">Uses trade site endpoints GGG doesn't document, which their terms of use don't allow. Use at your own risk.
        When you price check an item, the app sends the search filters for that item (its category and a few modifier values) and nothing about your account.
        It isn't affiliated with or endorsed by Grinding Gear Games.</div>
    </details>
    <h2>About</h2>
    <div class="hint" id="versionLine">${esc(versionLine(state?.update))}</div>
    <div class="hint" id="msg" style="margin-top:10px">${esc(message)}</div>
    <div style="margin-top:12px"><button class="linkbtn" id="back">← Back</button> <button class="linkbtn" id="toReport" style="margin-left:12px">Report a problem</button></div>
  </div>`;
  $("toReport").onclick = () => openReportView();

  void window.panel.costSummary().then((line) => {
    const el = document.getElementById("costLine");
    if (el) el.textContent = line;
  });
  document.getElementById("model")?.addEventListener("change", async (e) => {
    adoptAi(await window.panel.saveSettings({ model: (e.target as HTMLSelectElement).value }));
    renderSettings();
  });
  const keyEl = $("key");
  $("record").onclick = () => {
    keyEl.textContent = "Press keys…";
    keyEl.classList.add("recording");
    window.panel.pauseHotkey(true);
    const onKey = async (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.key === "Escape") return finish(settings.hotkey, "");
      const acc = toAccelerator(e);
      if (acc) await finish(acc);
    };
    const finish = async (acc: string, note?: string) => {
      document.removeEventListener("keydown", onKey, true);
      keyEl.classList.remove("recording");
      window.panel.pauseHotkey(false);
      if (acc === settings.hotkey) return renderSettings(note ?? "");
      const res = await window.panel.saveSettings({ hotkey: acc });
      settings = res.settings;
      renderSettings(res.ok ? `Hotkey set to ${acc}.` : (res.message ?? "Couldn't set that hotkey."));
    };
    document.addEventListener("keydown", onKey, true);
  };
  $<HTMLInputElement>("details").onchange = async (e) => {
    const res = await window.panel.saveSettings({ showDetails: (e.target as HTMLInputElement).checked });
    settings = res.settings;
  };
  $<HTMLInputElement>("companionIcon").onchange = async (e) => {
    settings = (await window.panel.saveSettings({ showCompanionIcon: (e.target as HTMLInputElement).checked })).settings;
  };
  document.getElementById("webSearch")?.addEventListener("change", async (e) => {
    settings = (await window.panel.saveSettings({ webSearch: (e.target as HTMLInputElement).checked })).settings;
  });
  $<HTMLInputElement>("tradeLookups").onchange = async (e) => {
    settings = (await window.panel.saveSettings({ tradeLookups: (e.target as HTMLInputElement).checked })).settings;
  };
  document.getElementById("getKey")?.addEventListener("click", () => window.panel.openLink(KEY_PAGES[modelProvider()]));
  document.getElementById("saveKey")?.addEventListener("click", async () => {
    const value = ($("apiKey") as HTMLInputElement).value.trim();
    if (!value) return;
    $("msg").textContent = "Checking key…";
    const res = await window.panel.setKey(value, modelProvider());
    adoptAi(res);
    renderSettings(res.ok ? "Key saved." : `That key didn't work: ${res.message ?? "unknown error"}`);
  });
  document.getElementById("removeKey")?.addEventListener("click", async () => {
    adoptAi(await window.panel.clearKey(modelProvider()));
    renderSettings("Key removed.");
  });
  $("back").onclick = () => (returnTo ? render(returnTo) : window.panel.hide());
}

// ---------- history: thread display, stepping between threads, history view ----------

/** A question with its items in place, as small tokens; an older question, saved with one item and no place for it, is plain text. */
function questionHtml(t: LiveTurn): string {
  if (!t.segs) return esc(t.q);
  // With many items, the collapsed line (an earlier question) keeps the first few and says "+N more"; opened, it shows them all.
  const total = t.segs.filter((s) => "item" in s).length;
  const many = total > MANY_ITEMS;
  let n = 0;
  return t.segs
    .map((s) => {
      if (!("item" in s)) return esc(s.t);
      const info = t.held?.[s.item];
      if (!info) return esc(`[${s.item}]`);
      n++;
      return staticTokenHtml(info, many && n > SHOWN_ITEMS ? "extra" : "") + (many && n === SHOWN_ITEMS ? `<span class="moretoks">+${total - SHOWN_ITEMS} more</span>` : "");
    })
    .join("");
}

/** Under an older question that was about an item with no place in its text. */
const heldLabelHtml = (t: LiveTurn): string => {
  const items = t.held && !t.segs ? Object.values(t.held) : [];
  if (!items.length) return "";
  const shown = items.length > MANY_ITEMS ? items.slice(0, SHOWN_ITEMS) : items;
  return `<div class="qitem">About ${shown.map((i) => staticTokenHtml(i)).join(" ")}${shown.length < items.length ? ` <span class="moretoks" style="display:inline">+${items.length - shown.length} more</span>` : ""}</div>`;
};

/** The line under an answer that saved or forgot something. Undo works only on the latest answer, while the app still has what to put back. */
let memUndo = false;
function memLineHtml(t: LiveTurn, latest: boolean): string {
  if (!t.memory) return "";
  return `<div class="memline">${esc(t.memory)}${latest && memUndo ? ` \u00b7 <button class="linkbtn" data-memundo="1">Undo</button>` : ""}</div>`;
}

function turnHtml(t: LiveTurn, collapsed: boolean, latest = false): string {
  const sources = t.sources?.length ? `<div class="sources">${sourcesInner(t.sources, t.attribution)}</div>` : "";
  return `<div class="qa${collapsed ? " collapsed" : ""}"${t.qid ? ` data-q="${t.qid}"` : ""}><div class="q">${questionHtml(t)}</div>${heldLabelHtml(t)}<div class="a">${t.a ? formatAnswer(t.a, t.components, true, t) : "…"}</div>${memLineHtml(t, latest)}${sources}${t.a ? reportLinkHtml(t.q) : ""}</div>`;
}

/** What the answer on its way looks like so far, drawn into its question's block when the box is on screen. */
function paintStreaming(): void {
  if (!streamingEl?.isConnected) return;
  streamingEl.innerHTML = streamingNote
    ? `<span class="hint">${esc(streamingNote)}\u2026</span>`
    : streamingFinal
      ? formatAnswer(streamingText, streamingComponents, true)
      : streamingText
        ? formatAnswer(streamingText, undefined, false)
        : stillWorking
          ? `<span class="hint">Still working\u2026</span>`
          : "\u2026";
}

/** Wire up the conversation under the box: the earlier turns, where this thread stands among the saved ones, and the "New" control. */
function initThreadUI(): void {
  if (!thread) return;
  void refreshNav();

  const bar = document.getElementById("threadbar");
  if (bar) bar.className = "threadbar";
  thread.innerHTML = convo.map((t, i) => turnHtml(t, i < convo.length - 1, i === convo.length - 1)).join("");
  // An answer that arrived while another view was up is drawn as far as it got.
  if (answering && convo.length) {
    streamingEl = thread.querySelector(".qa:last-child .a") as HTMLElement;
    paintStreaming();
  }
  thread.querySelectorAll<HTMLButtonElement>(".sources button").forEach((b) => (b.onclick = () => window.panel.openLink(b.dataset.url!)));
  // Back from another view: the conversation is where it was.
  restoreUntil = performance.now() + 600;
  updateScrollHint();
  thread.onclick = (e) => {
    if ((e.target as HTMLElement).closest("[data-memundo]")) {
      void undoMemory();
      return;
    }
    const qa = (e.target as HTMLElement).closest(".qa");
    if (qa && qa !== thread?.lastElementChild && (e.target as HTMLElement).closest(".q")) qa.classList.toggle("collapsed");
  };
  refreshThreadBar();
}

/** Where the thread on screen stands among the saved ones (the main process knows which it is), for the line under the box. */
async function refreshNav(): Promise<void> {
  const n = await window.panel.historyNav();
  navTotal = n.ids.length;
  navPos = threadPosition(n.ids, n.current ?? undefined);
  refreshThreadBar();
}

/**
 * Up and Down in an empty box: the previous thread from history (most recent first) or the next newer one, and past the newest the fresh, empty thread. In
 * place: the box stays where it is, and typing goes on in the thread shown (the main process holds it as the current one).
 */
async function stepToThread(key: "ArrowUp" | "ArrowDown"): Promise<void> {
  if (navBusy || view !== "ask") return;
  navBusy = true;
  try {
    const n = await window.panel.historyNav();
    const step = stepThread(n.ids, n.current ?? undefined, key);
    if (!step) return;
    if (step.to === "fresh") {
      await window.panel.newThread();
      convo = [];
      docs = [];
    } else {
      const resumed = await window.panel.historyResume(step.to);
      if (!resumed) return;
      convo = resumed.turns.map((x) => heldOfThread(x, resumed.items));
      docs = resumed.docs ?? [];
    }
    answering = false;
    streamingEl = undefined;
    askScroll = 0;
    askAtBottom = true;
    aboutOpen = false;
    notice = "";
    boxSegs = [];
    boxSel = { start: 0, end: 0 };
    thread = undefined;
    renderAsk();
    focusBox();
    window.panel.log("threadStep", { key, to: step.to === "fresh" ? "fresh" : "saved" });
  } finally {
    navBusy = false;
  }
}

function refreshThreadBar(): void {
  const bar = document.getElementById("threadbar");
  if (!bar) return;
  // Which thread this is ("Thread 2 of 14", once it is saved); with nothing asked yet, a quiet pointer to the earlier ones (Up).
  bar.innerHTML = convo.length
    ? `<span>${navPos >= 0 ? `Thread ${navPos + 1} of ${navTotal}` : "Thread"} · ${convo.length} question${convo.length === 1 ? "" : "s"}</span>${docs.length ? `<button class="linkbtn" id="threadDocs" title="Open the documents beside the panel">${DOC_ICON} ${docs.length} document${docs.length === 1 ? "" : "s"}</button>` : ""}<button class="linkbtn" id="newThread" title="Start a fresh thread (${SHORTCUTS.newThread})">New</button>`
    : navTotal
      ? `<span id="navHint" title="Up and Down in an empty box move between your threads">\u2191 earlier threads</span>`
      : "";
  refreshBox();
  document.getElementById("newThread")?.addEventListener("click", () => void newThread());
  document.getElementById("threadDocs")?.addEventListener("click", () => window.panel.docOpen());
}

/**
 * Ctrl+N and "New", from any view: the conversation, unsent text and any answer on its way are let go (an answer on its way is still saved
 * to its own thread's history). The items copied while the panel was opened stay in the box, and nothing else does. The cursor goes to the box.
 */
async function newThread(): Promise<void> {
  memUndo = false;
  const before = currentSegs();
  convo = [];
  docs = [];
  answering = false;
  streamingEl = undefined;
  askScroll = 0;
  askAtBottom = true;
  const fresh = await window.panel.newThread();
  const kept = keptOnNewThread(before, new Set(fresh));
  notice = "";
  if (view !== "ask") {
    thread = undefined;
    boxSegs = kept;
    boxSel = { start: units(kept), end: units(kept) };
    renderAsk();
  } else {
    setBox(kept);
    if (thread) thread.innerHTML = "";
    document.getElementById("notice")?.remove();
    refreshThreadBar();
  }
  focusBox();
}

/** A question asked: it joins the conversation with its items in place. */
function noteQuestion(segs: Seg[], held: NonNullable<LiveTurn["held"]>): LiveTurn {
  thread?.querySelectorAll(".qa").forEach((el) => el.classList.add("collapsed"));
  const hasItems = Object.keys(held).length > 0;
  const q = plainText(segs, nameOf);
  aboutOpen = false;
  const turn: LiveTurn = { q, a: "", at: Date.now(), ...(hasItems ? { segs, held } : {}) };
  convo.push(turn);
  navPos = -1;
  refreshThreadBar();
  return turn;
}

function finishTurn(): void {
  const last = convo[convo.length - 1];
  if (last) {
    last.a = streamingText;
    if (streamingComponents && Object.keys(streamingComponents).length) last.components = streamingComponents;
  }
}

async function openHistoryView(): Promise<void> {
  if (!histView) histFrom = view === "settings" ? returnTo : state;
  window.panel.focus();
  histThreads = await window.panel.historyThreads();
  histQuery = "";
  histDocsOnly = false;
  histAt = 0;
  renderHistoryList();
}

function closeHistory(): void {
  const target = histFrom;
  histView = undefined;
  histFrom = undefined;
  if (target) render(target);
  else window.panel.hide();
}

function historyEscape(): void {
  if (histQuery) {
    histQuery = "";
    histAt = 0;
    renderHistoryList();
  } else closeHistory();
}

function renderHistoryList(): void {
  if (view === "ask") syncBox();
  histView = "list";
  view = "history";
  setHeader("History", `${histThreads.length} saved thread${histThreads.length === 1 ? "" : "s"}`);
  content.className = "";
  const anyDocs = histThreads.some((t) => t.docs?.length);
  content.innerHTML = `<div class="hist"><div class="hbar"><button class="linkbtn" id="hback">\u2190 Back</button><span class="hint">Enter or a click picks up the conversation</span>${anyDocs ? `<button class="linkbtn${histDocsOnly ? " on" : ""}" id="histDocs" title="Show only threads that have documents">${DOC_ICON} With documents</button>` : ""}</div>
    <input type="text" id="histFilter" placeholder="Filter questions and answers" autocomplete="off" value="${esc(histQuery)}" /><div id="histRows"></div></div>`;
  $("hback").onclick = () => closeHistory();
  document.getElementById("histDocs")?.addEventListener("click", () => {
    histDocsOnly = !histDocsOnly;
    histAt = 0;
    renderHistoryList();
  });
  const filter = $<HTMLInputElement>("histFilter");
  filter.oninput = () => {
    histQuery = filter.value;
    histAt = 0;
    renderHistoryRows();
  };
  filter.onkeydown = (e) => {
    const list = filterThreads(histThreads, histQuery, histDocsOnly);
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      histAt = moveHighlight(histAt, e.key, list.length);
      renderHistoryRows();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const picked = list[histAt];
      if (picked) void resumeThread(picked.id);
    }
  };
  renderHistoryRows();
  setTimeout(() => filter.focus(), 20);
}

function renderHistoryRows(): void {
  const rows = $("histRows");
  const list = filterThreads(histThreads, histQuery, histDocsOnly);
  const now = Date.now();
  histAt = list.length ? Math.min(histAt, list.length - 1) : 0;
  rows.innerHTML = list.length
    ? list
        .map((t, i) => {
          const meta = [threadLabel(t) ?? threadArea(t), `${t.turns.length} question${t.turns.length === 1 ? "" : "s"}`, relativeTime(t.updated, now)].filter(Boolean).join(" \u00b7 ");
          return `<div class="hrow${i === histAt ? " on" : ""}" data-id="${esc(t.id)}"><div class="hq">${esc(t.turns[0]?.q ?? "")}</div><div class="hmeta">${esc(meta)}</div>${t.docs?.length ? `<div class="hdoc" title="${esc(t.docs.map((d) => d.title).join(", "))}">${DOC_ICON}<span>${t.docs.length === 1 ? esc(t.docs[0]!.title) : `${t.docs.length} documents`}</span></div>` : ""}</div>`;
        })
        .join("")
    : `<div class="empty">${histQuery ? "No matches." : "No questions asked yet."}</div>`;
  rows.querySelectorAll<HTMLElement>(".hrow").forEach((el) => {
    el.onclick = () => void resumeThread(el.dataset.id!);
  });
  rows.querySelector(".hrow.on")?.scrollIntoView({ block: "nearest" });
}

/**
 * A conversation was picked in the list (a click, or Enter on the highlighted row): straight to the question box with that thread
 * resumed: its answers and components with the items in the questions, scrolled to the end, the cursor in the box. Unsent text stays in the box.
 * A question with no item in it is then about the thread's latest items, as it was before the thread was closed.
 */
async function resumeThread(id: string): Promise<void> {
  const resumed = await window.panel.historyResume(id);
  if (!resumed) return;
  memUndo = false;
  convo = resumed.turns.map((x) => heldOfThread(x, resumed.items));
  docs = resumed.docs ?? [];
  answering = false;
  streamingEl = undefined;
  askAtBottom = true;
  histFrom = undefined;
  histView = undefined;
  notice = "";
  if (view === "ask") syncBox();
  const next = askState();
  if (next) render(next);
  else renderAsk();
  root.dataset.ready = "1";
  focusBox();
}

/** A saved turn as the conversation shows it: its items (by ref) with their names. */
function heldOfThread(t: HistoryTurn, items: readonly ThreadItem[]): LiveTurn {
  const held: NonNullable<LiveTurn["held"]> = {};
  for (const h of t.items ?? []) {
    const item = items.find((i) => i.ref === h.ref);
    if (item) held[h.ref] = { name: item.name, rarity: item.rarity, at: h.at };
  }
  return { ...t, ...(Object.keys(held).length ? { held } : {}) };
}

// ---------- memory (decision 0030): what the app remembers, per section, with ages; every entry can be forgotten ----------

/** Undo of the latest answer's save or forget, from the line under it. */
async function undoMemory(): Promise<void> {
  const r = await window.panel.memoryUndo();
  memUndo = false;
  const last = convo[convo.length - 1];
  if (r.ok && last) last.memory = r.text;
  const line = thread?.querySelector(".qa:last-child .memline");
  if (line) {
    if (r.ok) line.textContent = r.text;
    else line.querySelectorAll("[data-memundo]").forEach((b) => b.remove());
  }
}

let memData: MemoryScreen | undefined;
let memTab: "character" | "companion" = "character";
/** A wipe waiting for its one confirmation, and whether the player is choosing who they are playing. */
let memConfirm: "character" | "companion" | "all" | undefined;
let memPicking = false;
let memFrom: PanelState | undefined;

async function openMemoryView(): Promise<void> {
  if (view === "memory") return;
  memFrom = view === "settings" ? returnTo : view === "history" ? histFrom : state;
  window.panel.focus();
  memData = await window.panel.memoryScreen();
  memoryWho = memData.playing?.name ?? "";
  memConfirm = undefined;
  memPicking = false;
  renderMemory("tab-" + memTab);
}

function closeMemory(): void {
  // The box shows who is played as the screen left it, not as the state the panel last opened with.
  const target = memFrom && ({ ...memFrom, memoryWho } as PanelState);
  memFrom = undefined;
  view = undefined;
  if (target) render(target);
  else window.panel.hide();
}

const memEntryHtml = (e: ViewEntry): string => {
  const tags = [e.tier === "old" ? `<span class="mtag">old</span>` : e.tier === "aging" ? `<span class="mtag soft">older</span>` : "", e.mayHaveChanged ? `<span class="mtag soft">may have changed</span>` : ""].join("");
  const supports = e.supports ? ` \u00b7 supports ${esc(e.supports.age)}${e.supports.tier === "old" ? " (old)" : ""}` : "";
  return `<div class="mrow"><div class="mmain"><span class="mlabel">${esc(e.label)}</span> <span class="msum">${esc(e.summary)}</span></div>
    <div class="mmeta">${esc(e.age)}${supports} ${tags}</div>
    <button class="linkbtn mforget" data-k="e:${esc(e.id)}" data-forget="entry" data-owner='${esc(JSON.stringify(e.owner))}' data-id="${esc(e.id)}" title="Forget this">Forget</button></div>`;
};

const memSectionHtml = (s: ViewSection): string =>
  `<div class="msec"><span>${esc(s.title)}</span><button class="linkbtn" data-k="s:${s.section}" data-forget="section" data-owner='${esc(JSON.stringify(s.entries[0]!.owner))}' data-section="${s.section}">Forget section</button></div>${s.entries.map(memEntryHtml).join("")}`;

function renderMemory(focusKey?: string): void {
  if (view === "ask") syncBox();
  histView = undefined;
  view = "memory";
  const s = memData!;
  const character = s.view.character;
  const sections = memTab === "character" ? character.sections : s.view.companion;
  setHeader("Memory", s.playing ? `${s.playing.name}${s.playing.className ? `, ${s.playing.className}` : ""}` : "Saved on this PC");
  content.className = "";
  const off = s.status !== "ok" ? `<div class="note">Memory is off: its file is from a newer version or can't be read. It is left as it is, and nothing is saved.</div>` : "";
  const known = s.known.map((n) => `<button class="linkbtn" data-k="p:${esc(n)}" data-play="${esc(n)}">${esc(n)}</button>`).join("");
  const who =
    memTab !== "character"
      ? ""
      : memPicking
        ? `<div class="mplay">Playing: ${known}<input type="text" id="mnew" maxlength="40" placeholder="Another name" autocomplete="off" data-k="pn" /><button class="linkbtn" data-k="pc" id="mcancelplay">Cancel</button></div>`
        : `<div class="mplay">Playing: <b>${esc(s.playing?.name ?? "not known yet")}</b>${s.playing && (s.playing.className || s.playing.level !== undefined) ? ` <span class="hint">${esc([s.playing.className, s.playing.level !== undefined ? `level ${s.playing.level}` : ""].filter(Boolean).join(", "))}</span>` : ""} <button class="linkbtn" data-k="pp" id="mchange">${s.playing ? "Change" : "Choose"}</button></div>`;
  const empty =
    memTab === "character"
      ? "Hover your gear, press the hotkey on each piece, and send 'this is my gear'."
      : "Say how you play, like 'I play solo self-found', and it will be remembered here.";
  const wipeOf = (kind: "character" | "companion" | "all", label: string, ask: string): string =>
    memConfirm === kind
      ? `<span class="mconfirm">${esc(ask)} <button class="btn" data-k="w:yes" id="mwipeyes">Yes, forget</button> <button class="linkbtn" data-k="w:no" id="mwipeno">Cancel</button></span>`
      : `<button class="linkbtn" data-k="w:${kind}" data-wipe="${kind}">${esc(label)}</button>`;
  const hasCharacter = !!character.name || sections.length > 0;
  content.innerHTML = `<div class="mem"><div class="hbar"><button class="linkbtn" id="mback" data-k="back">\u2190 Back</button>
    <span class="tabs" role="tablist"><button class="tab${memTab === "character" ? " on" : ""}" role="tab" data-k="tab-character" data-tab="character">Character</button><button class="tab${memTab === "companion" ? " on" : ""}" role="tab" data-k="tab-companion" data-tab="companion">Companion</button></span></div>
    ${off}${who}
    <div id="memRows">${sections.length ? sections.map(memSectionHtml).join("") : `<div class="empty">${esc(empty)}</div>`}</div>
    <div class="mwipes">${memTab === "character" ? (hasCharacter ? wipeOf("character", character.name ? `Forget ${character.name}` : "Forget this memory", `Forget everything about ${character.name ?? "this"}?`) : "") : wipeOf("companion", "Forget preferences", "Forget all preferences?")} ${wipeOf("all", "Forget everything", "Forget all memory?")}</div></div>`;
  $("mback").onclick = () => closeMemory();
  content.querySelectorAll<HTMLElement>("[data-tab]").forEach((b) => (b.onclick = () => {
    memTab = b.dataset.tab as typeof memTab;
    memConfirm = undefined;
    renderMemory(`tab-${memTab}`);
  }));
  content.querySelectorAll<HTMLElement>("[data-forget]").forEach((b) => (b.onclick = () => void forgetMemory(b)));
  content.querySelectorAll<HTMLElement>("[data-wipe]").forEach((b) => (b.onclick = () => {
    memConfirm = b.dataset.wipe as typeof memConfirm;
    renderMemory("w:yes");
  }));
  document.getElementById("mwipeno")?.addEventListener("click", () => {
    memConfirm = undefined;
    renderMemory();
  });
  document.getElementById("mwipeyes")?.addEventListener("click", () => {
    const kind = memConfirm!;
    memConfirm = undefined;
    void changeMemory(() => window.panel.memoryForget(kind === "character" ? (character.name ? { kind: "character", name: character.name } : { kind: "unassigned" }) : { kind }));
  });
  document.getElementById("mchange")?.addEventListener("click", () => {
    memPicking = true;
    renderMemory("pn");
  });
  document.getElementById("mcancelplay")?.addEventListener("click", () => {
    memPicking = false;
    renderMemory("pp");
  });
  content.querySelectorAll<HTMLElement>("[data-play]").forEach((b) => (b.onclick = () => void play(b.dataset.play!)));
  document.getElementById("mnew")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.target as HTMLInputElement).value.trim()) {
      e.preventDefault();
      void play((e.target as HTMLInputElement).value);
    }
  });
  const target = (focusKey && content.querySelector<HTMLElement>(`[data-k="${CSS.escape(focusKey)}"]`)) || content.querySelector<HTMLElement>(".mforget, .tab.on");
  setTimeout(() => target?.focus(), 20);
}

async function changeMemory(run: () => Promise<MemoryScreen>, focusKey?: string): Promise<void> {
  memData = await run();
  memoryWho = memData.playing?.name ?? "";
  renderMemory(focusKey);
}

function forgetMemory(b: HTMLElement): Promise<void> {
  const owner = JSON.parse(b.dataset.owner!) as never;
  // Focus stays near where the player was: the next entry's button, else the tab.
  const all = [...content.querySelectorAll<HTMLElement>("[data-forget]")];
  const next = all[all.indexOf(b) + 1] ?? all[all.indexOf(b) - 1];
  const nextKey = b.dataset.forget === "entry" ? next?.dataset.k : undefined;
  return changeMemory(() => window.panel.memoryForget(b.dataset.forget === "entry" ? { kind: "entry", owner, id: b.dataset.id! } : { kind: "section", owner, section: b.dataset.section as never }), nextKey);
}

function play(name: string): Promise<void> {
  memPicking = false;
  return changeMemory(() => window.panel.memoryPlay(name), "pp");
}

/** Keys of the Memory screen: Up and Down move between its controls, Left and Right between the tabs, Esc steps back. Enter works on the focused control. */
function memoryKey(e: KeyboardEvent): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (e.key === "Escape") {
    e.preventDefault();
    if (memConfirm) {
      memConfirm = undefined;
      renderMemory();
    } else if (memPicking) {
      memPicking = false;
      renderMemory("pp");
    } else closeMemory();
    return true;
  }
  if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && active?.classList.contains("tab")) {
    e.preventDefault();
    memTab = e.key === "ArrowLeft" ? "character" : "companion";
    memConfirm = undefined;
    renderMemory(`tab-${memTab}`);
    return true;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const list = [...content.querySelectorAll<HTMLElement>("button, input")].filter((el) => !(el as HTMLButtonElement).disabled);
    const at = active ? list.indexOf(active) : -1;
    const to = list[Math.max(0, Math.min(list.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
    if (to) {
      e.preventDefault();
      to.focus();
    }
    return true;
  }
  return false;
}

// ---------- wiring ----------

/** The quiet update line (#94): an update waiting with its restart button, or "Updated to X" once. */
function showUpdateBar(next: PanelState): void {
  const bar = updateBar(next.update);
  updateEl.hidden = !bar;
  if (!bar) return;
  updateEl.innerHTML = `${esc(bar.text)}${bar.restart ? ` ·<button class="linkbtn" id="restartNow">Restart now</button>` : ""}`;
  document.getElementById("restartNow")?.addEventListener("click", () => window.panel.installUpdate());
}

// Before an update restarts the app, main asks for the unsent text (items in the box are not kept). After it, the conversation and text come back once.
window.panel.onDraftRequest(() => window.panel.sendDraft(currentSegs().map((s) => ("t" in s ? s.t : "")).join("")));
void window.panel.restoredSession().then(async (saved) => {
  if (!saved) return;
  if (saved.threadId) {
    const resumed = await window.panel.historyResume(saved.threadId);
    if (resumed) convo = resumed.turns.map((x) => heldOfThread(x, resumed.items));
  }
  if (saved.text) boxSegs = normalize([{ t: saved.text }]);
});

function render(next: PanelState): void {
  state = next;
  settings = next.settings;
  memoryWho = next.memoryWho;
  aiReady = next.aiReady;
  setupNeeded = next.needsSetup;
  models = next.models;
  compat.textContent = next.compatNotice ?? "";
  compat.hidden = !next.compatNotice;
  showUpdateBar(next);
  if (next.kind === "setup" && view === "setup") return;
  // Already on the question box: leave it exactly as it is (the conversation, an answer arriving, scroll, unsent text).
  if (next.kind === "ask" && view === "ask" && !setupNeeded) {
    updatePlaceholder();
    return;
  }
  histView = undefined;
  thread = undefined;
  streamingEl = undefined;
  if (next.kind === "settings") {
    renderSettings();
    return;
  }
  if (next.kind === "report") {
    openReportView();
    return;
  }
  if (next.kind === "setup") renderSetup();
  else renderAsk();
}

function setNotice(text: string): void {
  notice = text;
  document.getElementById("notice")?.remove();
  if (text) document.querySelector(".quick")?.insertAdjacentHTML("afterend", `<div class="note" id="notice">${esc(text)}</div>`);
}

/** The hotkey opened the panel on a new thread: whatever the page held of the last one (its turns, an unsent question, a view) is let go. The saved threads are one Up away. */
function letGoOfThread(): void {
  if (view === "ask") syncBox();
  convo = [];
  docs = [];
  answering = false;
  streamingEl = undefined;
  askScroll = 0;
  askAtBottom = true;
  aboutOpen = false;
  notice = "";
  navPos = -1;
  boxSegs = [];
  boxSel = { start: 0, end: 0 };
  histView = undefined;
  histFrom = undefined;
  // Not "ask" any more, so the next state draws the box from scratch.
  if (view === "ask") {
    view = undefined;
    thread = undefined;
  }
}

window.panel.onState((s) => {
  // The panel opening on the box by the icon brings back what the player left; by the hotkey it starts a new thread (the saved ones are an Up away).
  fakeMic = !!s.fakeMic;
  keepVoice = !!s.keepVoice;
  if (s.kind === "ask" && s.fresh) {
    voice.cancel();
    letGoOfThread();
  }
  if (s.kind === "ask") {
    notice = "";
    document.getElementById("notice")?.remove();
    root.dataset.ready = "0";
    // Not typeable until main hands focus over: the box may still hold the cursor from the last time.
    const typing = document.activeElement;
    if (typing instanceof HTMLElement && typing.id === "question") typing.blur();
  }
  render(s);
});
window.panel.onItem((info, n) => {
  // An item that couldn't be read arrives with a message and nothing to add.
  if (info) addItem(info);
  else if (view === "ask") setNotice(n ?? "");
  else if (n) notice = n;
});
window.panel.onFocusInput(() => {
  root.dataset.ready = "1";
  if (view === "setup") document.getElementById("setupKey")?.focus();
  else focusBox();
});
window.panel.onReveal((origin, anchor) => {
  root.style.setProperty("--ox", `${origin.x}px`);
  root.style.setProperty("--oy", anchor === "bottom" ? `calc(100% - ${origin.y}px)` : `${origin.y}px`);
  document.body.dataset.anchor = anchor;
  root.classList.add("open");
});
window.panel.onConceal(() => {
  root.classList.remove("open");
  // A closed panel never keeps the microphone open.
  voice.cancel();
});

/** The "Source:" line under an answer. A saved answer's licence line is left out: the wiki's is shown with the answer when it is given. */
function sourcesInner(sources: { title: string; url: string }[], attribution = ""): string {
  return `Source: ${sources
    // The game data has no page to open: it shows its version as plain text.
    .map((s) => (s.url ? `<button class="linkbtn" data-url="${esc(s.url)}" title="${esc(s.url)}">${esc(s.title)}</button>` : `<span>${esc(s.title)}</span>`))
    .join(", ")}${attribution ? `<div>${esc(attribution)}</div>` : ""}`;
}

function renderSources(e: AnswerEvent): void {
  const last = convo[convo.length - 1];
  if (last && e.sources?.length) {
    last.sources = e.sources;
    last.attribution = e.attribution;
  }
  if (!streamingEl?.isConnected || !streamingEl.parentElement || !e.sources?.length) return;
  const box = document.createElement("div");
  box.className = "sources";
  box.innerHTML = sourcesInner(e.sources, e.attribution);
  box.querySelectorAll<HTMLButtonElement>("button").forEach((b) => (b.onclick = () => window.panel.openLink(b.dataset.url!)));
  streamingEl.parentElement.appendChild(box);
}

// The answer's events are kept even when the box isn't on screen (Settings or History is up): the box draws them when it returns.
/** An event of an answer to an earlier question than the one on its way: it belongs to that question's turn, and never to the current one. */
function lateAnswer(e: AnswerEvent): void {
  const turn = convo.find((t) => t.qid === e.qid);
  if (!turn) return;
  if (e.type === "final") {
    turn.a = e.text ?? "";
    if (e.components && Object.keys(e.components).length) turn.components = e.components;
    if (e.docs) docs = e.docs;
    const el = thread?.querySelector(`.qa[data-q="${e.qid}"] .a`);
    if (el) el.innerHTML = turn.a ? formatAnswer(turn.a, turn.components, true, turn) : "…";
  } else if (e.type === "sources" && e.sources?.length) {
    turn.sources = e.sources;
    turn.attribution = e.attribution;
  }
}

window.panel.onAnswer((e) => {
  if (e.qid !== undefined && e.qid !== streamQid) return lateAnswer(e);
  if (!answering) return;
  // Follow the streaming text only while the player is at the bottom of it.
  const follow = nearBottom();
  const last = convo[convo.length - 1];
  const shown = !!streamingEl?.isConnected;
  if (e.type === "start") {
    // Nothing to draw: the question already shows its items.
  } else if (e.type === "memory" && e.memory) {
    if (last) last.memory = e.memory.text;
    memUndo = e.memory.undoable;
    if (shown && streamingEl!.parentElement) {
      streamingEl!.parentElement.querySelector(".memline")?.remove();
      streamingEl!.insertAdjacentHTML("afterend", memLineHtml({ memory: e.memory.text } as LiveTurn, true));
    }
  } else if (e.type === "sources") {
    renderSources(e);
  } else if (e.type === "lookup") {
    streamingText = "";
    streamingNote = e.text ?? "";
    paintStreaming();
  } else if (e.type === "final") {
    streamingText = e.text ?? "";
    streamingComponents = e.components;
    if (e.docs) {
      docs = e.docs;
      refreshThreadBar();
    }
    streamingNote = "";
    streamingFinal = true;
    paintStreaming();
  } else if (e.type === "delta" && e.text) {
    stillWorking = false;
    streamingText += e.text;
    streamingNote = "";
    paintStreaming();
  } else if (e.type === "error") {
    answering = false;
    convo.pop();
    if (shown) {
      streamingEl!.innerHTML = `<span class="no">${esc(e.text ?? "Error")}</span>`;
      streamingEl!.parentElement?.insertAdjacentHTML("beforeend", reportLinkHtml(last?.q ?? "", e.text ?? "Error"));
    }
  } else if (e.type === "done") {
    answering = false;
    finishTurn();
    if (shown && streamingText) {
      streamingEl!.innerHTML = formatAnswer(streamingText, streamingComponents, true, last);
      // A document this answer placed is now drawn here and only here: earlier answers that held it show a line instead.
      if (last && Object.values(last.components ?? {}).some((c) => c.type === "doc")) {
        thread?.querySelectorAll<HTMLElement>(".qa .a").forEach((a, i) => {
          const t = convo[i];
          if (t && t !== last && Object.values(t.components ?? {}).some((c) => c.type === "doc")) a.innerHTML = formatAnswer(t.a, t.components, true, t);
        });
      }
    }
    else if (shown) streamingEl!.textContent = "(no answer)";
    if (shown) streamingEl!.parentElement?.insertAdjacentHTML("beforeend", reportLinkHtml(last?.q ?? ""));
  }
  if (follow && thread) thread.scrollTop = thread.scrollHeight;
  updateScrollHint();
});

// Debug log (userData/logs): clicks on controls, Esc, and any panel error.
document.addEventListener(
  "click",
  (e) => {
    const el = (e.target as HTMLElement | null)?.closest("button, a, [id]");
    if (el) window.panel.log("click", { id: el.id || undefined, text: el.textContent?.trim().slice(0, 40) });
  },
  true,
);
document.addEventListener("click", (e) => {
  const about = aboutFromClick(e.target);
  if (about) openReportView(about);
});
window.addEventListener("error", (e) => window.panel.log("error", { message: e.message, source: `${e.filename}:${e.lineno}`, stack: (e.error as Error | undefined)?.stack?.split("\n").slice(0, 6).join(" | ") }));
window.addEventListener("unhandledrejection", (e) => window.panel.log("rejection", { reason: String(e.reason) }));

document.addEventListener("keydown", (e) => {
  const recordingKey = !!document.querySelector(".key.recording");
  // With the focus nowhere (not in the box or any field), Ctrl+A, Backspace and Delete are for the question: the box takes focus and they act on it.
  const box = liveBox();
  const idle = !!box && (document.activeElement === document.body || !document.activeElement) && !recordingKey;
  if (idle && ((e.ctrlKey && e.key.toLowerCase() === "a") || e.key === "Backspace" || e.key === "Delete")) {
    e.preventDefault();
    focusBox();
    if (e.key === "Backspace" || e.key === "Delete") sanitizeSelection(box, boxSel);
    if (e.key === "Backspace") document.execCommand("delete");
    else if (e.key === "Delete") document.execCommand("forwardDelete");
    else selectAll(box);
    syncBox();
    return;
  }
  // Quick access from the keyboard, while the panel has focus (never a global hotkey).
  if (e.ctrlKey && !e.altKey && !e.metaKey && !recordingKey && view !== "setup") {
    const k = e.key.toLowerCase();
    const run = k === "m" ? () => void openMemoryView() : k === "h" ? () => void openHistoryView() : k === "," ? () => void openSettingsView() : k === "n" ? () => void newThread() : undefined;
    if (run) {
      e.preventDefault();
      run();
      return;
    }
  }
  if (view === "memory" && memoryKey(e)) return;
  if (e.key === "Escape") window.panel.log("escape", { history: !!histView });
  if (e.key === "Escape" && histView) {
    e.preventDefault();
    historyEscape();
    return;
  }
  if (e.key === "Escape" && !recordingKey) window.panel.hide();
});

// The window is as tall as the room allows and ignores the mouse outside the visible panel: a mouse move (forwarded to the page even while the window ignores
// the mouse) says whether the cursor is over the panel, and only then does the window take the mouse. A button held (a drag that selects text) keeps it.
let overPanel = false;
const setCapture = (on: boolean): void => {
  if (on === overPanel) return;
  overPanel = on;
  window.panel.capture(on);
};
document.addEventListener("mousemove", (e) => setCapture(!!(e.target as Element | null)?.closest?.("#root") || e.buttons !== 0), { passive: true });
document.documentElement.addEventListener("mouseleave", () => setCapture(false));

// Tell the main process how tall the visible panel is (it keeps its own idea of where the box is). The window never resizes for it: it is as tall as the room allows,
// and the box is sized by this page's CSS, pinned to the edge nearest the icon; past the window's height only the conversation scrolls. Batched, so streaming words don't send one each time.
let fitTimer: ReturnType<typeof setTimeout> | undefined;
let lastFit = 0;
/**
 * What the panel needs: its parts at their natural size, rounded up. The conversation always has its scrollbar's width reserved
 * (scrollbar-gutter), so its text never rewraps when a scrollbar appears: a rewrap grew the content by a line the window was never asked for
 * (a sub-pixel shortfall in a fractional layout was enough to bring a scrollbar up and keep it). The page doesn't know the height cap (main
 * does): whenever the content is taller than its box it scrolls (updateScrollHint), whoever capped the window.
 */
function measure(): void {
  const bar = content.querySelector<HTMLElement>(".askbar");
  const natural = bar ? Math.ceil(bar.getBoundingClientRect().height) + (thread?.scrollHeight ?? 0) : content.scrollHeight;
  const chrome = (header.hidden ? 0 : header.offsetHeight) + compat.offsetHeight + (updateEl.hidden ? 0 : updateEl.offsetHeight);
  const desired = Math.ceil(chrome + natural + 4);
  window.panel.resize(desired);
  updateScrollHint();
}
function fit(): void {
  if (fitTimer) return;
  fitTimer = setTimeout(
    () => {
      fitTimer = undefined;
      lastFit = performance.now();
      requestAnimationFrame(measure);
    },
    Math.max(0, 70 - (performance.now() - lastFit)),
  );
}
new MutationObserver(fit).observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
// When the window has really changed size, look again: if the content still doesn't fit, say so (main ignores a height it already holds, so this settles).
new ResizeObserver(() => {
  updateScrollHint();
  fit();
}).observe(root);
window.addEventListener("load", fit);

// The app test's way into the box: it reads and edits through the same commands the keyboard would trigger (a synthetic key event never edits).
(window as unknown as { __box: unknown }).__box = {
  segs: () => currentSegs(),
  text: () => plainText(currentSegs(), nameOf),
  sel: () => currentSel(),
  items: () => itemIds(currentSegs()).map((id) => infos.get(id)),
  select: (start: number, end = start) => {
    const el = liveBox();
    if (!el) return false;
    el.focus({ preventScroll: true });
    writeSel(el, { start, end });
    boxSel = { start, end };
    return true;
  },
  /** What select-all and typing over the text does, with the items kept: the box's items, each followed by a space, then the text. */
  fill: (text: string) => {
    const items = currentSegs().flatMap((x): Seg[] => ("item" in x ? [x, { t: " " }] : []));
    setBox([...items, ...(text ? [{ t: text }] : [])]);
    liveBox()?.dispatchEvent(new Event("input", { bubbles: true }));
  },
  /** Select everything and delete: the items go too. */
  clear: () => {
    setBox([]);
    liveBox()?.dispatchEvent(new Event("input", { bubbles: true }));
  },
  type: (text: string) => {
    const el = liveBox();
    if (!el) return false;
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    insertText(el, text);
    return true;
  },
  command: (name: "backspace" | "delete" | "undo" | "redo" | "left" | "right" | "extendLeft" | "extendRight") => {
    const el = liveBox();
    if (!el) return false;
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    const sel = window.getSelection()!;
    switch (name) {
      case "backspace": return document.execCommand("delete");
      case "delete": return document.execCommand("forwardDelete");
      case "undo": return document.execCommand("undo");
      case "redo": return document.execCommand("redo");
      case "left": return (sel.modify("move", "backward", "character"), true);
      case "right": return (sel.modify("move", "forward", "character"), true);
      case "extendLeft": return (sel.modify("extend", "backward", "character"), true);
      case "extendRight": return (sel.modify("extend", "forward", "character"), true);
    }
  },
  clickToken: (index: number) => {
    const tok = liveBox()?.querySelectorAll<HTMLElement>(".tok")[index];
    if (!tok) return false;
    tok.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    return true;
  },
  paste: (text: string) => {
    const el = liveBox();
    if (!el) return false;
    const data = new DataTransfer();
    data.setData("text/plain", text);
    data.setData("text/html", `<b>${text}</b>`);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    return true;
  },
};
