import { applyPlayerEdit } from "../../engine/docs/docs";
import type { Doc } from "../../engine/docs/types";
import type { SideApi, SideState } from "../sidePreload";
import { docHtml, docText, esc, filterDoc, fitDocColumns } from "./docView";

// The document panel's page (decision 0030): one document at a time, tabs when the conversation has several. It draws what main sends and
// reports edits; main owns the window's size and position, so the page only says what height its content needs.

declare global {
  interface Window {
    side: SideApi;
  }
}

const root = document.getElementById("root")!;
const tabs = document.getElementById("tabs")!;
const body = document.getElementById("body")!;
let docs: Doc[] = [];
let selected = "";
let filter = "";

const current = (): Doc | undefined => docs.find((d) => d.id === selected) ?? docs[0];

function render(): void {
  const doc = current();
  tabs.innerHTML = docs.length > 1 ? docs.map((d) => `<button class="tab${d.id === doc?.id ? " on" : ""}" data-doc="${esc(d.id)}" title="${esc(d.title)}">${esc(d.title)}</button>`).join("") : "";
  const scroll = body.querySelector<HTMLElement>(".doc-scroll")?.scrollTop ?? 0;
  const same = body.querySelector<HTMLElement>(".doc")?.dataset.doc === doc?.id;
  body.innerHTML = doc ? docHtml(doc) : "";
  const el = body.querySelector<HTMLElement>(".doc");
  const box = el?.querySelector<HTMLInputElement>(".doc-filter");
  if (el && box) {
    // The filter text belongs to the document on show; another one starts clear.
    if (!same) filter = "";
    box.value = filter;
    if (filter) filterDoc(el, filter);
  }
  const sc = el?.querySelector<HTMLElement>(".doc-scroll");
  if (sc && same) sc.scrollTop = scroll;
  fit();
}

/** What height the content needs at its natural size; main clamps it to the display's share and sets the window. */
let fitTimer: ReturnType<typeof setTimeout> | undefined;
function fit(): void {
  if (fitTimer) return;
  fitTimer = setTimeout(() => {
    fitTimer = undefined;
    requestAnimationFrame(() => {
      const el = body.querySelector<HTMLElement>(".doc");
      if (el) fitDocColumns(el);
      const bar = document.getElementById("bar")!;
      const parts = el ? [...el.children].map((c) => (c.classList.contains("doc-scroll") ? (c.querySelector("table")?.getBoundingClientRect().height ?? 0) : (c as HTMLElement).offsetHeight)) : [0];
      window.side.resize(Math.ceil(bar.offsetHeight + parts.reduce((a, b) => a + b, 0) + 4));
    });
  }, 60);
}

window.side.onState((s: SideState) => {
  docs = s.docs;
  selected = s.selected;
  render();
});
window.side.onReveal((side) => {
  root.style.setProperty("--from", side === "right" ? "-14px" : "14px");
  root.classList.add("open");
  fit();
});
window.side.onConceal(() => root.classList.remove("open"));

document.getElementById("close")!.onclick = () => window.side.close();
tabs.addEventListener("click", (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>(".tab")?.dataset.doc;
  if (!id || id === selected) return;
  selected = id;
  window.side.select(id);
  render();
});

/** A tick: shown at once, saved by main with no model, and main's account of the documents taken after. */
async function tick(id: string, row: string, column: string, value: boolean): Promise<void> {
  docs = applyPlayerEdit(docs, id, { row, column, value }, Date.now());
  render();
  try {
    docs = await window.side.docEdit(id, { row, column, value });
    render();
  } catch (err) {
    window.side.log("docEditFailed", { error: String(err) });
  }
}
document.addEventListener("change", (e) => {
  const box = (e.target as HTMLElement | null)?.closest<HTMLInputElement>('input[type="checkbox"][data-doc]');
  if (box?.dataset.doc && box.dataset.row && box.dataset.col) void tick(box.dataset.doc, box.dataset.row, box.dataset.col, box.checked);
});
document.addEventListener("input", (e) => {
  const box = (e.target as HTMLElement | null)?.closest<HTMLInputElement>(".doc-filter");
  const el = box?.closest<HTMLElement>(".doc");
  if (box && el) {
    filter = box.value;
    filterDoc(el, filter);
  }
});
// Typing needs keyboard focus: a click into the filter takes it for this window, and Esc gives it back to the main panel's question box.
document.addEventListener("mousedown", (e) => {
  if ((e.target as HTMLElement | null)?.closest(".doc-filter")) window.side.takeFocus();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const box = (e.target instanceof Element ? e.target : null)?.closest<HTMLInputElement>(".doc-filter");
  if (box?.value) {
    box.value = "";
    filter = "";
    const el = box.closest<HTMLElement>(".doc");
    if (el) filterDoc(el, "");
  }
  (document.activeElement as HTMLElement | null)?.blur();
  window.side.handBack();
});
// Copy writes to the clipboard only when it is clicked.
document.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(".mcopy");
  if (btn?.dataset.copy) {
    window.side.copy(btn.dataset.copy);
    btn.textContent = "Copied";
    btn.classList.add("done");
    setTimeout(() => {
      btn.textContent = "Copy";
      btn.classList.remove("done");
    }, 1500);
    return;
  }
  const all = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(".doc-all");
  const doc = docs.find((d) => d.id === all?.dataset.doc);
  if (all && doc) {
    window.side.copy(docText(doc));
    all.textContent = "Copied";
    setTimeout(() => (all.textContent = "Copy all"), 1500);
  }
});
new ResizeObserver(fit).observe(body);
window.side.ready();
