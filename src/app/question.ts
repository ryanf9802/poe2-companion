// The content of the question box as a pure model: plain text with items in it (decision 0016, amended by #86).
// The page edits a contenteditable and keeps this model in step; main, history and the tests use it without a DOM.

/** Text, or an item (by id in the page, by ref in a saved turn). Adjacent text segments are joined by `normalize`. */
export type Seg = { t: string } | { item: string };

/** What the page knows about an item it shows as a token. `at` is when it was copied (epoch ms, main's clock). */
export interface ItemInfo {
  id: string;
  name: string;
  rarity: string;
  at: number;
}

/** A token counts as one character: positions in the box count one per text character and one per item. */
export interface Sel {
  start: number;
  end: number;
}

export const MAX_ITEMS = 24;
/** Items in a box with no text, copied longer ago than this, are replaced by the next item instead of added to. */
export const STALE_MS = 5 * 60_000;

export const isItem = (s: Seg): s is { item: string } => "item" in s;

/** Empty text dropped, neighbouring text joined, non-breaking spaces turned into spaces, and line breaks (Shift+Enter) kept as one \n each. */
export function normalize(segs: readonly Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const s of segs) {
    if (isItem(s)) {
      out.push({ item: s.item });
      continue;
    }
    const t = s.t.replace(/[\u00a0\u200b]/g, (c) => (c === "\u200b" ? "" : " ")).replace(/\r\n?/g, "\n");
    if (!t) continue;
    const last = out.at(-1);
    if (last && !isItem(last)) last.t += t;
    else out.push({ t });
  }
  return out;
}

export const units = (segs: readonly Seg[]): number => segs.reduce((n, s) => n + (isItem(s) ? 1 : s.t.length), 0);

/** The ids of the items in the box, in the order they stand, each once. */
export function itemIds(segs: readonly Seg[]): string[] {
  const seen: string[] = [];
  for (const s of segs) if (isItem(s) && !seen.includes(s.item)) seen.push(s.item);
  return seen;
}

/** Anything but whitespace typed in the box. */
export const hasText = (segs: readonly Seg[]): boolean => segs.some((s) => !isItem(s) && /\S/.test(s.t));

export const isEmpty = (segs: readonly Seg[]): boolean => !segs.some((s) => isItem(s) || /\S/.test(s.t));

/** The segments between two positions. */
export function slice(segs: readonly Seg[], start: number, end: number): Seg[] {
  const out: Seg[] = [];
  let at = 0;
  for (const s of segs) {
    const len = isItem(s) ? 1 : s.t.length;
    const from = Math.max(start, at) - at;
    const to = Math.min(end, at + len) - at;
    if (to > from) out.push(isItem(s) ? s : { t: s.t.slice(from, to) });
    at += len;
  }
  return normalize(out);
}

/** The box with the positions `start` to `end` replaced. This is what any edit does, so the page and the tests can share it. */
export function splice(segs: readonly Seg[], start: number, end: number, insert: readonly Seg[]): Seg[] {
  const total = units(segs);
  const a = Math.max(0, Math.min(start, total));
  const b = Math.max(a, Math.min(end, total));
  return normalize([...slice(segs, 0, a), ...insert, ...slice(segs, b, total)]);
}

/** The text just before and after a position, as the plain characters (an item counts as a letter, so no space is added next to it twice). */
function around(segs: readonly Seg[], start: number, end: number): { before: string; after: string } {
  const flat = (part: readonly Seg[]): string => part.map((s) => (isItem(s) ? "\u2063" : s.t)).join("");
  return { before: flat(slice(segs, 0, start)), after: flat(slice(segs, end, units(segs))) };
}

/**
 * The spaces an item needs at the caret, so the player can keep typing: one before it unless it starts the box or follows a space,
 * one after it unless a space or closing punctuation follows. An item next to an item gets a space between them.
 */
export function spacing(before: string, after: string): { pre: string; post: string } {
  const pre = before === "" || /\s$/.test(before) ? "" : " ";
  const post = /^[\s.,;:!?)\]]/.test(after) ? "" : " ";
  return { pre, post };
}

/** Whether an item is added, and what happens to the box first. */
export type AddPlan = { action: "skip"; why: "present" | "full" } | { action: "insert"; replaceAll: boolean };

/**
 * What the next copied item does. It isn't added twice, and the box holds at most `MAX_ITEMS`. A box with only items (no text typed) whose
 * newest item is older than five minutes is a forgotten set: the new item replaces it.
 * `at` is when each item in the box was copied; `now` is the new item's time. Both come from main's clock, so tests can set them.
 */
