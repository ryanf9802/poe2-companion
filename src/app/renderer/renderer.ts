import type { ComponentData, CompareData, ItemCardData } from "../../engine/components";
import type { MarketCardData, MarketRow } from "../../engine/market/types";
import { splitSegments } from "../../engine/markers";
import { renderMarkdown } from "./markdown";
import { KEY_PAGES } from "../links";
import { aboutFromClick, renderReportView, reportLinkHtml, type ReportAbout } from "./report";
import {
  arrowTakenByRecall,
  filterThreads,
  freshRecall,
  latestItem,
  moveHighlight,
  recallNewer,
  recallOlder,
  relativeTime,
  threadArea,
  type HistoryTurn,
  type Thread,
} from "../history";
import type { GemPeek } from "../../engine/gem/peek";
import { looksLikeBuildStatement } from "../../engine/profile/buildHint";
import type { AnswerEvent, Chip, ModelChoice, PanelApi, PanelSettings, PanelState, Peek } from "../preload";

declare global {
  interface Window {
    panel: PanelApi;
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = $<HTMLElement>("root");
const header = $<HTMLElement>("header");
const compat = $<HTMLElement>("compat");
const content = $<HTMLElement>("content");

let state: PanelState | undefined;
let settings: PanelSettings = { hotkey: "`", showDetails: false, showCompanionIcon: true, webSearch: true, tradeLookups: false, model: "" };
let models: ModelChoice[] = [];
let build = "";
let aiReady = false;
let wikiReady = false;
let view: "ask" | "settings" | "history" | "report" | undefined;
/** The hovered item, shown as a chip in the question box. */
let chip: Chip | undefined;
/** Where the conversation was scrolled to when the box was last on screen: coming back from another view restores it. */
let askScroll = 0;
let askAtBottom = true;
let restoreUntil = 0;
let notice = "";
let thread: HTMLElement | undefined;
/** A turn of the conversation on screen. The wiki's licence line belongs to the answer while it is shown, and isn't saved. */
type LiveTurn = HistoryTurn & { attribution?: string };
/**
 * The answer on its way, kept whether or not the question box is on screen (the player may be in Settings or History while it
 * arrives): the box draws it into `streamingEl` when there is one.
 */
let answering = false;
let streamingEl: HTMLElement | undefined;
let streamingText = "";
let streamingNote = "";
let streamingFinal = false;
let streamingComponents: HistoryTurn["components"];
let returnTo: PanelState | undefined;
// Question history (see "history" section below).
let convo: LiveTurn[] = [];
let recent: string[] = [];
let recall = freshRecall();
let resumedItem: string | undefined;
let histView: "list" | undefined;
let histFrom: PanelState | undefined;
let histThreads: Thread[] = [];
let histQuery = "";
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
  const all = hidden > 0 ? `<button class="linkbtn showall" data-n="${d.mods.length}">Show all ${d.mods.length} mods</button>` : "";
  return `<div class="icard rarity-${esc(d.rarity)}${settings.showDetails ? " open" : ""}"><div class="ihead"><div class="name">${esc(d.name)}</div><div class="sub">${esc(d.sub)}</div></div>${main}${best}${mods}${all}</div>`;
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
function marketNote(r: MarketRow, baseline = "yours"): string {
  const own = r.current === undefined ? "" : r.current === 0 ? `${baseline}: none` : `${baseline}: ${r.current}`;
  if (r.basis === "item") {
    // A price check: the item's own roll, and the range or tier it came from.
    const where = r.range ? `rolled ${r.current} of ${r.range[0]}\u2013${r.range[1]}` : `rolled ${r.current}`;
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

function componentHtml(d: ComponentData): string {
  return d.type === "item" ? cardHtml(d) : d.type === "compare" ? compareHtml(d) : d.type === "market" ? marketHtml(d) : "";
}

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
function formatAnswer(text: string, components: HistoryTurn["components"], final: boolean): string {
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

const SHORTCUTS = { history: "Ctrl+H", settings: "Ctrl+,", price: "Ctrl+P", newThread: "Ctrl+N" };

function renderChip(): void {
  const slot = document.getElementById("chipSlot");
  if (!slot) return;
  const removable = !convo.length && resumedItem === undefined;
  slot.innerHTML = chip
    ? `<span class="chip rarity-${esc(chip.rarity)}" id="chip"><span class="cname" title="${esc(chip.name)}">${esc(chip.name)}</span>${removable ? `<button id="chipX" title="Remove item" aria-label="Remove item">×</button>` : `<span style="width:5px"></span>`}</span>`
    : "";
  const x = document.getElementById("chipX");
  if (x) {
    x.onclick = () => {
      window.panel.removeItem();
      chip = undefined;
      document.getElementById("peek")?.remove();
      renderChip();
      updatePlaceholder();
      document.getElementById("question")?.focus();
    };
  }
  updatePlaceholder();
  // A price check is for the item in the box, before anything has been asked about something else.
  const price = document.getElementById("qPrice");
  if (price) price.hidden = !chip;
}

function updatePlaceholder(): void {
  const input = document.getElementById("question") as HTMLInputElement | null;
  if (!input) return;
  input.placeholder = chip ? (aiReady ? "Ask, or Enter for details" : "Enter for details, or search the wiki") : aiReady ? "Ask a question" : "Search the wiki";
}

/** What is typed and not sent. It survives closing the panel and visiting other views; sending it, clearing it or a new thread ends it. */
let unsent = "";

function renderAsk(): void {
  view = "ask";
  histView = undefined;
  header.hidden = true;
  content.className = "ask";
  const keyHint = (k: string): string => `<kbd>${esc(k)}</kbd>`;
  content.innerHTML = `<div class="askbar"><div class="field"><span id="chipSlot"></span><input type="text" id="question" autocomplete="off" /></div>
    <div class="quick"><button class="qbtn" id="qHist">History${keyHint(SHORTCUTS.history)}</button><button class="qbtn" id="qSettings">Settings${keyHint(SHORTCUTS.settings)}</button><button class="qbtn" id="qNew" title="Start a fresh thread">New thread${keyHint(SHORTCUTS.newThread)}</button><button class="qbtn" id="qPrice" hidden title="Which of this item's modifiers to search for in the Market">Price check${keyHint(SHORTCUTS.price)}</button></div>
    ${!aiReady && !wikiReady ? `<div class="hint" style="margin-top:6px">AI answers are off. To ask questions in your own words, add an API key in <button class="linkbtn" id="toSettings">Settings</button>. It's optional.</div>` : ""}
    ${notice ? `<div class="note" id="notice">${esc(notice)}</div>` : ""}
    ${aiReady && !build ? `<div class="buildline hint" id="buildPrompt"><button class="linkbtn" id="addBuild">Add your build once for better answers</button></div>` : ""}
    <div id="threadbar"></div></div>
    <div class="threadwrap"><div class="answer" id="thread"></div><button id="moreHint" hidden>↓ More</button></div>`;
  $("qHist").onclick = () => void openHistoryView();
  $("qSettings").onclick = () => void openSettingsView();
  $("qNew").onclick = () => void newThread();
  $("qPrice").onclick = () => priceCheck();
  document.getElementById("toSettings")?.addEventListener("click", () => void openSettingsView());
  document.getElementById("addBuild")?.addEventListener("click", () => openBuildInput("buildPrompt", ""));
  thread = $("thread");
  const input = $<HTMLInputElement>("question");
  renderChip();
  initThreadUI(input);
  input.value = unsent;
  input.addEventListener("input", () => {
    unsent = input.value;
    window.panel.typing();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    if (input.value.trim()) submit(input.value);
    else if (chip) void showPeek();
  });
  setupScrollHint();
  // Not typeable until the main process has handed the panel focus (a few tenths of a second after the key press).
  if (root.dataset.ready !== "1") root.dataset.ready = "0";
  else input.focus();
}

/** Enter with an empty box: the item card and best upgrade, straight from the engine. No AI involved. */
async function showPeek(): Promise<void> {
  const res: Peek | null = await window.panel.peek();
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
  box.innerHTML = `${res.blocks.map(componentHtml).join("")}<div class="hint vers">Game data ${esc(res.gameVersion)}</div>`;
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

/** Replace `hostId`'s content with a tiny build input. Enter or leaving the field saves; Esc cancels. */
function openBuildInput(hostId: string, prefill: string): void {
  const host = document.getElementById(hostId);
  if (!host) return;
  host.innerHTML = `<input type="text" id="buildInput" maxlength="200" placeholder="e.g. Armour/evasion Duelist, physical melee" autocomplete="off" />`;
  const input = $<HTMLInputElement>("buildInput");
  input.value = prefill;
  let done = false;
  const finish = async (save: boolean): Promise<void> => {
    if (done) return;
    done = true;
    if (save && input.value.trim()) {
      build = (await window.panel.setBuild(input.value)).build;
      host.innerHTML = `<span class="ok">Build saved.</span>`;
    } else host.innerHTML = "";
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void finish(true);
    else if (e.key === "Escape") {
      e.stopPropagation();
      void finish(false);
    }
  });
  input.addEventListener("blur", () => void finish(true));
  input.focus();
}

/** After an answer: if the question described the player's build and none is saved, offer to save it. */
function offerBuild(question: string): void {
  if (build || !looksLikeBuildStatement(question) || !streamingEl?.parentElement) return;
  const box = document.createElement("div");
  box.className = "buildline hint";
  box.id = "buildOffer";
  box.innerHTML = `<button class="linkbtn" id="saveAsBuild">Save as my build?</button>`;
  streamingEl.parentElement.appendChild(box);
  $("saveAsBuild").onclick = () => openBuildInput("buildOffer", question);
}

/** Price check of the item in the box: the main process answers with a Market card, no model involved. */
function priceCheck(): void {
  if (!thread || !chip) return;
  document.getElementById("peek")?.remove();
  const q = `Price check: ${chip.name}`;
  noteQuestion(q);
  const block = document.createElement("div");
  block.className = "qa";
  block.innerHTML = `<div class="q">${esc(q)}</div><div class="a">\u2026</div>`;
  thread.appendChild(block);
  beginAnswer(block);
  renderChip();
  window.panel.priceCheck();
  thread.scrollTop = thread.scrollHeight;
}

/** An answer is on its way to this question's block. */
function beginAnswer(block: HTMLElement): void {
  answering = true;
  streamingEl = block.querySelector(".a") as HTMLElement;
  streamingText = "";
  streamingNote = "";
  streamingFinal = false;
  streamingComponents = undefined;
}

function submit(question: string): void {
  if (!thread) return;
  noteQuestion(question);
  document.getElementById("peek")?.remove();
  const block = document.createElement("div");
  block.className = "qa";
  block.innerHTML = `<div class="q">${esc(question)}</div><div class="a">…</div>`;
  thread.appendChild(block);
  beginAnswer(block);
  const input = document.getElementById("question") as HTMLInputElement | null;
  if (input) input.value = "";
  unsent = "";
  renderChip();
  window.panel.ask(question);
  thread.scrollTop = thread.scrollHeight;
}

// ---------- long answers: the window grows (main caps it); beyond that only the conversation scrolls ----------

const nearBottom = (): boolean => !thread || thread.scrollHeight - thread.scrollTop - thread.clientHeight < 24;

function updateScrollHint(): void {
  // Coming back from another view: the window is still being fitted, so put the conversation back where it was until it settles.
  if (thread && performance.now() < restoreUntil) thread.scrollTop = askAtBottom ? thread.scrollHeight : askScroll;
  const hint = document.getElementById("moreHint");
  if (hint && thread) hint.hidden = thread.scrollHeight - thread.clientHeight < 4 || nearBottom();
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
  histView = undefined;
  view = "settings";
  setHeader("Settings", "poe2c");
  content.className = "";
  content.innerHTML = `<div class="settings">
    <h2>Hotkey</h2>
    <div class="row"><div class="key" id="key">${esc(settings.hotkey)}</div><button class="btn" id="record">Change</button></div>
    <div class="hint">The app's only hotkey. It opens the question box, with the item you're hovering if there is one; press it again to close.
      It only works while the game or this panel is active, and the key keeps working normally in other apps.
      The game still sees it, so pick a key your game doesn't use.</div>
    <h2>Your build</h2>
    <input type="text" id="buildField" maxlength="200" placeholder="e.g. Armour/evasion Duelist, physical melee" autocomplete="off" title="${esc(build)}" value="${esc(build)}" />
    <div class="hint" style="margin-top:4px">Sent with every question so answers fit you.</div>
    <h2>Display</h2>
    <label class="check"><input type="checkbox" id="details" ${settings.showDetails ? "checked" : ""}/> Show every mod on item cards without clicking</label>
    <label class="check"><input type="checkbox" id="companionIcon" ${settings.showCompanionIcon ? "checked" : ""}/> Show companion icon over the game</label>
    <h2>AI answers (optional)</h2>
    ${models.length ? `<div class="row"><select id="model" title="The model that answers questions">${models.map((m) => `<option value="${esc(m.id)}"${m.id === settings.model ? " selected" : ""}>${esc(m.label)}</option>`).join("")}</select></div>` : ""}
    <label class="check" title="Lets the model look up what people are playing. Searches are billed to your API key."><input type="checkbox" id="webSearch" ${settings.webSearch ? "checked" : ""}/> Search the web for meta questions</label>
    ${aiReady
      ? `<div class="row"><span class="ok">On</span><button class="btn" id="removeKey">Remove key</button></div>`
      : `<div class="hint" style="margin-bottom:6px">Item cards, the best upgrade and price checks work without a key. To ask questions in your own words, paste ${modelProvider() === "openai" ? "an OpenAI" : "an Anthropic"} API key.
           <button class="linkbtn" id="getKey" style="text-decoration:underline">Get a key</button> from your account there; the account needs some credit, and an answer costs about a cent or less. The key is checked, then stored encrypted on this PC.</div>
         <div class="row"><input type="password" id="apiKey" placeholder="${modelProvider() === "openai" ? "sk-…" : "sk-ant-…"}" /><button class="btn" id="saveKey">Save</button></div>`}
    <div class="hint" id="costLine" style="margin-top:6px"></div>
    <details class="experimental"${settings.tradeLookups ? " open" : ""}>
      <summary>Experimental</summary>
      <label class="check"><input type="checkbox" id="tradeLookups" ${settings.tradeLookups ? "checked" : ""}/> Estimate gear prices from the trade site</label>
      <div class="hint warn">Uses trade site endpoints GGG doesn't document, which their terms of use don't allow. Use at your own risk.
        When you price check an item, the app sends the search filters for that item (its category and a few modifier values) and nothing about your account.
        It isn't affiliated with or endorsed by Grinding Gear Games.</div>
    </details>
    <div class="hint" id="msg" style="margin-top:10px">${esc(message)}</div>
    <div style="margin-top:12px"><button class="linkbtn" id="back">← Back</button> <button class="linkbtn" id="toReport" style="margin-left:12px">Report a problem</button></div>
  </div>`;
  $("toReport").onclick = () => openReportView();

  void window.panel.costSummary().then((line) => {
    const el = document.getElementById("costLine");
    if (el) el.textContent = line;
  });
  document.getElementById("model")?.addEventListener("change", async (e) => {
    const res = await window.panel.saveSettings({ model: (e.target as HTMLSelectElement).value });
    settings = res.settings;
    aiReady = res.aiReady;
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
  const buildField = $<HTMLInputElement>("buildField");
  const saveBuildField = async (): Promise<void> => {
    if (buildField.value.trim() === build) return;
    build = (await window.panel.setBuild(buildField.value)).build;
    buildField.title = build;
  };
  buildField.addEventListener("blur", () => void saveBuildField());
  buildField.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      void saveBuildField();
      buildField.blur();
    }
  });
  $<HTMLInputElement>("details").onchange = async (e) => {
    const res = await window.panel.saveSettings({ showDetails: (e.target as HTMLInputElement).checked });
    settings = res.settings;
  };
  $<HTMLInputElement>("companionIcon").onchange = async (e) => {
    settings = (await window.panel.saveSettings({ showCompanionIcon: (e.target as HTMLInputElement).checked })).settings;
  };
  $<HTMLInputElement>("webSearch").onchange = async (e) => {
    settings = (await window.panel.saveSettings({ webSearch: (e.target as HTMLInputElement).checked })).settings;
  };
  $<HTMLInputElement>("tradeLookups").onchange = async (e) => {
    settings = (await window.panel.saveSettings({ tradeLookups: (e.target as HTMLInputElement).checked })).settings;
  };
  document.getElementById("getKey")?.addEventListener("click", () => window.panel.openLink(KEY_PAGES[modelProvider()]));
  document.getElementById("saveKey")?.addEventListener("click", async () => {
    const value = ($("apiKey") as HTMLInputElement).value.trim();
    if (!value) return;
    $("msg").textContent = "Checking key…";
    const res = await window.panel.setKey(value, modelProvider());
    if (res.ok) aiReady = true;
    renderSettings(res.ok ? "AI answers are on." : `That key didn't work: ${res.message ?? "unknown error"}`);
  });
  document.getElementById("removeKey")?.addEventListener("click", async () => {
    await window.panel.clearKey(modelProvider());
    aiReady = false;
    renderSettings("Key removed.");
  });
  $("back").onclick = () => (returnTo ? render(returnTo) : window.panel.hide());
}

// ---------- history: arrow-key recall, thread display, history view ----------

/** Under a question that was about another item than the one before it. */
const itemLabelHtml = (item: string | undefined): string => (item ? `<div class="qitem">About ${esc(item)}</div>` : "");

function turnHtml(t: LiveTurn, collapsed: boolean): string {
  const sources = t.sources?.length ? `<div class="sources">${sourcesInner(t.sources, t.attribution)}</div>` : "";
  return `<div class="qa${collapsed ? " collapsed" : ""}"><div class="q">${esc(t.q)}</div>${itemLabelHtml(t.item)}<div class="a">${t.a ? formatAnswer(t.a, t.components, true) : "\u2026"}</div>${sources}${t.a ? reportLinkHtml(t.q) : ""}</div>`;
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
        : "\u2026";
}

/** Wire up the question box: Up/Down recall, the current thread's earlier turns, and the "New" control. */
function initThreadUI(input: HTMLInputElement): void {
  if (!thread) return;
  recall = freshRecall();
  void window.panel.historyRecall().then((list) => {
    recent = list;
  });
  input.addEventListener("input", () => (recall = freshRecall()));
  input.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    if (!arrowTakenByRecall(e.key, input.value, input.selectionStart ?? 0, input.selectionEnd ?? 0)) return;
    e.preventDefault();
    const res = e.key === "ArrowUp" ? recallOlder(recall, recent, input.value) : recallNewer(recall, recent);
    recall = res.recall;
    if (res.value !== undefined) {
      input.value = res.value;
      input.setSelectionRange(res.value.length, res.value.length);
    }
  });

  const bar = document.getElementById("threadbar");
  if (bar) bar.className = "threadbar";
  thread.innerHTML = convo.map((t, i) => turnHtml(t, i < convo.length - 1)).join("");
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
    const qa = (e.target as HTMLElement).closest(".qa");
    if (qa && qa !== thread?.lastElementChild && (e.target as HTMLElement).closest(".q")) qa.classList.toggle("collapsed");
  };
  refreshThreadBar();
}

