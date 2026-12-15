import type { ItemReport, ModReport, UpgradeOption } from "../../engine/analyze";
import { renderMarkdown } from "./markdown";
import {
  arrowTakenByRecall,
  filterThreads,
  freshRecall,
  recallNewer,
  recallOlder,
  relativeTime,
  type HistoryTurn,
  type Thread,
} from "../history";
import type { ProfilePanelInfo, RecordingInfo } from "../profile";
import { looksLikeBuildStatement } from "../../engine/profile/buildHint";
import type { AnswerEvent, PanelApi, PanelSettings, PanelState } from "../preload";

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
const footer = $<HTMLElement>("footer");

let state: PanelState | undefined;
let settings: PanelSettings = { hotkey: "`", showDetails: false, showCompanionIcon: true };
let build = "";
let gear: PanelState["gear"] = { saved: 0, slots: 0 };
let recordingActive = false;
let aiReady = false;
let wikiReady = false;
let suggestions: string[] = [];
let thread: HTMLElement | undefined;
let streamingEl: HTMLElement | undefined;
let streamingText = "";
let returnTo: PanelState | undefined;
// Question history (see "history" section below).
let convo: HistoryTurn[] = [];
let recent: string[] = [];
let recall = freshRecall();
let resumedItem: string | undefined;
let histView: "list" | "detail" | undefined;
let histFrom: PanelState | undefined;
let histThreads: Thread[] = [];
let histQuery = "";
let histOpenThread: Thread | undefined;

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const flat = (text: string): string => text.replace(/\n/g, ", ");

// ---------- header ----------

function setHeader(name: string, sub: string, rarity = ""): void {
  header.className = rarity ? `rarity-${rarity}` : "";
  header.innerHTML = `<div class="title"><div class="name">${esc(name)}</div><div class="sub">${esc(sub)}</div></div>
    <button class="icon" id="hist" title="History"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="6.2"/><path d="M8 4.5V8l2.5 1.5"/></svg></button><button class="icon" id="gear" title="Settings">⚙</button><button class="icon" id="close" title="Close (Esc)">×</button>`;
  $("hist").onclick = () => void openHistoryView();
  $("gear").onclick = () => openSettingsView();
  $("close").onclick = () => window.panel.hide();
}

// ---------- item view (compact by default) ----------

function tierClass(tier: number, count: number): string {
  if (tier <= Math.max(1, Math.ceil(count * 0.25))) return "t-good";
  if (tier <= Math.ceil(count * 0.6)) return "t-mid";
  return "t-low";
}

function renderMod(r: ModReport): string {
  const text = [r.mod.text, ...(r.mod.extraLines ?? [])].map(esc).join("<br>");
  const m = r.match;
  if (r.mod.unrevealed) {
    return `<div class="mod"><div class="tier t-none">hidden</div><div>Unrevealed desecrated mod</div><div></div>
      <div class="detail">Reveal it at the Well of Souls to choose one of three.</div></div>`;
  }
  if (!m) {
    const kind = r.mod.kind === "explicit" ? "" : r.mod.kind;
    return `<div class="mod"><div class="tier t-none">${esc(kind)}</div><div>${text}</div><div></div></div>`;
  }
  const up = m.next?.available ? `<span class="up" title="Can tier up">↑</span>` : "";
  const next = m.next
    ? m.next.available
      ? `<span class="ok">Next T${m.next.tier}: ${esc(flat(m.next.text))}</span>`
      : `<span class="no">T${m.next.tier} needs item level ${m.next.requiredLevel}</span>`
    : `<span class="ok">Top tier</span>`;
  const roll = m.rollPercent !== undefined ? ` · roll ${m.rollPercent}%` : "";
  return `<div class="mod"><div class="tier ${tierClass(m.tier, m.tierCount)}">T${m.tier}<small>/${m.tierCount}</small></div><div>${text}</div><div>${up}</div>
    <div class="detail">“${esc(m.def.name)}” ${esc(flat(m.def.text))}${roll}<br>${next}</div></div>`;
}

function renderUpgrade(u: UpgradeOption): string {
  const gain = u.changePercent > 0 ? `+${u.changePercent}%` : "–";
  return `<div class="upgrade ${u.available ? "" : "unavailable"}"><div>${esc(u.label)}<small>${esc(u.detail)}${u.reason ? ` · ${esc(u.reason)}` : ""}</small></div><div class="gain">${gain}</div></div>`;
}

