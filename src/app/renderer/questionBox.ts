// The question box's DOM: a contenteditable holding plain text and atomic item tokens (decision 0016, amended by #86).
// The model of its content is src/app/question.ts; this file only reads it from the DOM, writes it back and edits through the browser's own
// commands, so Ctrl+Z, cut, copy, Backspace, Delete and the arrow keys behave as in any text field and cover the tokens.

import { insertionAt, normalize, units, type AddPlan, type ItemInfo, type Sel, type Seg } from "../question";

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const isToken = (n: Node | null | undefined): n is HTMLElement => n instanceof HTMLElement && n.classList.contains("tok");

/** A token as markup. Every value is escaped: an item's name comes from the game. */
export function tokenHtml(info: ItemInfo, editable = true): string {
  const cls = `tok rarity-${esc(info.rarity.replace(/[^A-Za-z]/g, ""))}`;
  return `<span class="${cls}" data-id="${esc(info.id)}"${editable ? ' contenteditable="false"' : ""} title="${esc(info.name)}"><span class="tn">${esc(info.name)}</span></span>`;
}

/** A token with no editing, for a question already asked. */
export const staticTokenHtml = (info: Pick<ItemInfo, "name" | "rarity">, extra = ""): string =>
  `<span class="tok sm${extra ? ` ${extra}` : ""} rarity-${esc(info.rarity.replace(/[^A-Za-z]/g, ""))}" title="${esc(info.name)}"><span class="tn">${esc(info.name)}</span></span>`;

function unitsOf(n: Node): number {
  if (n.nodeType === Node.TEXT_NODE) return (n as Text).data.replace(/\u200b/g, "").length;
  if (isToken(n)) return 1;
  let total = 0;
  n.childNodes.forEach((c) => (total += unitsOf(c)));
  return total;
}

/** The box's content: text and the ids of its tokens, in order. */
export function readSegs(el: HTMLElement): Seg[] {
  const out: Seg[] = [];
  const walk = (n: Node): void => {
    if (n.nodeType === Node.TEXT_NODE) out.push({ t: (n as Text).data });
    else if (isToken(n)) out.push({ item: n.dataset.id ?? "" });
    else n.childNodes.forEach(walk);
  };
  el.childNodes.forEach(walk);
  return normalize(out.filter((s) => !("item" in s) || s.item));
}

/** The position (a token counts one) of a point in the DOM. */
function posOf(el: HTMLElement, node: Node, offset: number): number {
  const tok = node instanceof Element ? node.closest(".tok") : node.parentElement?.closest(".tok");
  let total = 0;
  const walk = (n: Node): boolean => {
    if (tok && n === tok) return true;
    if (n === node) {
      if (n.nodeType === Node.TEXT_NODE) total += (n as Text).data.slice(0, offset).replace(/\u200b/g, "").length;
      else for (let i = 0; i < offset; i++) total += unitsOf(n.childNodes[i]!);
      return true;
    }
    if (n.nodeType === Node.TEXT_NODE || isToken(n)) {
      total += unitsOf(n);
      return false;
    }
    for (const c of Array.from(n.childNodes)) if (walk(c)) return true;
    return false;
  };
  walk(el);
  return total;
}

/** The selection, when it is inside the box. */
export function readSel(el: HTMLElement): Sel | undefined {
  const s = window.getSelection();
  if (!s || !s.rangeCount || !s.anchorNode || !s.focusNode || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) return undefined;
  const a = posOf(el, s.anchorNode, s.anchorOffset);
  const f = posOf(el, s.focusNode, s.focusOffset);
  return { start: Math.min(a, f), end: Math.max(a, f) };
}

/** The DOM point of a position: inside a text node when there is one, else between children. */
function locate(el: HTMLElement, pos: number): { node: Node; offset: number } {
  let at = 0;
  const kids = Array.from(el.childNodes);
  for (let i = 0; i < kids.length; i++) {
    const c = kids[i]!;
    const len = unitsOf(c);
    if (c.nodeType === Node.TEXT_NODE && pos <= at + len) return { node: c, offset: Math.max(0, pos - at) };
    if (isToken(c)) {
      if (pos <= at) return { node: el, offset: i };
      if (pos === at + 1) {
        const next = kids[i + 1];
        return next?.nodeType === Node.TEXT_NODE ? { node: next, offset: 0 } : { node: el, offset: i + 1 };
      }
    }
    at += len;
  }
  return { node: el, offset: kids.length };
}

export function writeSel(el: HTMLElement, sel: Sel): void {
  const s = window.getSelection();
  if (!s) return;
  const total = units(readSegs(el));
  const a = locate(el, Math.min(sel.start, total));
  const b = locate(el, Math.min(sel.end, total));
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  s.removeAllRanges();
  s.addRange(range);
}

