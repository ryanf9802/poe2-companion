import { checkColumns, copyText } from "../../engine/docs/docs";
import { columnLetters, computeDoc, errorOf, formatValue, type Computed } from "../../engine/docs/formula";
import type { Doc } from "../../engine/docs/types";

// A document as the panel draws it (decision 0030): one table for both kinds, scrolling inside itself with its header kept in view.
// Pure strings, so the shape is tested without a window; the renderer wires the clicks.

export const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A list longer than this gets a filter box. */
export const FILTER_FROM = 12;

const tick = (doc: Doc, computed: Computed): { done: number; of: number; name: string } | undefined => {
  const c = checkColumns(doc)[0];
  if (c === undefined) return undefined;
  return { done: computed.values.filter((row) => row[c] === true).length, of: doc.rows.length, name: doc.columns[c]!.name };
};

/** "3 of 152 done", for the head and for tests. */
export function docSummary(doc: Doc, computed: Computed = computeDoc(doc)): string {
  const t = tick(doc, computed);
  const rows = `${doc.rows.length} row${doc.rows.length === 1 ? "" : "s"}`;
  return t ? `${t.done} of ${t.of} ${t.name.toLowerCase()}` : rows;
}

/** Short headers for the common numeric columns, so a list fits the panel; the full name is the tooltip. */
const SHORT: Record<string, string> = { level: "Lv", armour: "Arm", evasion: "Eva", "energy shield": "ES", "attacks/s": "APS", "crit %": "Crit", "block %": "Blk" };
export const headerText = (name: string): string => SHORT[name.toLowerCase()] ?? name;

export function docHtml(doc: Doc): string {
  const computed = computeDoc(doc);
  const sheet = doc.kind === "sheet";
  const checks = new Set(checkColumns(doc));
  const hasCopy = !!doc.copyColumn;
  const g = doc.groupColumn ? doc.columns.findIndex((c) => c.name === doc.groupColumn) : -1;
  // The group column is not drawn as a column: its value heads each run of rows.
  const shown = doc.columns.flatMap((_, i) => (i === g ? [] : [i]));
  const span = shown.length + (sheet ? 1 : 0) + (hasCopy ? 1 : 0);
  // Long text (notes) wraps; short text stays on one line.
  const wraps = new Set(doc.columns.flatMap((c, i) => (c.type === "text" && computed.values.some((row) => String(row[i] ?? "").length > 28) ? [i] : [])));
  const head = `<tr>${sheet ? `<th class="rn"></th>` : ""}${shown
    .map((i) => {
      const c = doc.columns[i]!;
      return `<th data-c="${i}" class="${checks.has(i) ? "ck" : c.type === "number" ? "nm" : ""}" title="${esc(c.formula ? `${c.name}: ${c.formula}` : c.name)}">${sheet ? `<small>${columnLetters(i)}</small> ` : ""}${esc(sheet ? c.name : headerText(c.name))}</th>`;
    })
    .join("")}${hasCopy ? `<th class="cp"></th>` : ""}</tr>`;
  const groupOf = (r: number): string => (g < 0 ? "" : formatValue(computed.values[r]![g]));
  const runLength = (r: number): number => {
    let n = 0;
    while (r + n < doc.rows.length && groupOf(r + n) === groupOf(r)) n++;
    return n;
  };
  const body = doc.rows
    .map((row, r) => {
      const cells = shown.map((i) => {
        const c = doc.columns[i]!;
        const v = computed.values[r]![i];
        if (checks.has(i)) return `<td data-c="${i}" class="ck"><input type="checkbox" data-doc="${esc(doc.id)}" data-row="${esc(row.id)}" data-col="${esc(c.name)}"${v === true ? " checked" : ""} aria-label="${esc(c.name)}" /></td>`;
        const e = errorOf(v);
        return e
          ? `<td data-c="${i}" class="${c.type === "number" ? "nm " : ""}err" title="${esc(e.why)}">${esc(e.code)}</td>`
          : `<td data-c="${i}" class="${c.type === "number" ? "nm" : wraps.has(i) ? "tx" : ""}">${esc(formatValue(v))}</td>`;
      });
      const text = copyText(doc, row);
      const find = doc.columns.flatMap((_, i) => (checks.has(i) || !formatValue(computed.values[r]![i]) ? [] : [formatValue(computed.values[r]![i])])).join(" ").toLowerCase();
      const heading = g >= 0 && (r === 0 || groupOf(r - 1) !== groupOf(r)) ? `<tr class="grp"><td colspan="${span}">${esc(groupOf(r) || "Other")} <small>${runLength(r)}</small></td></tr>` : "";
      return `${heading}<tr data-find="${esc(find)}"${checks.size && [...checks].some((i) => computed.values[r]![i] === true) ? ` class="done"` : ""}>${sheet ? `<td class="rn">${r + 1}</td>` : ""}${cells.join("")}${hasCopy ? `<td class="cp">${text ? `<button class="mcopy" data-copy="${esc(text)}" title="Copy ${esc(text)}">Copy</button>` : ""}</td>` : ""}</tr>`;
    })
    .join("");
  const foot = doc.columns.some((c) => c.footer)
    ? `<tfoot><tr>${sheet ? `<td class="rn"></td>` : ""}${shown
        .map((i) => {
          const c = doc.columns[i]!;
          const v = computed.footer[i];
          const e = errorOf(v);
          return c.footer ? (e ? `<td data-c="${i}" class="err" title="${esc(e.why)}">${esc(e.code)}</td>` : `<td data-c="${i}" class="${c.type === "number" ? "nm" : ""}">${esc(formatValue(v))}</td>`) : `<td data-c="${i}"></td>`;
        })
        .join("")}${hasCopy ? "<td></td>" : ""}</tr></tfoot>`
    : "";
  const filter = doc.rows.length >= FILTER_FROM ? `<input type="text" class="doc-filter" data-doc="${esc(doc.id)}" placeholder="Filter" autocomplete="off" />` : "";
  return `<div class="doc" data-doc="${esc(doc.id)}"><div class="doc-head"><b class="doc-title">${esc(doc.title)}</b><span class="doc-meta">${esc(docSummary(doc, computed))}</span>${filter}<button class="linkbtn doc-all" data-doc="${esc(doc.id)}" title="Copy the whole document as text">Copy all</button></div><div class="doc-scroll"><table class="doc-table"><thead>${head}</thead><tbody>${body}</tbody>${foot}</table></div>${doc.source ? `<div class="doc-src">${esc(doc.source)}</div>` : ""}</div>`;
}

