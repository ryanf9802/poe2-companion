// The cards an answer is made of, drawn from engine data: the item card, the comparison, the Market card. Shared by the panel and the price check window.
import type { ComponentData, CompareData, ItemCardData } from "../../engine/components";
import type { MarketCardData, MarketRow } from "../../engine/market/types";
import { splitSegments } from "../../engine/markers";
import type { HistoryTurn } from "../history";
import { renderMarkdown } from "./markdown";

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

let detailsOpen = (): boolean => false;
let copyText = (_text: string): void => undefined;

/** The page says where "show every mod" comes from and how a Copy button copies. Call once. */
export function wireCards(opts: { showDetails: () => boolean; copy: (text: string) => void }): void {
  detailsOpen = opts.showDetails;
  copyText = opts.copy;
}

// ---------- components: item card and comparison, drawn from engine data ----------

function tierClass(tier: number, count: number): string {
  if (tier <= Math.max(1, Math.ceil(count * 0.25))) return "t-good";
  if (tier <= Math.ceil(count * 0.6)) return "t-mid";
  return "t-low";
}

export function cardHtml(d: ItemCardData): string {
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
  return `<div class="icard rarity-${esc(d.rarity)}${detailsOpen() ? " open" : ""}"><div class="ihead"><div class="name">${esc(d.name)}</div><div class="sub">${esc(d.sub)}</div></div>${main}${best}${locked}${mods}${all}</div>`;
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
export function marketHtml(d: MarketCardData): string {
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

export function componentHtml(d: ComponentData): string {
  return d.type === "item" ? cardHtml(d) : d.type === "compare" ? compareHtml(d) : d.type === "market" ? marketHtml(d) : "";
}

document.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(".mcopy");
  if (!btn?.dataset.copy) return;
  copyText(btn.dataset.copy);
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
export function formatAnswer(text: string, components: HistoryTurn["components"], final: boolean): string {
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