function renderItem(report: ItemReport): void {
  const { item } = report;
  const sub = [item.name ? item.baseType : item.itemClass, item.itemLevel !== undefined ? `ilvl ${item.itemLevel}` : "", item.quality ? `${item.quality}% quality` : "", item.corrupted ? "corrupted" : ""];
  setHeader(item.name ?? item.baseType, sub.filter(Boolean).join(" · "), item.rarity);

  const summary: string[] = [];
  if (report.weapon) summary.push(`<span><b>${report.weapon.modeled.totalDps.toFixed(1)}</b> DPS</span>`);
  if (report.defence) {
    const d = report.defence.modeled;
    if (d.armour) summary.push(`<span><b>${d.armour}</b> armour</span>`);
    if (d.evasion) summary.push(`<span><b>${d.evasion}</b> evasion</span>`);
    if (d.energyShield) summary.push(`<span><b>${d.energyShield}</b> ES</span>`);
  }
  if (report.maxPrefixes !== undefined) {
    const openP = report.maxPrefixes - report.prefixes;
    const openS = (report.maxSuffixes ?? 0) - report.suffixes;
    summary.push(`<span>prefixes <b class="${openP > 0 ? "ok" : ""}">${report.prefixes}/${report.maxPrefixes}</b></span>`);
    summary.push(`<span>suffixes <b class="${openS > 0 ? "ok" : ""}">${report.suffixes}/${report.maxSuffixes}</b></span>`);
  }

  const best = report.upgrades.find((u) => u.available && u.changePercent > 0);
  const metric = report.weapon ? "DPS" : "defence";
  const parts: string[] = [];
  if (summary.length) parts.push(`<div class="summary">${summary.join("")}</div>`);
  if (best) {
    parts.push(`<div class="best"><span class="gain">+${best.changePercent}% ${metric}</span><div class="label">Best upgrade</div>${esc(best.label)}</div>`);
  }
  parts.push(`<div id="mods">${report.mods.map(renderMod).join("")}</div>`);
  parts.push(`<div id="wear" class="wear"></div>`);

  const others = report.upgrades.filter((u) => u !== best);
  if (others.length || report.notes.length) {
    parts.push(`<div class="more"><button class="linkbtn" id="moreBtn">${settings.showDetails ? "Less" : "More"}</button></div>`);
    parts.push(
      `<div id="moreBox" style="display:${settings.showDetails ? "block" : "none"}">${others.map(renderUpgrade).join("")}${report.notes
        .map((n) => `<div class="note">${esc(n)}</div>`)
        .join("")}<div class="hint" style="margin-top:6px">Game data ${esc(report.gameVersion)}</div></div>`,
    );
  }
  content.className = settings.showDetails ? "details-on" : "";
  content.innerHTML = parts.join("");

  content.querySelectorAll<HTMLElement>(".mod").forEach((el) => (el.onclick = () => el.classList.toggle("open")));
  const moreBtn = document.getElementById("moreBtn");
  if (moreBtn) {
    moreBtn.onclick = () => {
      const box = $<HTMLElement>("moreBox");
      const open = box.style.display === "none";
      box.style.display = open ? "block" : "none";
      content.classList.toggle("details-on", open);
      moreBtn.textContent = open ? "Less" : "More";
    };
  }

  renderWear(state?.kind === "item" ? state.profile : undefined);

  suggestions = [];
  if (report.weapon || report.defence) suggestions.push("Which affix should I upgrade, and is it worth it?");
  if (report.maxPrefixes !== undefined && report.prefixes + report.suffixes < report.maxPrefixes * 2) suggestions.push("How should I fill the open slot?");
  if (item.rarity === "Unique") suggestions.push("What builds use this?");
  suggestions.push("Is this good for my level?");
  suggestions = suggestions.slice(0, 3);
}

// ---------- equipped gear (profile) ----------

/** One compact line: what you wear in the matching slot(s), and a "Wearing this" action. */
function renderWear(info: ProfilePanelInfo | undefined, message = ""): void {
  const box = document.getElementById("wear");
  if (!box) return;
  const recordLink = `<button class="linkbtn" id="recordGear" title="Hover each piece and press ${esc(settings.hotkey)}">Record gear</button>`;
  const wireRecord = (): void => {
    document.getElementById("recordGear")?.addEventListener("click", () => window.panel.recordStart());
  };
  if (!info || !info.choices.length) {
    box.innerHTML = info ? `<div>${recordLink}</div>` : "";
    wireRecord();
    return;
  }
  const lines = info.equipped.map((e) => {
    const age = `synced ${esc(e.ageText)}${e.stale ? ` · <span class="no">may be outdated</span>` : ""}`;
    return e.sameAsThis
      ? `<div class="hint">Wearing this (${esc(e.label)}) · ${age}</div>`
      : `<div class="hint">Compare to equipped, ${esc(e.label)}: <b>${esc(e.name)}</b> · ${age}</div>`;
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
        if (state?.kind === "item") state = { ...state, profile: res.profile };
        renderWear(res.profile, res.ok ? "" : (res.message ?? "Couldn't save."));
      }),
  );
}

