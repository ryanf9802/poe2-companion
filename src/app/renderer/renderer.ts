import type { ComponentData, CompareData, ItemCardData } from "../../engine/components";
import type { MarketCardData, MarketRow } from "../../engine/market/types";
import { splitSegments } from "../../engine/markers";
import { renderMarkdown } from "./markdown";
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
import { filterSupports } from "../../engine/gem/supports";
import { sameHotkey } from "../hotkeyMatch";
import type { GemPeek } from "../../engine/profile/skills";
import type { ProfilePanelInfo, RecordingInfo } from "../profile";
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
let gear: PanelState["gear"] = { saved: 0, slots: 0, skills: 0 };
let aiReady = false;
let wikiReady = false;
let view: "ask" | "settings" | "recording" | "history" | undefined;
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
 * The answer on its way, kept whether or not the question box is on screen (the player may be in Settings, History or Gear while it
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

/** What the row says about the player's own item, and where the minimum came from. */
function marketNote(r: MarketRow): string {
  const own = r.current === undefined ? "" : r.current === 0 ? `${r.currentSlot ?? "yours"}: none` : `${r.currentSlot ?? "yours"}: ${r.current}`;
  if (r.basis === "item") {
    // A price check: the item's own roll, and the range or tier it came from.
    const where = r.range ? `rolled ${r.current} of ${r.range[0]}\u2013${r.range[1]}` : `rolled ${r.current}`;
    return [where, r.tierCount ? `T${r.tier} of ${r.tierCount}` : ""].filter(Boolean).join(" \u00b7 ");
  }
  const why = r.basis === "capped" ? "yours is at the top for your level" : r.basis === "yours" ? "one above yours" : `T${r.tier} of ${r.tierCount}, up to ${r.top}`;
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
        `${r.need === "nice" && d.rows[i - 1]?.need === "must" ? `<div class="mkt-more">Too many results? Add:</div>` : ""}<div class="mkt-row ${r.need}"><button class="mcopy" data-copy="${esc(r.text)}" title="Copy, then paste into the Market's stat search">Copy</button><span class="stat">${esc(r.text)}</span><span class="min">${r.negative ? "\u2264" : "\u2265"} ${r.min}<small>${esc(marketNote(r))}</small></span></div>`,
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

// ---------- equipped gear (profile) ----------

/** One compact line: what you wear in the matching slot(s), and a "Wearing this" action. */
function renderWear(info: ProfilePanelInfo | undefined, message = ""): void {
  const box = document.getElementById("wear");
  if (!box) return;
  const recordLink = `<button class="linkbtn" id="recordGear" title="Hover each piece and press ${esc(settings.hotkey)}">Record gear</button>`;
  const wireRecord = (): void => {
    document.getElementById("recordGear")?.addEventListener("click", () => window.panel.openGear());
  };
  if (!info || !info.choices.length) {
    box.innerHTML = info ? `<div>${recordLink}</div>` : "";
    wireRecord();
    return;
  }
  const lines = info.equipped.map((e) => {
    const age = `synced ${esc(e.ageText)}${e.stale ? ` · <span class="no">may be outdated</span>` : ""}`;
    return e.sameAsThis ? `<div class="hint">Wearing this (${esc(e.label)}) · ${age}</div>` : `<div class="hint">Worn, ${esc(e.label)}: ${age}</div>`;
  });
  const worn = info.equipped.some((e) => e.sameAsThis);
  const buttons = worn
    ? ""
    : `<span class="hint">Wearing this?</span> ${info.choices
        .map((c) => `<button class="linkbtn wearbtn" data-slot="${c.slot}">${info.choices.length > 1 ? esc(c.label) : "Yes, save"}</button>`)
        .join(" · ")}`;
  box.innerHTML = `${lines.join("")}<div>${buttons}${buttons ? " · " : ""}${recordLink}${message ? ` <span class="no">${esc(message)}</span>` : ""}</div>`;
  wireRecord();
  box.querySelectorAll<HTMLButtonElement>(".wearbtn").forEach(
    (b) =>
      (b.onclick = async () => {
        const res = await window.panel.wear(b.dataset.slot!);
        renderWear(res.profile, res.ok ? "" : (res.message ?? "Couldn't save."));
      }),
  );
}

// ---------- the question box ----------

const SHORTCUTS = { history: "Ctrl+H", gear: "Ctrl+G", settings: "Ctrl+,", price: "Ctrl+P", newThread: "Ctrl+N" };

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
    <div class="quick"><button class="qbtn" id="qHist">History${keyHint(SHORTCUTS.history)}</button><button class="qbtn" id="qGear">Gear and gems${keyHint(SHORTCUTS.gear)}</button><button class="qbtn" id="qSettings">Settings${keyHint(SHORTCUTS.settings)}</button><button class="qbtn" id="qNew" title="Start a fresh thread">New thread${keyHint(SHORTCUTS.newThread)}</button><button class="qbtn" id="qPrice" hidden title="Which of this item's modifiers to search for in the Market">Price check${keyHint(SHORTCUTS.price)}</button></div>
    ${!aiReady && !wikiReady ? `<div class="hint" style="margin-top:6px">AI answers are off. Add an API key in <button class="linkbtn" id="toSettings">Settings</button>.</div>` : ""}
    ${notice ? `<div class="note" id="notice">${esc(notice)}</div>` : ""}
    ${aiReady && !build ? `<div class="buildline hint" id="buildPrompt"><button class="linkbtn" id="addBuild">Add your build once for better answers</button></div>` : ""}
    <div id="threadbar"></div></div>
    <div class="threadwrap"><div class="answer" id="thread"></div><button id="moreHint" hidden>↓ More</button></div>`;
  $("qHist").onclick = () => void openHistoryView();
  $("qGear").onclick = () => window.panel.openGear();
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

/** Enter with an empty box: the item card, best upgrade and comparisons, straight from the engine. No AI involved. */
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
    wireGemCard(box, res.gem);
    thread.scrollTop = 0;
    return;
  }
  box.innerHTML = `${res.blocks.map(componentHtml).join("")}<div id="wear" class="wear"></div><div class="hint vers">Game data ${esc(res.gameVersion)}</div>`;
  thread.appendChild(box);
  renderWear(res.profile);
  thread.scrollTop = 0;
}

// ---------- the gem card (Enter on an empty box with a gem as the chip) ----------

function gemCardHtml(g: GemPeek, message = ""): string {
  const stats = [
    g.level ? `<span><b>${esc(g.level)}</b> level</span>` : "",
    g.quality !== undefined ? `<span><b>${g.quality > 0 ? "+" : ""}${g.quality}%</b> quality</span>` : "",
    g.cost ? `<span><b>${esc(g.cost)}</b> cost</span>` : "",
    g.reservation ? `<span><b>${esc(g.reservation)}</b> reserved</span>` : "",
    g.sockets !== undefined ? `<span><b>${g.sockets}</b> support socket${g.sockets === 1 ? "" : "s"}</span>` : "",
  ].join("");
  const needs = [g.requires, g.weapons.join(", ")].filter(Boolean).join(" \u00b7 ");
  const kind = g.kind === "support" ? "Support gem" : g.kind === "skill" ? "Skill gem" : "Gem";
  const owned = g.owned
    ? `<div class="hint">One of your skills \u00b7 saved ${esc(g.owned.age)}${g.owned.stale ? ` \u00b7 <span class="no">may be outdated</span>` : ""}<br>Supports: ${g.owned.supports.length ? esc(g.owned.supports.join(", ")) : "none recorded"}${g.sockets ? ` \u00b7 ${g.owned.free} free socket${g.owned.free === 1 ? "" : "s"}` : ""}</div>`
    : "";
  let actions = "";
  if (g.kind === "skill") actions = `<button class="btn" id="addGem">${g.owned ? "Update saved skill" : "Add to my skills"}</button>`;
  else if (g.kind === "support")
    actions = g.targets.length
      ? `<span class="hint">Add to:</span>${g.targets.map((t) => `<button class="btn addTo" data-skill="${esc(t.name)}"${t.has ? " disabled" : ""}>${esc(t.name)}${t.has ? " (has it)" : ""}</button>`).join("")}`
      : `<span class="hint">Save a skill first (Gear and gems, then Record).</span>`;
  return `<div class="icard gemcard rarity-Gem open"><div class="ihead"><div class="name">${esc(g.name)}</div><div class="sub">${kind}${g.tags.length ? ` \u00b7 ${esc(g.tags.join(", "))}` : ""}</div></div>
    ${stats ? `<div class="summary">${stats}</div>` : ""}${needs ? `<div class="hint">Requires ${esc(needs)}</div>` : ""}${owned}
    <div class="gemacts">${actions}</div><div class="hint" id="gemMsg">${message ? `<span class="no">${esc(message)}</span>` : ""}</div></div>`;
}

function wireGemCard(box: HTMLElement, g: GemPeek): void {
  const run = async (skill?: string): Promise<void> => {
    const res = await window.panel.addGem(skill);
    const next = res.peek ?? g;
    box.innerHTML = gemCardHtml(next, res.ok ? "" : (res.message ?? "Couldn't save."));
    if (res.ok) document.getElementById("gemMsg")!.innerHTML = `<span class="ok">Saved.</span>`;
    wireGemCard(box, next);
  };
  document.getElementById("addGem")?.addEventListener("click", () => void run());
  box.querySelectorAll<HTMLButtonElement>(".addTo").forEach((b) => (b.onclick = () => void run(b.dataset.skill)));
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

/** The question box state, for coming back from a view that was reached from the gear screen (its session ends on the way). */
function askState(): PanelState | undefined {
  return state ? ({ ...state, kind: "ask" } as PanelState) : undefined;
}

/** Leaving the gear screen for another view ends its recording session first: presses still being read are saved, nothing is shown. */
async function leaveGearScreen(): Promise<void> {
  if (view === "recording") await window.panel.leaveGear();
}

async function openSettingsView(): Promise<void> {
  if (view === "settings") return;
  const from = view === "history" ? histFrom : view === "recording" ? askState() : state;
  await leaveGearScreen();
  returnTo = from;
  window.panel.focus();
  renderSettings();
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
    <h2>Gear and gems</h2>
    <div class="row"><button class="btn" id="openGear">Gear and gems</button><span class="hint">${gear.saved || gear.skills ? `${gear.saved} of ${gear.slots} slots, ${gear.skills} skill${gear.skills === 1 ? "" : "s"} saved` : "Nothing saved yet"}${gear.who ? ` · ${esc(gear.who)}` : ""}</span></div>
    <div class="hint">What you're wearing and the skills with their supports, so answers fit them.</div>
    <h2>Display</h2>
    <label class="check"><input type="checkbox" id="details" ${settings.showDetails ? "checked" : ""}/> Show every mod on item cards without clicking</label>
    <label class="check"><input type="checkbox" id="companionIcon" ${settings.showCompanionIcon ? "checked" : ""}/> Show companion icon over the game</label>
    <h2>AI answers (optional)</h2>
    ${models.length ? `<div class="row"><select id="model" title="The model that answers questions">${models.map((m) => `<option value="${esc(m.id)}"${m.id === settings.model ? " selected" : ""}>${esc(m.label)}</option>`).join("")}</select></div>` : ""}
    <label class="check" title="Lets the model look up what people are playing. Searches are billed to your API key."><input type="checkbox" id="webSearch" ${settings.webSearch ? "checked" : ""}/> Search the web for meta questions</label>
    ${aiReady
      ? `<div class="row"><span class="ok">On</span><button class="btn" id="removeKey">Remove key</button></div>`
      : `<div class="hint" style="margin-bottom:6px">Paste ${modelProvider() === "openai" ? "an OpenAI" : "an Anthropic"} API key to ask questions about items and the game. It's checked, then stored encrypted on this PC.</div>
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
    <div style="margin-top:12px"><button class="linkbtn" id="back">← Back</button></div>
  </div>`;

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
  $("openGear").onclick = () => window.panel.openGear();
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

// ---------- gear and gems (and recording them) ----------

let knownSupports: string[] | undefined;

function skillHtml(s: RecordingInfo["skills"][number], editable: boolean): string {
  const sups = s.supports
    .map((x, i) => `<span class="sup">${i ? "\u00b7 " : ""}${esc(x)}${editable ? `<button class="x rmsup" data-skill="${esc(s.name)}" data-sup="${esc(x)}" title="Remove ${esc(x)}" aria-label="Remove ${esc(x)}"></button>` : ""}</span>`)
    .join(" ");
  const over = s.sockets > 0 && s.supports.length > s.sockets;
  const meta = `${s.level === undefined && !s.sockets ? "no gem" : `Lv ${s.level ?? "?"}`}${s.sockets ? ` \u00b7 <span${over ? ` class="over"` : ""}>${s.supports.length}/${s.sockets}</span>` : ""}`;
  const act = editable
    ? `<span class="act"><button class="linkbtn addsup" data-skill="${esc(s.name)}" title="Add a support to ${esc(s.name)}">+ support</button><button class="x rmskill" data-skill="${esc(s.name)}" title="Remove ${esc(s.name)}" aria-label="Remove ${esc(s.name)}"></button></span>`
    : "";
  return `<div class="skill ${s.state}${s.target ? " target" : ""}${s.stale ? " stale" : ""}" data-skill="${esc(s.name)}" title="Saved ${esc(s.age)}">${act}<span class="sname">${esc(s.name)}</span> <span class="smeta">${meta}</span>${sups ? ` <span class="sups">${sups}</span>` : ""}</div>`;
}

/**
 * The gear screen. While it shows, the app is recording (decision 0009): the hotkey over a piece saves it. A session that saved
 * something ends with this same screen as a short summary (`info.active` false), with no controls.
 */
function renderRecording(info: RecordingInfo): void {
  view = "recording";
  // A "+ support" box that is open, with what was typed in it, survives the screen being redrawn (a press finished being read).
  const open = document.getElementById("pickInput") as HTMLInputElement | null;
  const keep = open && pickerSkill ? { skill: pickerSkill, value: open.value, focus: document.activeElement === open } : undefined;
  const key = `<kbd>${esc(settings.hotkey)}</kbd>`;
  const saved = info.rows.filter((r) => r.name).length;
  const fresh = info.rows.filter((r) => r.state === "new").length + info.skills.filter((s) => s.state === "new").length;
  const skillsLabel = `${info.skills.length} skill${info.skills.length === 1 ? "" : "s"}`;
  setHeader(
    info.active ? "Gear and gems" : (info.summary ?? "Gear and gems"),
    info.active && fresh ? `${fresh} saved this time` : (info.who ?? `${saved} of ${info.rows.length} slots saved${info.skills.length ? ` \u00b7 ${skillsLabel}` : ""}`),
  );
  const rows = info.rows
    .map((r) => `<div class="slot ${r.state}"><span>${esc(r.label)}</span><b>${r.state === "new" ? "\u2713 " : ""}${r.name ? esc(r.name) : r.state === "unused" ? "two-hander" : "\u2013"}</b></div>`)
    .join("");
  const top = info.active
    ? `<div class="rechint">Hover each piece and press ${key}. A skill first, then its supports.${info.target ? ` Supports go to <b>${esc(info.target)}</b>.` : ""}</div>`
    : "";
  const skills =
    info.skills.length || info.active
      ? `<div class="skhead">Skills</div>${info.skills.length ? info.skills.map((s) => skillHtml(s, info.active)).join("") : `<div class="hint">None yet. Press on a skill gem first.</div>`}`
      : "";
  const note = info.reading
    ? `<div class="hint">Reading the support\u2026 you can go on to the next one.</div>`
    : info.message
    ? `<div class="no">${esc(info.message)}</div>`
    : info.active && info.lastSaved
      ? `<div class="yes">Saved ${esc(info.lastSaved.name)} as ${esc(info.lastSaved.label)}</div>`
      : "";
  const warn = info.note ? `<div class="hint">${esc(info.note)}</div>` : "";
  const choose = info.choose?.length ? `<div class="choose">${info.choose.map((n) => `<button class="btn pick" data-name="${esc(n)}">${esc(n)}</button>`).join("")}</div>` : "";
  const whose = info.whose
    ? `<div class="yes">Read ${esc(info.whose.supports.join(", "))}</div><div class="hint">Which skill ${info.whose.supports.length > 1 ? "are they" : "is it"} in?</div><div class="choose">${info.whose.skills.map((n) => `<button class="btn pickskill" data-name="${esc(n)}">${esc(n)}</button>`).join("")}</div>`
    : "";
  const granted = info.granted?.length && info.active ? `<div class="choose"><span class="hint">Skills without a gem:</span>${info.granted.map((n) => `<button class="btn grant" data-name="${esc(n)}">+ ${esc(n)}</button>`).join("")}</div>` : "";
  const actions = info.active
    ? `${info.canUndo ? `<button class="btn" id="undoRec">Undo last</button>` : ""}${info.who ? `<button class="linkbtn" id="notMe" title="Use this if the app picked up someone else's character">Not your character?</button>` : ""}`
    : "";
  content.className = "";
  content.innerHTML = `${top}<div class="slots">${rows}</div>${skills}${note}${warn}${choose}${whose}${granted}${actions ? `<div class="gearactions">${actions}</div>` : ""}`;
  const on = (id: string, run: () => void): void => document.getElementById(id)?.addEventListener("click", run);
  on("notMe", () => window.panel.notMe());
  on("undoRec", () => void window.panel.recordUndo().then(renderRecording));
  content.querySelectorAll<HTMLButtonElement>(".pick").forEach((b) => (b.onclick = () => void window.panel.recordPick(b.dataset.name!).then(renderRecording)));
  content.querySelectorAll<HTMLButtonElement>(".grant").forEach((b) => (b.onclick = () => void window.panel.recordGranted(b.dataset.name!).then(renderRecording)));
  content.querySelectorAll<HTMLButtonElement>(".pickskill").forEach((b) => (b.onclick = () => void window.panel.recordPickSkill(b.dataset.name!).then(renderRecording)));
  content.querySelectorAll<HTMLButtonElement>(".rmsup").forEach((b) => (b.onclick = () => void window.panel.removeSupport(b.dataset.skill!, b.dataset.sup!).then(renderRecording)));
  content.querySelectorAll<HTMLButtonElement>(".addsup").forEach((b) => (b.onclick = () => void openSupportPicker(b.dataset.skill!)));
  content.querySelectorAll<HTMLButtonElement>(".rmskill").forEach((b) => {
    // Two clicks: the first asks, so a slip doesn't lose a skill and its supports.
    let timer: ReturnType<typeof setTimeout> | undefined;
    b.onclick = () => {
      if (b.dataset.sure) {
        void window.panel.removeSkill(b.dataset.skill!).then(renderRecording);
        return;
      }
      b.dataset.sure = "1";
      b.textContent = "Remove?";
      b.style.opacity = "1";
      b.style.color = "var(--bad)";
      timer = setTimeout(() => {
        delete b.dataset.sure;
        b.textContent = "";
        b.style.opacity = "";
        b.style.color = "";
      }, 3000);
      void timer;
    };
  });
  if (keep && info.active) mountPicker(keep.skill, keep.value, keep.focus);
}

/** The skill the open "+ support" box is for. */
let pickerSkill: string | undefined;

/** "+ support" on a skill: a small list of every known support, filtered as you type. Arrows and Enter work. */
async function openSupportPicker(skill: string): Promise<void> {
  window.panel.focus();
  knownSupports ??= await window.panel.supportNames();
  mountPicker(skill, "", true);
}

function mountPicker(skill: string, value: string, focus: boolean): void {
  document.getElementById("picker")?.remove();
  const row = [...content.querySelectorAll<HTMLElement>(".skill")].find((el) => el.dataset.skill === skill);
  if (!row || !knownSupports) {
    pickerSkill = undefined;
    return;
  }
  pickerSkill = skill;
  const box = document.createElement("div");
  box.id = "picker";
  box.className = "picker";
  box.innerHTML = `<input type="text" id="pickInput" placeholder="Support for ${esc(skill)}: type a name, Enter to add" autocomplete="off" /><div class="picklist" id="pickList"></div>`;
  row.after(box);
  const input = $<HTMLInputElement>("pickInput");
  input.value = value;
  const list = $("pickList");
  let shown: string[] = [];
  let at = 0;
  const paint = (): void => {
    shown = filterSupports(knownSupports!, input.value, 6);
    at = Math.min(at, Math.max(0, shown.length - 1));
    list.innerHTML = !shown.length && input.value.trim() ? `<div class="hint" style="padding:2px 6px">No known support matches. Enter saves \u201c${esc(input.value.trim())}\u201d as typed.</div>` : shown.map((n, i) => `<button class="pickitem${i === at ? " on" : ""}" data-name="${esc(n)}">${esc(n)}</button>`).join("");
    list.querySelectorAll<HTMLButtonElement>(".pickitem").forEach((b) => (b.onclick = () => void add(b.dataset.name!)));
  };
  const add = async (name: string): Promise<void> => {
    // The box starts empty again after an add, and keeps the cursor.
    input.value = "";
    renderRecording(await window.panel.addSupport(skill, name));
  };
  // The main process needs to know the cursor is in a text box: the hotkey saves nothing then, and the panel keeps focus.
  input.addEventListener("focus", () => window.panel.fieldFocus(true));
  input.addEventListener("blur", () => setTimeout(() => window.panel.fieldFocus(document.activeElement === input), 200));
  input.addEventListener("input", () => {
    at = 0;
    paint();
  });
  input.addEventListener("keydown", (e) => {
    // The hotkey is a global key that also reaches this box: it must not be typed here.
    const combo = toAccelerator(e);
    if (combo && sameHotkey(combo, settings.hotkey)) {
      e.preventDefault();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      at = (at + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(1, shown.length);
      paint();
    } else if (e.key === "Enter") {
      e.preventDefault();
      // A name the list doesn't know (or no list at all) is saved as typed.
      const name = shown[at] ?? (input.value.trim() || undefined);
      if (name) void add(name);
    } else if (e.key === "Escape") {
      // Closes only the box. Esc is also seen by the main process, which leaves it alone for a moment because the box had the cursor.
      e.stopPropagation();
      box.remove();
      pickerSkill = undefined;
      setTimeout(() => window.panel.fieldDone(), 200);
    }
  });
  paint();
  if (focus) {
    input.focus();
    window.panel.fieldFocus(true);
  }
}

// ---------- history: arrow-key recall, thread display, history view ----------

/** Under a question that was about another item than the one before it. */
const itemLabelHtml = (item: string | undefined): string => (item ? `<div class="qitem">About ${esc(item)}</div>` : "");

function turnHtml(t: LiveTurn, collapsed: boolean): string {
  const sources = t.sources?.length ? `<div class="sources">${sourcesInner(t.sources, t.attribution)}</div>` : "";
  return `<div class="qa${collapsed ? " collapsed" : ""}"><div class="q">${esc(t.q)}</div>${itemLabelHtml(t.item)}<div class="a">${t.a ? formatAnswer(t.a, t.components, true) : "\u2026"}</div>${sources}</div>`;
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
  await leaveGearScreen();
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
  if (!histView) histFrom = view === "settings" ? returnTo : view === "recording" ? askState() : state;
  await leaveGearScreen();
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
  gear = next.gear;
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
  if (next.kind === "recording") {
    view = "recording";
    renderRecording(next.info);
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

// The answer's events are kept even when the box isn't on screen (Settings, History or Gear is up): the box draws them when it returns.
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
    if (shown) streamingEl!.innerHTML = `<span class="no">${esc(e.text ?? "Error")}</span>`;
  } else if (e.type === "done") {
    answering = false;
    finishTurn();
    if (shown && streamingText) streamingEl!.innerHTML = formatAnswer(streamingText, streamingComponents, true);
    else if (shown) streamingEl!.textContent = "(no answer)";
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
window.addEventListener("error", (e) => window.panel.log("error", { message: e.message, source: `${e.filename}:${e.lineno}` }));
window.addEventListener("unhandledrejection", (e) => window.panel.log("rejection", { reason: String(e.reason) }));

document.addEventListener("keydown", (e) => {
  const recordingKey = !!document.querySelector(".key.recording");
  // Quick access from the keyboard, while the panel has focus (never a global hotkey).
  if (e.ctrlKey && !e.altKey && !e.metaKey && !recordingKey) {
    const k = e.key.toLowerCase();
    const run = k === "h" ? () => void openHistoryView() : k === "g" ? () => window.panel.openGear() : k === "," ? () => void openSettingsView() : k === "n" ? () => void newThread() : k === "p" && view === "ask" && chip ? () => priceCheck() : undefined;
    if (run) {
      e.preventDefault();
      run();
      return;
    }
  }
  if (e.key === "Escape") window.panel.log("escape", { history: !!histView, gear: view === "recording" });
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