/** Replace the box's content with `segs` (no undo: this is for loading content, not editing it). */
export function setSegs(el: HTMLElement, segs: readonly Seg[], info: (id: string) => ItemInfo | undefined): void {
  const nodes: Node[] = [];
  for (const s of segs) {
    if ("item" in s) {
      const i = info(s.item);
      const holder = document.createElement("div");
      holder.innerHTML = i ? tokenHtml(i) : "";
      if (holder.firstChild) nodes.push(holder.firstChild);
      else nodes.push(document.createTextNode(""));
    } else nodes.push(document.createTextNode(s.t));
  }
  el.replaceChildren(...nodes.filter((n) => n.nodeType !== Node.TEXT_NODE || (n as Text).data));
}

/** The token a DOM node is in, if any. */
const tokenOf = (n: Node | null): HTMLElement | null => ((n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>(".tok") as HTMLElement | null) ?? null;

/**
 * Make sure the selection is somewhere the box can edit: inside it, and never inside a token (a token is one character; the browser can't edit its
 * insides, and with the selection there, or outside the box, Ctrl+A selects the whole page and Backspace does nothing). Outside the box the caret goes
 * to `fallback` (where it last was); inside a token, a caret goes before it and a range takes it whole. Returns true if it changed anything.
 */
export function sanitizeSelection(el: HTMLElement, fallback: Sel): boolean {
  const s = window.getSelection();
  if (!s || !s.rangeCount || !s.anchorNode || !s.focusNode || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) {
    writeSel(el, fallback);
    return true;
  }
  const a = tokenOf(s.anchorNode);
  const f = tokenOf(s.focusNode);
  if (!a && !f) return false;
  const pa = posOf(el, s.anchorNode, s.anchorOffset);
  const pf = posOf(el, s.focusNode, s.focusOffset);
  const start = Math.min(pa, pf);
  let end = Math.max(pa, pf);
  // A point inside a token is the position before it. A caret there stays before it; a range takes the token whole.
  if (!s.isCollapsed) {
    if (a && f && a === f) end = start + 1;
    else if (pa >= pf ? a : f) end += 1;
  }
  writeSel(el, { start, end });
  return true;
}

/** Select everything in the box, tokens included. */
export function selectAll(el: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(el);
  const s = window.getSelection();
  s?.removeAllRanges();
  s?.addRange(range);
}

/** Keep the caret on screen in a box that scrolls. */
export function revealCaret(el: HTMLElement): void {
  const s = window.getSelection();
  if (!s || !s.rangeCount || !el.contains(s.focusNode)) return;
  const range = s.getRangeAt(0).cloneRange();
  range.collapse(false);
  const rect = range.getClientRects()[0];
  if (!rect) return;
  const box = el.getBoundingClientRect();
  if (rect.bottom > box.bottom) el.scrollTop += rect.bottom - box.bottom + 2;
  else if (rect.top < box.top) el.scrollTop -= box.top - rect.top + 2;
}

/** Mark the tokens the selection covers, so a selected token shows as selected. */
export function markSelected(el: HTMLElement): void {
  const s = window.getSelection();
  const range = s && s.rangeCount && !s.isCollapsed && el.contains(s.anchorNode) ? s.getRangeAt(0) : undefined;
  el.querySelectorAll<HTMLElement>(".tok").forEach((t) => t.classList.toggle("sel", !!range && range.intersectsNode(t)));
}

export const hasContent = (el: HTMLElement): boolean => !!el.querySelector(".tok") || !!el.textContent?.replace(/\u200b/g, "");

/**
 * Add an item at `sel` through the browser's own insert command, so it is one step of the undo stack: the selection is replaced by the item and the
 * spaces around it, and the caret ends after them. Falls back to editing the DOM directly (without undo) if the command does nothing.
 * Returns the content now in the box.
 */
export function insertItem(el: HTMLElement, info: ItemInfo, sel: Sel, plan: Extract<AddPlan, { action: "insert" }>, current: readonly Seg[]): Seg[] {
  const ins = insertionAt(current, sel, plan);
  if (document.activeElement !== el) el.focus({ preventScroll: true });
  writeSel(el, ins.range);
  const html = `${esc(ins.pre)}${tokenHtml(info)}${esc(ins.post)}`;
  const before = JSON.stringify(current);
  let done: boolean;
  try {
    done = document.execCommand("insertHTML", false, html);
  } catch {
    done = false;
  }
  let now = readSegs(el);
  if (!done || !now.some((s) => "item" in s && s.item === info.id) || JSON.stringify(now) === before) {
    const holder = document.createElement("div");
    holder.innerHTML = html;
    const range = document.createRange();
    const from = locate(el, ins.range.start);
    const to = locate(el, ins.range.end);
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    range.deleteContents();
    const fragment = document.createDocumentFragment();
    while (holder.firstChild) fragment.appendChild(holder.firstChild);
    range.insertNode(fragment);
    el.normalize();
    now = readSegs(el);
  }
  writeSel(el, { start: ins.caret, end: ins.caret });
  revealCaret(el);
  return now;
}

/** Insert plain text at the selection (typing, paste): one undo step. */
export function insertText(el: HTMLElement, text: string): void {
  if (!document.execCommand("insertText", false, text)) {
    const s = window.getSelection();
    if (s?.rangeCount) {
      const range = s.getRangeAt(0);
      range.deleteContents();
      range.insertNode(document.createTextNode(text));
      range.collapse(false);
    }
  }
  revealCaret(el);
}