export function planAdd(segs: readonly Seg[], id: string, at: (id: string) => number | undefined, now: number): AddPlan {
  const ids = itemIds(segs);
  if (ids.includes(id)) return { action: "skip", why: "present" };
  const stale = ids.length > 0 && !hasText(segs) && now - Math.max(...ids.map((i) => at(i) ?? now)) > STALE_MS;
  if (!stale && ids.length >= MAX_ITEMS) return { action: "skip", why: "full" };
  return { action: "insert", replaceAll: stale };
}

/** Where an item goes and what goes around it: the range it replaces, the spaces before and after, and where the caret ends up. */
export interface Insertion {
  range: Sel;
  pre: string;
  post: string;
  caret: number;
}

export function insertionAt(segs: readonly Seg[], sel: Sel, plan: Extract<AddPlan, { action: "insert" }>): Insertion {
  const base: readonly Seg[] = plan.replaceAll ? [] : segs;
  const range = plan.replaceAll ? { start: 0, end: units(segs) } : { start: Math.min(sel.start, sel.end), end: Math.max(sel.start, sel.end) };
  const { before, after } = around(base, plan.replaceAll ? 0 : range.start, plan.replaceAll ? 0 : range.end);
  const { pre, post } = spacing(before, after);
  return { range, pre, post, caret: (plan.replaceAll ? 0 : range.start) + pre.length + 1 + post.length };
}

/** The result of adding an item at the caret: the new content and where the caret ends up (after the item and its trailing space). */
export function addItemAt(segs: readonly Seg[], sel: Sel, id: string, plan: Extract<AddPlan, { action: "insert" }>): { segs: Seg[]; sel: Sel } {
  const { range, pre, post, caret } = insertionAt(segs, sel, plan);
  const insert: Seg[] = [...(pre ? [{ t: pre }] : []), { item: id }, ...(post ? [{ t: post }] : [])];
  return { segs: splice(segs, range.start, range.end, insert), sel: { start: caret, end: caret } };
}

/** Words put in at the caret (what was spoken): the text to insert, spaced off its neighbours, and the box as it is after. */
export function wordsAt(segs: readonly Seg[], sel: Sel, words: string): { text: string; segs: Seg[]; sel: Sel } {
  const start = Math.min(sel.start, sel.end);
  const end = Math.max(sel.start, sel.end);
  const { before, after } = around(segs, start, end);
  const pre = before === "" || /\s$/.test(before) ? "" : " ";
  const post = after === "" || /^[\s.,;:!?)\]]/.test(after) ? "" : " ";
  const text = `${pre}${words}${post}`;
  const caret = start + text.length;
  return { text, segs: splice(segs, start, end, [{ t: text }]), sel: { start: caret, end: caret } };
}

/** A question cut to `max` characters for a line of the panel, never in the middle of an item's name: "[Name]" goes whole or not at all. */
export function shortText(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = text.slice(0, max);
  const open = cut.lastIndexOf("[");
  if (open > cut.lastIndexOf("]")) cut = cut.slice(0, open);
  return `${cut.trimEnd()}…`;
}

/** The question as one line of plain text, an item as its name in brackets ("is [Bramble Needle] better"). */
export function plainText(segs: readonly Seg[], name: (id: string) => string): string {
  return segs.map((s) => (isItem(s) ? `[${name(s.item)}]` : s.t)).join("").replace(/ {2,}/g, " ").trim();
}

/** The question as the model reads it: each item as `[item1: Bramble Needle]`, with the ref of the thread it belongs to. */
export function modelText(segs: readonly Seg[], ref: (id: string) => { ref: string; name: string }): string {
  return segs
    .map((s) => {
      if (!isItem(s)) return s.t;
      const r = ref(s.item);
      return `[${r.ref}: ${r.name}]`;
    })
    .join("")
    .replace(/ {2,}/g, " ")
    .trim();
}

/** The same content with ids swapped for others (the page's ids for a thread's refs, and back). Items it can't map are written out as their text. */
export function mapItems(segs: readonly Seg[], to: (id: string) => string | undefined, fallback: (id: string) => string): Seg[] {
  return normalize(segs.map((s): Seg => {
    if (!isItem(s)) return s;
    const mapped = to(s.item);
    return mapped ? { item: mapped } : { t: fallback(s.item) };
  }));
}

/** The ids of the items Ctrl+N keeps: copied during this opening and still in the box, in the box's order. */
export function keptOnNewThread(segs: readonly Seg[], fresh: ReadonlySet<string>): Seg[] {
  const kept = itemIds(segs).filter((id) => fresh.has(id));
  return normalize(kept.flatMap((id, i): Seg[] => [...(i ? [{ t: " " }] : []), { item: id }, ...(i === kept.length - 1 ? [{ t: " " }] : [])]));
}