function refreshThreadBar(): void {
  const bar = document.getElementById("threadbar");
  if (!bar) return;
  bar.innerHTML = convo.length
    ? `<span>Thread \u00b7 ${convo.length} question${convo.length === 1 ? "" : "s"}</span><button class="linkbtn" id="newThread" title="Start a fresh thread (${SHORTCUTS.newThread})">New</button>`
    : "";
  renderChip();
  document.getElementById("newThread")?.addEventListener("click", () => void newThread());
}

/**
 * Ctrl+N and "New", from any view: the conversation, unsent text and any answer on its way are let go (an answer on its way is still saved
 * to its own thread's history). The item copied while the panel was opened stays attached; an older one doesn't. The cursor goes to the box.
 */
async function newThread(): Promise<void> {
  convo = [];
  resumedItem = undefined;
  answering = false;
  streamingEl = undefined;
  unsent = "";
  askScroll = 0;
  askAtBottom = true;
  recall = freshRecall();
  chip = await window.panel.newThread();
  notice = "";
  if (view !== "ask") {
    thread = undefined;
    renderAsk();
  } else {
    const input = document.getElementById("question") as HTMLInputElement | null;
    if (input) input.value = "";
    if (thread) thread.innerHTML = "";
    document.getElementById("notice")?.remove();
    refreshThreadBar();
  }
  document.getElementById("question")?.focus();
}