// ---------- footer: ask box (AI) ----------

function renderFooter(focused: boolean): void {
  if (!aiReady && !wikiReady) {
    footer.innerHTML = focused || state?.kind === "empty"
      ? `<div class="hint">AI answers are off. Add an API key in <button class="linkbtn" id="toSettings">Settings</button> to ask questions.</div>`
      : "";
    document.getElementById("toSettings")?.addEventListener("click", openSettingsView);
    return;
  }
  if (!focused) {
    footer.innerHTML = state?.kind === "item" ? `<div class="hint">Press ${esc(settings.hotkey)} again to ${aiReady ? "ask about this item" : "search the wiki"}.</div>` : "";
    return;
  }
  // Without an AI key the box searches the wiki and shows the best excerpt.
  const shown = aiReady ? suggestions : [];
  footer.innerHTML = `${shown.length ? `<div class="suggestions">${shown.map((s, i) => `<button data-i="${i}">${esc(s)}</button>`).join("")}</div>` : ""}
    <input type="text" id="question" placeholder="${aiReady ? "Ask a question…" : "Search the wiki…"} (Esc to close)" autocomplete="off" /><div class="hint gearline"><button class="linkbtn" id="openGear">Your gear: ${gear.saved ? `${gear.saved} of ${gear.slots} saved` : "nothing saved, record it"}</button></div>${aiReady && !build ? `<div class="buildline hint" id="buildPrompt"><button class="linkbtn" id="addBuild">Add your build once for better answers</button></div>` : ""}<div class="answer" id="thread"></div>`;
  $("openGear").onclick = () => window.panel.openGear();
  document.getElementById("addBuild")?.addEventListener("click", () => openBuildInput("buildPrompt", ""));
  thread = $("thread");
  initThreadUI($<HTMLInputElement>("question"));
  const input = $<HTMLInputElement>("question");
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && input.value.trim()) submit(input.value);
  });
  footer.querySelectorAll<HTMLButtonElement>(".suggestions button").forEach((b) => (b.onclick = () => submit(suggestions[Number(b.dataset.i)]!)));
  setTimeout(() => input.focus(), 20);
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

function submit(question: string): void {
  if (!thread) return;
  noteQuestion(question);
  const block = document.createElement("div");
  block.className = "qa";
  block.innerHTML = `<div class="q">${esc(question)}</div><div class="a">…</div>`;
  thread.appendChild(block);
  streamingEl = block.querySelector(".a") as HTMLElement;
  streamingText = "";
  const input = document.getElementById("question") as HTMLInputElement | null;
  if (input) input.value = "";
  window.panel.ask(question);
  block.scrollIntoView({ block: "end" });
}