/** The whole document as tab-separated text (what Copy all puts on the clipboard): checkboxes as x or nothing, formulas as their values. */
export function docText(doc: Doc): string {
  const computed = computeDoc(doc);
  const checks = new Set(checkColumns(doc));
  const line = (cells: string[]): string => cells.join("\t");
  const lines = [line(doc.columns.map((c) => c.name))];
  doc.rows.forEach((_, r) => lines.push(line(doc.columns.map((_c, i) => (checks.has(i) ? (computed.values[r]![i] === true ? "x" : "") : formatValue(computed.values[r]![i]))))));
  if (doc.columns.some((c) => c.footer)) lines.push(line(doc.columns.map((c, i) => (c.footer ? formatValue(computed.footer[i]) : ""))));
  return lines.join("\n");
}

/** What stands where a document is no longer drawn in full (a later answer shows it). */
export const docStubHtml = (doc: Doc): string => `<div class="doc-stub">${esc(doc.title)}: the document is shown under the latest answer that changed it.</div>`;

const ICON = `<svg class="docicon" viewBox="0 0 12 12" width="14" height="14" aria-hidden="true"><rect x="1" y="1.5" width="10" height="9" rx="1.5" fill="none" stroke="currentColor"/><path d="M1 4.5h10M4.5 4.5v6" stroke="currentColor" fill="none"/></svg>`;
export const DOC_ICON = ICON;

/** "3 of 152 done", or "3 rows" for a sheet. */
export function chipSummary(doc: Doc): string {
  return docSummary(doc);
}

/** What the thread shows where an answer placed a document: its title and progress, and Open (the table is in the document panel beside). */
export function chipHtml(doc: Doc, here = false): string {
  return `<div class="docchip${here ? " here" : ""}" data-doc="${esc(doc.id)}" role="button" tabindex="0" title="Open ${esc(doc.title)}">${ICON}<b>${esc(doc.title)}</b><span class="doc-meta">${esc(chipSummary(doc))}</span><button class="docopen" data-doc="${esc(doc.id)}">Open</button></div>`;
}

/** Narrow the rows to those holding every word of the query. A group's header line stays only while some row under it does. */
export function filterDoc(el: HTMLElement, query: string): void {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  let heading: HTMLElement | undefined;
  let any = false;
  const close = (): void => {
    if (heading) heading.hidden = !any;
  };
  el.querySelectorAll<HTMLElement>("tbody tr").forEach((row) => {
    if (row.classList.contains("grp")) {
      close();
      heading = row;
      any = false;
      return;
    }
    const hay = row.dataset.find ?? "";
    row.hidden = !words.every((w) => hay.includes(w));
    if (!row.hidden) any = true;
  });
  close();
}

/** A table wider than its window hides its right-most columns (never the checkbox, the first text column or Copy) instead of scrolling sideways. */
export function fitDocColumns(el: HTMLElement): void {
  const sc = el.querySelector<HTMLElement>(".doc-scroll");
  if (el.dataset.fitted || !sc || !sc.clientWidth) return;
  el.dataset.fitted = "1";
  const heads = [...el.querySelectorAll<HTMLElement>("thead th[data-c]")];
  const main = heads.find((h) => !h.classList.contains("ck"));
  let hidden = 0;
  for (let k = heads.length - 1; k >= 0 && sc.scrollWidth > sc.clientWidth + 1; k--) {
    const th = heads[k]!;
    if (th.classList.contains("ck") || th === main) continue;
    el.querySelectorAll(`[data-c="${th.dataset.c}"]`).forEach((x) => x.classList.add("hc"));
    hidden++;
  }
  if (hidden) {
    const meta = el.querySelector<HTMLElement>(".doc-meta");
    if (meta) meta.title = `${hidden} column${hidden === 1 ? "" : "s"} hidden to fit: Copy all has every column`;
  }
}