function noteQuestion(question: string): void {
  thread?.querySelectorAll(".qa").forEach((el) => el.classList.add("collapsed"));
  convo.push({ q: question, a: "", at: Date.now() });
  recent = [question, ...recent.filter((q) => q !== question)];
  recall = freshRecall();
  refreshThreadBar();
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
  histView = "list";
  view = "history";
  setHeader("History", `${histThreads.length} saved thread${histThreads.length === 1 ? "" : "s"}`);
  content.className = "";
  content.innerHTML = `<div class="hist"><div class="hbar"><button class="linkbtn" id="hback">\u2190 Back</button><span class="hint">Enter or a click picks up the conversation</span></div>
    <input type="text" id="histFilter" placeholder="Filter questions and answers" autocomplete="off" value="${esc(histQuery)}" /><div id="histRows"></div></div>`;
  $("hback").onclick = () => closeHistory();
  const filter = $<HTMLInputElement>("histFilter");
  filter.oninput = () => {
    histQuery = filter.value;
    histAt = 0;
    renderHistoryRows();
  };
  filter.onkeydown = (e) => {
    const list = filterThreads(histThreads, histQuery);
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
  const list = filterThreads(histThreads, histQuery);
  const now = Date.now();
  histAt = list.length ? Math.min(histAt, list.length - 1) : 0;
  rows.innerHTML = list.length
    ? list
        .map((t, i) => {
          const meta = [t.item ?? threadArea(t), `${t.turns.length} question${t.turns.length === 1 ? "" : "s"}`, relativeTime(t.updated, now)].filter(Boolean).join(" \u00b7 ");
          return `<div class="hrow${i === histAt ? " on" : ""}" data-id="${esc(t.id)}"><div class="hq">${esc(t.turns[0]?.q ?? "")}</div><div class="hmeta">${esc(meta)}</div></div>`;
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
 * resumed: its item, its answers and components, scrolled to the end, the cursor in the box. Unsent text stays in the box.
 */
async function resumeThread(id: string): Promise<void> {
  const resumed = await window.panel.historyResume(id);
  if (!resumed) return;
  convo = resumed.turns.map((x) => ({ ...x }));
  answering = false;
  streamingEl = undefined;
  askAtBottom = true;
  recall = freshRecall();
  resumedItem = latestItem(resumed).item ?? "Conversation";
  histFrom = undefined;
  histView = undefined;
  chip = { name: resumedItem, rarity: "" };
  notice = "";
  const next = askState();
  if (next) render(next);
  else renderAsk();
  root.dataset.ready = "1";
  document.getElementById("question")?.focus();
}

// ---------- wiring ----------

function render(next: PanelState): void {
  state = next;
  settings = next.settings;
  build = next.build;
  aiReady = next.aiReady;
  models = next.models;
  wikiReady = next.wikiReady;
  compat.textContent = next.compatNotice ?? "";
  compat.hidden = !next.compatNotice;
  // Already on the question box: leave it exactly as it is (the conversation, an answer arriving, scroll, unsent text).
  if (next.kind === "ask" && view === "ask") {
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
  renderAsk();
}

function setNotice(text: string): void {
  notice = text;
  document.getElementById("notice")?.remove();
  if (text) document.querySelector(".quick")?.insertAdjacentHTML("afterend", `<div class="note" id="notice">${esc(text)}</div>`);
}

window.panel.onState((s) => {
  // The panel opening on the box brings back what the player left (the conversation, its item, unsent text); only Ctrl+N or a restart empties it.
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
window.panel.onChip((c, n) => {
  // An item that couldn't be read arrives without a chip: the one attached stays.
  if (c) {
    chip = c;
    document.getElementById("peek")?.remove();
  }
  if (view === "ask") {
    renderChip();
    setNotice(n ?? "");
  } else notice = n ?? "";
});
window.panel.onFocusInput(() => {
  root.dataset.ready = "1";
  document.getElementById("question")?.focus();
});
window.panel.onReveal((origin, anchor) => {
  root.style.setProperty("--ox", `${origin.x}px`);
  root.style.setProperty("--oy", anchor === "bottom" ? `calc(100% - ${origin.y}px)` : `${origin.y}px`);
  document.body.dataset.anchor = anchor;
  root.classList.add("open");
});
window.panel.onConceal(() => root.classList.remove("open"));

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
window.panel.onAnswer((e) => {
  if (!answering) return;
  // Follow the streaming text only while the player is at the bottom of it.
  const follow = nearBottom();
  const last = convo[convo.length - 1];
  const shown = !!streamingEl?.isConnected;
  if (e.type === "start") {
    if (last && e.item) {
      last.item = e.item;
      streamingEl?.parentElement?.querySelector(".q")?.insertAdjacentHTML("afterend", itemLabelHtml(e.item));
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
    streamingNote = "";
    streamingFinal = true;
    paintStreaming();
  } else if (e.type === "delta" && e.text) {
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
    if (shown && streamingText) streamingEl!.innerHTML = formatAnswer(streamingText, streamingComponents, true);
    else if (shown) streamingEl!.textContent = "(no answer)";
    if (shown) streamingEl!.parentElement?.insertAdjacentHTML("beforeend", reportLinkHtml(last?.q ?? ""));
    if (shown) offerBuild(last?.q ?? "");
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
  // Quick access from the keyboard, while the panel has focus (never a global hotkey).
  if (e.ctrlKey && !e.altKey && !e.metaKey && !recordingKey) {
    const k = e.key.toLowerCase();
    const run = k === "h" ? () => void openHistoryView() : k === "," ? () => void openSettingsView() : k === "n" ? () => void newThread() : k === "p" && view === "ask" && chip ? () => priceCheck() : undefined;
    if (run) {
      e.preventDefault();
      run();
      return;
    }
  }
  if (e.key === "Escape") window.panel.log("escape", { history: !!histView });
  if (e.key === "Escape" && histView) {
    e.preventDefault();
    historyEscape();
    return;
  }
  if (e.key === "Escape" && !recordingKey) window.panel.hide();
});

// Keep the window as tall as its content, so empty space never blocks clicks on the game. Main caps the height
// (about 80% of the screen); past that only the conversation scrolls. Batched, so streaming words don't resize it each time.
let fitTimer: ReturnType<typeof setTimeout> | undefined;
let lastFit = 0;
function measure(): void {
  const bar = content.querySelector<HTMLElement>(".askbar");
  const natural = bar ? bar.offsetHeight + (thread?.scrollHeight ?? 0) : content.scrollHeight;
  const desired = (header.hidden ? 0 : header.offsetHeight) + compat.offsetHeight + natural + 4;
  window.panel.resize(Math.ceil(desired));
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
new ResizeObserver(updateScrollHint).observe(root);
window.addEventListener("load", fit);