function formatAnswer(text: string): string {
  return renderMarkdown(text);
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

function openSettingsView(): void {
  if (state?.kind !== "settings") returnTo = state;
  window.panel.focus();
  renderSettings();
}

function renderSettings(message = ""): void {
  histView = undefined;
  setHeader("Settings", "poe2c");
  content.className = "";
  content.innerHTML = `<div class="settings">
    <h2>Hotkey</h2>
    <div class="row"><div class="key" id="key">${esc(settings.hotkey)}</div><button class="btn" id="record">Change</button></div>
    <div class="hint">The app's only hotkey. Over an item it shows the item; press again to ask; press again to close.
      It only works while the game or this panel is active, and the key keeps working normally in other apps.
      The game still sees it, so pick a key your game doesn't use.</div>
    <h2>Your build</h2>
    <input type="text" id="buildField" maxlength="200" placeholder="e.g. Armour/evasion Duelist, physical melee" autocomplete="off" title="${esc(build)}" value="${esc(build)}" />
    <div class="hint" style="margin-top:4px">Sent with every question so answers fit you.</div>
    <h2>Gear</h2>
    <div class="row"><button class="btn" id="openGear">Your gear</button><span class="hint">${gear.saved ? `${gear.saved} of ${gear.slots} slots saved` : "Nothing saved yet"}${gear.who ? ` · ${esc(gear.who)}` : ""}</span></div>
    <div class="hint">What you're wearing, so answers fit it.</div>
    <h2>Display</h2>
    <label class="check"><input type="checkbox" id="details" ${settings.showDetails ? "checked" : ""}/> Show ranges and all upgrades without clicking</label>
    <label class="check"><input type="checkbox" id="companionIcon" ${settings.showCompanionIcon ? "checked" : ""}/> Show companion icon over the game</label>
    <h2>AI answers (optional)</h2>
    ${aiReady
      ? `<div class="row"><span class="ok">On</span><button class="btn" id="removeKey">Remove key</button></div>`
      : `<div class="hint" style="margin-bottom:6px">Paste an Anthropic API key to ask questions about items and the game. It's checked, then stored encrypted on this PC.</div>
         <div class="row"><input type="password" id="apiKey" placeholder="sk-ant-…" /><button class="btn" id="saveKey">Save</button></div>`}
    <div class="hint" id="msg" style="margin-top:10px">${esc(message)}</div>
    <div style="margin-top:12px"><button class="linkbtn" id="back">← Back</button></div>
  </div>`;
  footer.innerHTML = "";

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
  document.getElementById("saveKey")?.addEventListener("click", async () => {
    const value = ($("apiKey") as HTMLInputElement).value.trim();
    if (!value) return;
    $("msg").textContent = "Checking key…";
    const res = await window.panel.setKey(value);
    if (res.ok) aiReady = true;
    renderSettings(res.ok ? "AI answers are on." : `That key didn't work: ${res.message ?? "unknown error"}`);
  });
  document.getElementById("removeKey")?.addEventListener("click", async () => {
    await window.panel.clearKey();
    aiReady = false;
    renderSettings("Key removed.");
  });
  $("back").onclick = () => (returnTo ? render(returnTo, true) : window.panel.hide());
}


// ---------- gear recording ----------

function renderRecording(info: RecordingInfo): void {
  const key = `<kbd>${esc(settings.hotkey)}</kbd>`;
  const saved = info.rows.filter((r) => r.name).length;
  const fresh = info.rows.filter((r) => r.state === "new").length;
  setHeader(info.active ? "Recording gear" : (info.summary ?? "Your gear"), info.active ? `${fresh} saved this time` : (info.who ?? `${saved} of ${info.rows.length} slots saved`));
  const rows = info.rows
    .map((r) => `<div class="slot ${r.state}"><span>${esc(r.label)}</span><b>${r.state === "new" ? "\u2713 " : ""}${r.name ? esc(r.name) : r.state === "unused" ? "two-hander" : "\u2013"}</b></div>`)
    .join("");
  const top = info.active ? `<div class="rechint">Hover each piece you're wearing and press ${key}. Any order.</div>` : "";
  const note = info.message
    ? `<div class="no">${esc(info.message)}</div>`
    : info.active && info.lastSaved
      ? `<div class="yes">Saved ${esc(info.lastSaved.name)} as ${esc(info.lastSaved.label)}</div>`
      : "";
  const actions = info.active
    ? `<button class="btn" id="doneRec">Done</button>${info.canUndo ? `<button class="btn" id="undoRec">Undo last</button>` : ""}<span class="hint">Esc also finishes</span>`
    : `<button class="btn" id="recordGear">${saved ? "Update gear" : "Record gear"}</button>${info.who ? `<button class="linkbtn" id="notMe" title="Use this if the app picked up someone else's character">Not your character?</button>` : ""}`;
  content.className = "";
  content.innerHTML = `${top}<div class="slots">${rows}</div>${note}<div class="gearactions">${actions}</div>`;
  footer.innerHTML = "";
  const on = (id: string, run: () => void): void => document.getElementById(id)?.addEventListener("click", run);
  on("doneRec", () => window.panel.recordDone());
  on("recordGear", () => window.panel.recordStart());
  on("notMe", () => window.panel.notMe());
  on("undoRec", () => void window.panel.recordUndo().then(renderRecording));
}

// ---------- history: arrow-key recall, thread display, history view ----------

function turnHtml(t: HistoryTurn, collapsed: boolean): string {
  return `<div class="qa${collapsed ? " collapsed" : ""}"><div class="q">${esc(t.q)}</div><div class="a">${t.a ? formatAnswer(t.a) : "\u2026"}</div></div>`;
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

  const bar = document.createElement("div");
  bar.className = "threadbar";
  bar.id = "threadbar";
  input.after(bar);
  thread.innerHTML = convo.map((t, i) => turnHtml(t, i < convo.length - 1)).join("");
  const last = convo[convo.length - 1];
  if (last && !last.a) {
    streamingEl = thread.querySelector(".qa:last-child .a") as HTMLElement;
    streamingText = "";
  }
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
    ? `<span>Thread \u00b7 ${convo.length} question${convo.length === 1 ? "" : "s"}</span><button class="linkbtn" id="newThread" title="Start a fresh thread (the item stays)">New</button>`
    : "";
  document.getElementById("newThread")?.addEventListener("click", () => {
    window.panel.historyNewThread();
    convo = [];
    streamingEl = undefined;
    if (thread) thread.innerHTML = "";
    refreshThreadBar();
    document.getElementById("question")?.focus();
  });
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
  if (last) last.a = streamingText;
}

async function openHistoryView(): Promise<void> {
  if (!histView) histFrom = state?.kind === "settings" ? returnTo : state;
  window.panel.focus();
  histThreads = await window.panel.historyThreads();
  histQuery = "";
  renderHistoryList();
}

function closeHistory(): void {
  const target = histFrom;
  histView = undefined;
  histFrom = undefined;
  if (target) render(target, true);
  else window.panel.hide();
}

function historyEscape(): void {
  if (histView === "detail") renderHistoryList();
  else if (histQuery) {
    histQuery = "";
    renderHistoryList();
  } else closeHistory();
}

function renderHistoryList(): void {
  histView = "list";
  histOpenThread = undefined;
  setHeader("History", `${histThreads.length} saved thread${histThreads.length === 1 ? "" : "s"}`);
  content.className = "";
  content.innerHTML = `<div class="hist"><div class="hbar"><button class="linkbtn" id="hback">\u2190 Back</button></div>
    <input type="text" id="histFilter" placeholder="Filter questions and answers" autocomplete="off" value="${esc(histQuery)}" /><div id="histRows"></div></div>`;
  footer.innerHTML = "";
  $("hback").onclick = () => closeHistory();
  const filter = $<HTMLInputElement>("histFilter");
  filter.oninput = () => {
    histQuery = filter.value;
    renderHistoryRows();
  };
  renderHistoryRows();
  setTimeout(() => filter.focus(), 20);
}

function renderHistoryRows(): void {
  const rows = $("histRows");
  const list = filterThreads(histThreads, histQuery);
  const now = Date.now();
  rows.innerHTML = list.length
    ? list
        .map((t) => {
          const meta = [t.item, `${t.turns.length} question${t.turns.length === 1 ? "" : "s"}`, relativeTime(t.updated, now)].filter(Boolean).join(" \u00b7 ");
          return `<div class="hrow" data-id="${esc(t.id)}"><div class="hq">${esc(t.turns[0]?.q ?? "")}</div><div class="hmeta">${esc(meta)}</div></div>`;
        })
        .join("")
    : `<div class="empty">${histQuery ? "No matches." : "No questions asked yet."}</div>`;
  rows.querySelectorAll<HTMLElement>(".hrow").forEach((el) => {
    el.onclick = () => {
      const t = histThreads.find((x) => x.id === el.dataset.id);
      if (t) renderHistoryDetail(t);
    };
  });
}

function renderHistoryDetail(t: Thread): void {
  histView = "detail";
  histOpenThread = t;
  setHeader(t.item ?? "Conversation", `${t.turns.length} question${t.turns.length === 1 ? "" : "s"} \u00b7 ${relativeTime(t.updated, Date.now())}`);
  content.className = "";
  content.innerHTML = `<div class="hbar"><button class="linkbtn" id="hback">\u2190 Back</button>${aiReady ? `<button class="btn" id="cont">Continue this thread</button>` : `<span class="hint">Add an API key in Settings to continue.</span>`}</div>
    ${t.turns.map((turn) => `<div class="qa"><div class="q">${esc(turn.q)}</div><div class="a answer">${formatAnswer(turn.a)}</div></div>`).join("")}`;
  footer.innerHTML = "";
  $("hback").onclick = () => renderHistoryList();
  document.getElementById("cont")?.addEventListener("click", async () => {
    const resumed = histOpenThread && (await window.panel.historyResume(histOpenThread.id));
    if (!resumed) return;
    convo = resumed.turns.map((x) => ({ ...x }));
    resumedItem = resumed.item ?? "Conversation";
    histFrom = undefined;
    render({ kind: "empty", aiReady, wikiReady, settings, build, gear, compatNotice: compat.hidden ? undefined : compat.textContent ?? undefined }, true);
  });
}
// ---------- wiring ----------

function render(next: PanelState, focused = false): void {
  state = next;
  histView = undefined;
  settings = next.settings;
  build = next.build;
  gear = next.gear;
  aiReady = next.aiReady;
  wikiReady = next.wikiReady;
  compat.textContent = next.compatNotice ?? "";
  compat.hidden = !next.compatNotice;
  thread = undefined;
  streamingEl = undefined;
  if (next.kind === "settings") {
    renderSettings();
    return;
  }
  if (next.kind === "recording") {
    recordingActive = next.info.active;
    renderRecording(next.info);
    return;
  }
  recordingActive = false;
  if (next.kind === "item") {
    renderItem(next.report as ItemReport);
  } else {
    const resuming = next.kind === "empty" && resumedItem !== undefined;
    setHeader(resuming ? resumedItem! : "poe2c", next.kind === "error" ? "Something went wrong" : resuming ? "Resumed thread" : "");
    content.className = "";
    // No item is the usual case: the panel is just the question box.
    content.innerHTML = next.kind === "error" ? `<div class="empty">${esc(next.message)}</div>` : "";
    suggestions = [];
  }
  renderFooter(focused);
}

window.panel.onState((s) => {
  if (s.kind !== "settings") {
    // A new item or an empty hotkey press starts a fresh thread in main; mirror that here.
    convo = [];
    resumedItem = undefined;
  }
  render(s, false);
});
window.panel.onFocusInput(() => {
  // Reopened on a conversation: keep it as it is, links and all.
  const input = document.getElementById("question");
  if (input && convo.length) {
    input.focus();
    return;
  }
  if (state && state.kind !== "settings" && state.kind !== "recording") renderFooter(true);
});
function renderSources(e: AnswerEvent): void {
  if (!streamingEl?.parentElement || !e.sources?.length) return;
  const box = document.createElement("div");
  box.className = "sources";
  box.innerHTML = `Wiki: ${e.sources
    .map((s) => `<button class="linkbtn" data-url="${esc(s.url)}" title="${esc(s.url)}">${esc(s.title)}</button>`)
    .join(", ")}<div>${esc(e.attribution ?? "")}</div>`;
  box.querySelectorAll<HTMLButtonElement>("button").forEach((b) => (b.onclick = () => window.panel.openLink(b.dataset.url!)));
  streamingEl.parentElement.appendChild(box);
}

window.panel.onAnswer((e) => {
  if (!streamingEl) return;
  if (e.type === "done") {
    finishTurn();
    offerBuild(convo[convo.length - 1]?.q ?? "");
  }
  else if (e.type === "error") convo.pop();
  if (e.type === "sources") {
    renderSources(e);
  } else if (e.type === "lookup") {
    streamingText = "";
    streamingEl.innerHTML = `<span class="hint">${esc(e.text ?? "")}\u2026</span>`;
  } else if (e.type === "final") {
    streamingText = e.text ?? "";
    streamingEl.innerHTML = formatAnswer(streamingText);
  } else if (e.type === "delta" && e.text) {
    streamingText += e.text;
    streamingEl.innerHTML = formatAnswer(streamingText);
    streamingEl.scrollIntoView({ block: "end" });
  } else if (e.type === "error") {
    streamingEl.innerHTML = `<span class="no">${esc(e.text ?? "Error")}</span>`;
  } else if (e.type === "done" && !streamingText) {
    streamingEl.textContent = "(no answer)";
  }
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
  if (e.key === "Escape") window.panel.log("escape", { history: !!histView, recording: recordingActive });
  if (e.key === "Escape" && histView) {
    e.preventDefault();
    historyEscape();
    return;
  }
  if (e.key === "Escape" && recordingActive) {
    window.panel.recordDone();
    return;
  }
  if (e.key === "Escape" && !document.querySelector(".key.recording")) window.panel.hide();
});

// Keep the window exactly as tall as its content, so empty space never blocks clicks on the game.
let fitQueued = false;
function fit(): void {
  if (fitQueued) return;
  fitQueued = true;
  requestAnimationFrame(() => {
    fitQueued = false;
    const desired = header.offsetHeight + compat.offsetHeight + content.scrollHeight + footer.offsetHeight + 4;
    window.panel.resize(Math.ceil(desired));
  });
}
new MutationObserver(fit).observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
window.addEventListener("load", fit);
