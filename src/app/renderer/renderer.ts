import type { ItemReport, ModReport } from "../../engine/analyze";
import type { PanelApi, PanelState } from "../preload";

declare global {
  interface Window {
    panel: PanelApi;
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const header = $<HTMLElement>("header");
const content = $<HTMLElement>("content");
const suggestions = $<HTMLElement>("suggestions");
const input = $<HTMLInputElement>("question");
const answer = $<HTMLElement>("answer");
const hint = $<HTMLElement>("hint");
const copyFacts = $<HTMLButtonElement>("copyFacts");

let facts = "";
let aiReady = false;
let currentSuggestions: string[] = [];
let lastSuggestions: string[] = [];
let streamingEl: HTMLElement | undefined;
let streamingText = "";

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function tierClass(tier: number, count: number): string {
  if (tier <= Math.max(1, Math.ceil(count * 0.25))) return "t-good";
  if (tier <= Math.ceil(count * 0.6)) return "t-mid";
  return "t-low";
}

function kindLabel(r: ModReport): string {
  if (r.mod.kind === "implicit") return "I";
  if (r.mod.kind === "rune") return "R";
  if (r.mod.kind === "enchant") return "E";
  if (r.mod.kind === "unique") return "U";
  if (r.affix === "prefix") return "P";
  if (r.affix === "suffix") return "S";
  return "·";
}

function renderMod(r: ModReport): string {
  const lines = [r.mod.text, ...(r.mod.extraLines ?? [])].map(esc).join("<br>");
  const m = r.match;
  let tier = "";
  let detail = "";
  if (r.mod.unrevealed) {
    detail = "Unrevealed desecrated mod: reveal it at the Well of Souls to choose from three.";
  } else if (m) {
    tier = `<span class="tier ${tierClass(m.tier, m.tierCount)}" title="${esc(m.def.name)}">T${m.tier}<span style="color:var(--muted);font-weight:400">/${m.tierCount}</span></span>`;
    const bits: string[] = [`“${esc(m.def.name)}” ${esc(m.def.text.replace(/\n/g, ", "))}`];
    if (m.rollPercent !== undefined) bits.push(`roll ${m.rollPercent}%`);
    if (m.next) {
      bits.push(
        m.next.available
          ? `<span class="ok">next T${m.next.tier}: ${esc(m.next.text.replace(/\n/g, ", "))}</span>`
          : `<span class="no">T${m.next.tier} needs ilvl ${m.next.requiredLevel}</span>`,
      );
    } else {
      bits.push(`<span class="ok">top tier</span>`);
    }
    detail = bits.join(" · ");
  }
  return `<div class="mod"><div class="kind">${kindLabel(r)}</div><div>${lines}</div><div>${tier}</div>${detail ? `<div class="detail">${detail}</div>` : ""}</div>`;
}

function renderItem(report: ItemReport): void {
  const { item } = report;
  header.className = `rarity-${item.rarity}`;
  const sub = [
    item.name ? item.baseType : "",
    item.itemClass,
    item.itemLevel !== undefined ? `ilvl ${item.itemLevel}` : "",
    item.quality !== undefined ? `${item.quality}% quality` : "",
    item.corrupted ? "corrupted" : "",
  ].filter(Boolean);
  header.innerHTML = `<div class="name">${esc(item.name ?? item.baseType)}</div><div class="sub">${esc(sub.join(" · "))}</div>`;

  const parts: string[] = [];
  const stats: string[] = [];
  if (report.weapon) {
    const w = report.weapon.modeled;
    stats.push(`<div class="stat"><b>${w.totalDps.toFixed(1)}</b><span>DPS</span></div>`);
    stats.push(`<div class="stat"><b>${w.physicalDps.toFixed(1)}</b><span>physical DPS</span></div>`);
    if (w.elementalDps > 0) stats.push(`<div class="stat"><b>${w.elementalDps.toFixed(1)}</b><span>elemental DPS</span></div>`);
    stats.push(`<div class="stat"><b>${w.attacksPerSecond}</b><span>attacks/s</span></div>`);
  }
  if (report.defence) {
    const d = report.defence.modeled;
    if (d.armour) stats.push(`<div class="stat"><b>${d.armour}</b><span>armour</span></div>`);
    if (d.evasion) stats.push(`<div class="stat"><b>${d.evasion}</b><span>evasion</span></div>`);
    if (d.energyShield) stats.push(`<div class="stat"><b>${d.energyShield}</b><span>energy shield</span></div>`);
  }
  if (report.maxPrefixes !== undefined) {
    const openP = report.maxPrefixes - report.prefixes;
    const openS = (report.maxSuffixes ?? 0) - report.suffixes;
    stats.push(`<div class="stat"><b class="${openP > 0 ? "ok" : ""}">${report.prefixes}/${report.maxPrefixes}</b><span>prefixes</span></div>`);
    stats.push(`<div class="stat"><b class="${openS > 0 ? "ok" : ""}">${report.suffixes}/${report.maxSuffixes}</b><span>suffixes</span></div>`);
  }
  if (stats.length) parts.push(`<section class="stats">${stats.join("")}</section>`);

  if (report.mods.length) {
    parts.push(`<section><h2>Modifiers</h2>${report.mods.map(renderMod).join("")}</section>`);
  }

  const upgrades = report.upgrades.slice(0, 6);
  if (upgrades.length) {
    const label = report.weapon ? "change to weapon DPS" : report.defence ? "change to item defences" : "";
    parts.push(
      `<section><h2>Best upgrades${label ? ` <span style="color:var(--muted);text-transform:none;letter-spacing:0">(${label})</span>` : ""}</h2>${upgrades
        .map(
          (u) =>
            `<div class="upgrade ${u.available ? "" : "unavailable"}"><div class="what">${esc(u.label)}<small>${esc(u.detail)}${u.reason ? ` · ${esc(u.reason)}` : ""}</small></div><div class="gain">${u.changePercent > 0 ? `+${u.changePercent}%` : u.changePercent < 0 ? `${u.changePercent}%` : "–"}</div></div>`,
        )
        .join("")}</section>`,
    );
  }
  for (const n of report.notes) parts.push(`<div class="note">${esc(n)}</div>`);
  parts.push(`<div class="hint">Game data ${esc(report.gameVersion)}</div>`);
  content.innerHTML = parts.join("");

  setSuggestions(suggestionsFor(report));
}

function suggestionsFor(report: ItemReport): string[] {
  const out: string[] = [];
  if (report.weapon || report.defence) out.push("Which affix should I upgrade, and is it worth it?");
  if (report.maxPrefixes !== undefined && report.prefixes + report.suffixes < report.maxPrefixes * 2) out.push("Should I desecrate this or fill the open slot another way?");
  if (report.item.rarity === "Unique") out.push("What builds use this unique?");
  out.push("Is this item good for my level?");
  return out.slice(0, 3);
}

function setSuggestions(list: string[]): void {
  lastSuggestions = list;
  currentSuggestions = aiReady ? list : [];
  suggestions.innerHTML = currentSuggestions.map((s, i) => `<button data-i="${i}"><kbd>${i + 1}</kbd>${esc(s)}</button>`).join("");
}

function render(state: PanelState): void {
  aiReady = state.aiReady;
  answer.innerHTML = "";
  input.value = "";
  setAiMode();
  if (state.kind === "item") {
    facts = state.facts;
    copyFacts.style.display = "";
    renderItem(state.report as ItemReport);
  } else {
    facts = "";
    copyFacts.style.display = "none";
    header.className = "";
    header.innerHTML = `<div class="name">PoE2 Companion</div><div class="sub">${state.kind === "error" ? "Something went wrong" : "No item"}</div>`;
    content.innerHTML = `<div class="empty">${esc(state.message)}</div>`;
    setSuggestions(["How does armour work against big hits?", "What should I prioritise on gear at my level?"]);
  }
  setTimeout(() => input.focus(), 30);
}

/** Without AI the box takes an API key; with AI it takes questions. Engine facts work either way. */
function setAiMode(): void {
  input.type = aiReady ? "text" : "password";
  input.placeholder = aiReady
    ? "Ask a question… (Esc to close)"
    : "Optional: paste an Anthropic API key (sk-ant-…) to turn on AI answers";
  hint.textContent = aiReady ? "" : "Item facts above work without AI. The key is stored encrypted on this PC.";
}

async function saveKey(key: string): Promise<void> {
  hint.textContent = "Checking key…";
  const result = await window.panel.setKey(key);
  if (result.ok) {
    aiReady = true;
    input.value = "";
    setAiMode();
    hint.textContent = "AI answers are on.";
    setSuggestions(lastSuggestions);
  } else {
    hint.textContent = `That key didn't work: ${result.message ?? "unknown error"}`;
  }
}

function formatAnswer(text: string): string {
  const html = esc(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  const out: string[] = [];
  let inList = false;
  for (const line of html.split("\n")) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      if (!inList) out.push("<ul>");
      inList = true;
      out.push(`<li>${bullet[1]}</li>`);
    } else {
      if (inList) out.push("</ul>");
      inList = false;
      if (line.trim()) out.push(`<p>${line}</p>`);
    }
  }
  if (inList) out.push("</ul>");
  return out.join("");
}

function submit(question: string): void {
  if (!aiReady || !question.trim()) return;
  const block = document.createElement("div");
  block.className = "qa";
  block.innerHTML = `<div class="q">${esc(question)}</div><div class="a">…</div>`;
  answer.appendChild(block);
  streamingEl = block.querySelector(".a") as HTMLElement;
  streamingText = "";
  input.value = "";
  window.panel.ask(question);
  block.scrollIntoView({ block: "end" });
}

window.panel.onState(render);
window.panel.onAnswer((e) => {
  if (!streamingEl) return;
  if (e.type === "delta" && e.text) {
    streamingText += e.text;
    streamingEl.innerHTML = formatAnswer(streamingText);
    streamingEl.scrollIntoView({ block: "end" });
  } else if (e.type === "error") {
    streamingEl.innerHTML = `<span class="no">${esc(e.text ?? "Error")}</span>`;
  } else if (e.type === "done" && !streamingText) {
    streamingEl.textContent = "(no answer)";
  }
});

input.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !input.value.trim()) return;
  if (aiReady) submit(input.value);
  else void saveKey(input.value);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.panel.hide();
  if (!input.value && /^[1-3]$/.test(e.key)) {
    const s = currentSuggestions[Number(e.key) - 1];
    if (s) {
      e.preventDefault();
      submit(s);
    }
  }
});
suggestions.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest("button");
  const s = btn ? currentSuggestions[Number(btn.dataset.i)] : undefined;
  if (s) submit(s);
});
copyFacts.addEventListener("click", () => {
  if (facts) window.panel.copy(facts);
  copyFacts.textContent = "Copied";
  setTimeout(() => (copyFacts.textContent = "Copy facts"), 1200);
});
